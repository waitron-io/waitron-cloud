import type {Pool, PoolClient, QueryResult} from 'pg';
import {IDLE_TIMEOUT_MS} from '@waitron-cloud/identity';
import {pruneRelayBounds,relayBoundsLock} from './relay-bounds.ts';
import {afterSetupLinkMs} from './relay-grants.ts';
import {transaction} from './transaction.ts';
import {cleanupPaidMail} from './paid-mail-retention.ts';

export const historyCleanupCategories = [
  'webauthnCeremonies',
  'sessions',
  'signupRequests',
  'passwordResetRequests',
  'signInChecks',
  'emailCodes',
  'pairingRequests',
  'registrationOperations',
  'emailDeliveries',
  'backupJobs',
  'recoveryHistory',
  'backupTombstones',
  'relayAdmissionCounters',
  'paidRelayDeliveries',
] as const;

export type HistoryCleanupCategory = typeof historyCleanupCategories[number];
export type HistoryCleanupPolicy = Readonly<{
  cutoffs: Readonly<Partial<Record<HistoryCleanupCategory, string>>>;
  chunkSize: number;
}>;
export type HistoryCleanupCategoryReport = Readonly<{
  cutoff: string;
  eligible: number;
  blocked: number;
  deleted: number;
  hasMore: boolean;
}>;
export type HistoryCleanupReport = Readonly<{
  schemaVersion: 1;
  mode: 'dry-run' | 'apply';
  chunkSize: number;
  categories: Readonly<Partial<Record<HistoryCleanupCategory, HistoryCleanupCategoryReport>>>;
}>;

const CATEGORY_SET = new Set<string>(historyCleanupCategories);
const RFC3339 = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(Z|[+-]\d{2}:\d{2})$/;
const fail = (): never => { throw new Error('Invalid history cleanup policy'); };
const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function cutoff(value: unknown): string {
  if (typeof value !== 'string') return fail();
  const match = RFC3339.exec(value);
  if (!match) return fail();
  const year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
  const hour = Number(match[4]), minute = Number(match[5]), second = Number(match[6]);
  const fraction = (match[7] ?? '').padEnd(3, '0');
  const zone = match[8]!;
  if (month < 1 || month > 12 || day < 1 || hour > 23 || minute > 59 || second > 59
    || (zone !== 'Z' && (Number(zone.slice(1, 3)) > 23 || Number(zone.slice(4, 6)) > 59))) return fail();
  const local = new Date(Date.UTC(year, month - 1, day, hour, minute, second, Number(fraction)));
  if (local.getUTCFullYear() !== year || local.getUTCMonth() !== month - 1 || local.getUTCDate() !== day) return fail();
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) return fail();
  return parsed.toISOString();
}

export function parseHistoryCleanupPolicy(value: unknown): HistoryCleanupPolicy {
  if (!object(value) || !Object.keys(value).every(key => key === 'cutoffs' || key === 'chunkSize') || !object(value.cutoffs)) return fail();
  const entries = Object.entries(value.cutoffs);
  if (entries.some(([key]) => !CATEGORY_SET.has(key))) return fail();
  const cutoffs: Partial<Record<HistoryCleanupCategory, string>> = {};
  for (const [key, raw] of entries) cutoffs[key as HistoryCleanupCategory] = cutoff(raw);
  const chunkSize = value.chunkSize ?? 100;
  if (!Number.isInteger(chunkSize) || Number(chunkSize) < 1 || Number(chunkSize) > 1000) return fail();
  return Object.freeze({cutoffs: Object.freeze(cutoffs), chunkSize: Number(chunkSize)});
}

export class HistoryCleanup {
  readonly #pool: Pool;
  constructor(pool: Pool) { this.#pool = pool; }
  async run(policy: HistoryCleanupPolicy, options: {apply: boolean}): Promise<HistoryCleanupReport> {
    const now: Date = (await this.#pool.query('SELECT clock_timestamp() AS now')).rows[0].now;
    if (Object.values(policy.cutoffs).some(value => Date.parse(value) > now.getTime())) fail();
    const categories: Partial<Record<HistoryCleanupCategory, HistoryCleanupCategoryReport>> = {};
    for (const category of historyCleanupCategories) {
      const value = policy.cutoffs[category];
      if (value) categories[category] = await transaction(this.#pool, async client => {
        await client.query("SELECT pg_advisory_xact_lock(hashtext(current_schema()),hashtext('history-cleanup:' || $1))", [category]);
        return this.#category(client, category, value, policy.chunkSize, options.apply, policy.cutoffs.backupJobs);
      });
    }
    return {schemaVersion: 1, mode: options.apply ? 'apply' : 'dry-run', chunkSize: policy.chunkSize, categories};
  }

  async #category(client: PoolClient, category: HistoryCleanupCategory, cutoff: string,
    limit: number, apply: boolean, jobCutoff?: string): Promise<HistoryCleanupCategoryReport> {
    switch (category) {
      case 'paidRelayDeliveries': return cleanupPaidMail(client, cutoff, limit, apply);
      case 'relayAdmissionCounters': {
        await client.query(relayBoundsLock);
        const eligible=await count(client,`SELECT ((SELECT count(*) FROM relay_bounds_windows WHERE ends_at<$1 AND ends_at<=clock_timestamp())
         +(SELECT count(*) FROM relay_bounds_counters b JOIN relay_bounds_windows w USING(window_start) WHERE w.ends_at<$1 AND w.ends_at<=clock_timestamp()))::integer AS count`,[cutoff]);
        const deleted=apply?await pruneRelayBounds(client,limit,cutoff):0;
        return {cutoff,eligible,blocked:0,deleted,hasMore:eligible>deleted};
      }
      case 'sessions': return this.#simple(client, cutoff, limit, apply, {
        eligible: `SELECT count(*)::integer AS count FROM cloud_sessions s
          WHERE (s.ended_at<$1 OR (s.ended_at IS NULL AND LEAST(s.last_seen_at+(${IDLE_TIMEOUT_MS}*interval '1 millisecond'),s.absolute_expires_at)<$1))
          AND NOT EXISTS(SELECT 1 FROM cloud_webauthn_ceremonies c WHERE c.session_token_hash=s.token_hash)
          AND NOT EXISTS(SELECT 1 FROM cloud_factor_enrolments f WHERE f.session_id=s.id)`,
        blocked: `SELECT count(*)::integer AS count FROM cloud_sessions s
          WHERE (s.ended_at<$1 OR (s.ended_at IS NULL AND LEAST(s.last_seen_at+(${IDLE_TIMEOUT_MS}*interval '1 millisecond'),s.absolute_expires_at)<$1))
          AND (EXISTS(SELECT 1 FROM cloud_webauthn_ceremonies c WHERE c.session_token_hash=s.token_hash)
            OR EXISTS(SELECT 1 FROM cloud_factor_enrolments f WHERE f.session_id=s.id))`,
        apply: `WITH selected AS(SELECT s.token_hash FROM cloud_sessions s
          WHERE (s.ended_at<$1 OR (s.ended_at IS NULL AND LEAST(s.last_seen_at+(${IDLE_TIMEOUT_MS}*interval '1 millisecond'),s.absolute_expires_at)<$1))
          AND NOT EXISTS(SELECT 1 FROM cloud_webauthn_ceremonies c WHERE c.session_token_hash=s.token_hash)
          AND NOT EXISTS(SELECT 1 FROM cloud_factor_enrolments f WHERE f.session_id=s.id)
          ORDER BY COALESCE(s.ended_at,LEAST(s.last_seen_at+(${IDLE_TIMEOUT_MS}*interval '1 millisecond'),s.absolute_expires_at)),s.token_hash
          LIMIT $2 FOR UPDATE OF s SKIP LOCKED)
          DELETE FROM cloud_sessions s USING selected x WHERE s.token_hash=x.token_hash
          AND (s.ended_at<$1 OR (s.ended_at IS NULL AND LEAST(s.last_seen_at+(${IDLE_TIMEOUT_MS}*interval '1 millisecond'),s.absolute_expires_at)<$1))
          AND NOT EXISTS(SELECT 1 FROM cloud_webauthn_ceremonies c WHERE c.session_token_hash=s.token_hash)
          AND NOT EXISTS(SELECT 1 FROM cloud_factor_enrolments f WHERE f.session_id=s.id) RETURNING s.token_hash`,
      });
      case 'signupRequests': return this.#requestCategory(client, 'signup_requests', cutoff, limit, apply);
      case 'signInChecks': return this.#requestCategory(client, 'cloud_sign_in_checks', cutoff, limit, apply);
      case 'emailCodes': return this.#requestCategory(client, 'cloud_email_codes', cutoff, limit, apply);
      case 'passwordResetRequests': return this.#requestCategory(client, 'password_reset_requests', cutoff, limit, apply);
      case 'webauthnCeremonies': return this.#simple(client, cutoff, limit, apply, {
        eligible: `SELECT count(*)::integer AS count FROM cloud_webauthn_ceremonies
          WHERE COALESCE(consumed_at,expires_at)<$1 AND (consumed_at IS NOT NULL OR expires_at<=clock_timestamp())`,
        apply: `WITH selected AS(SELECT id FROM cloud_webauthn_ceremonies
          WHERE COALESCE(consumed_at,expires_at)<$1 AND (consumed_at IS NOT NULL OR expires_at<=clock_timestamp())
          ORDER BY COALESCE(consumed_at,expires_at),id LIMIT $2 FOR UPDATE SKIP LOCKED)
          DELETE FROM cloud_webauthn_ceremonies c USING selected s WHERE c.id=s.id
          AND COALESCE(c.consumed_at,c.expires_at)<$1 AND (c.consumed_at IS NOT NULL OR c.expires_at<=clock_timestamp()) RETURNING c.id`,
      });
      case 'pairingRequests': {
        const legacy = await this.#simple(client, cutoff, limit, apply, {
        eligible: `SELECT count(*)::integer AS count FROM pairing_requests
          WHERE expires_at<$1 AND (result IS NOT NULL OR expires_at<=clock_timestamp())`,
        apply: `WITH selected AS(SELECT id FROM pairing_requests
          WHERE expires_at<$1 AND (result IS NOT NULL OR expires_at<=clock_timestamp())
          ORDER BY expires_at,id LIMIT $2 FOR UPDATE SKIP LOCKED)
          DELETE FROM pairing_requests p USING selected s WHERE p.id=s.id
          AND p.expires_at<$1 AND (p.result IS NOT NULL OR p.expires_at<=clock_timestamp()) RETURNING p.id`,
      });
        const setup = await this.#simple(client, cutoff, limit - legacy.deleted, apply, {
          eligible: `SELECT count(*)::integer AS count FROM setup_pairing_attempts WHERE expires_at<$1`,
          apply: `WITH selected AS (SELECT id FROM setup_pairing_attempts WHERE expires_at<$1
            ORDER BY expires_at,id LIMIT $2 FOR UPDATE SKIP LOCKED)
            DELETE FROM setup_pairing_attempts a USING selected s WHERE a.id=s.id AND a.expires_at<$1 RETURNING a.id`,
        });
        return {cutoff, eligible: legacy.eligible + setup.eligible, blocked: 0, deleted: legacy.deleted + setup.deleted,
          hasMore: legacy.hasMore || setup.hasMore};
      }
      case 'registrationOperations': return this.#registrationOperations(client, cutoff, limit, apply);
      case 'emailDeliveries': return this.#emailDeliveries(client, cutoff, limit, apply);
      case 'backupJobs': return this.#simple(client, cutoff, limit, apply, {
        eligible: `SELECT count(*)::integer AS count FROM backup_jobs
          WHERE status='completed' AND COALESCE(last_success_at,available_at)<$1
          AND NOT EXISTS(SELECT 1 FROM backup_verification_attempts a WHERE a.job_id=backup_jobs.id)`,
        blocked: `SELECT count(*)::integer AS count FROM backup_jobs j WHERE status='completed' AND COALESCE(last_success_at,available_at)<$1
          AND EXISTS(SELECT 1 FROM backup_verification_attempts a WHERE a.job_id=j.id)`,
        apply: `WITH selected AS(SELECT id FROM backup_jobs
          WHERE status='completed' AND COALESCE(last_success_at,available_at)<$1
          AND NOT EXISTS(SELECT 1 FROM backup_verification_attempts a WHERE a.job_id=backup_jobs.id)
          ORDER BY COALESCE(last_success_at,available_at),id LIMIT $2 FOR UPDATE SKIP LOCKED)
          DELETE FROM backup_jobs j USING selected s WHERE j.id=s.id
          AND j.status='completed' AND COALESCE(j.last_success_at,j.available_at)<$1
          AND NOT EXISTS(SELECT 1 FROM backup_verification_attempts a WHERE a.job_id=j.id) RETURNING j.id`,
      });
      case 'recoveryHistory': return this.#recoveryHistory(client, cutoff, limit, apply);
      case 'backupTombstones': return this.#backupTombstones(client, cutoff, limit, apply, jobCutoff);
    }
  }

  async #simple(client: PoolClient, cutoff: string, limit: number, apply: boolean,
    queries: {eligible: string; blocked?: string; apply: string}): Promise<HistoryCleanupCategoryReport> {
    const eligible = await count(client, queries.eligible, [cutoff]);
    const blocked = queries.blocked ? await count(client, queries.blocked, [cutoff]) : 0;
    const deleted = apply ? (await client.query(queries.apply, [cutoff, limit])).rowCount ?? 0 : 0;
    return {cutoff, eligible, blocked, deleted, hasMore: apply ? eligible > deleted : eligible > 0};
  }

  #requestCategory(client: PoolClient, table: 'signup_requests' | 'password_reset_requests' | 'cloud_sign_in_checks' | 'cloud_email_codes',
    cutoff: string, limit: number, apply: boolean) {
    const base = `COALESCE(r.consumed_at,r.expires_at)<$1 AND (r.consumed_at IS NOT NULL OR r.expires_at<=clock_timestamp())`;
    const work = `EXISTS(SELECT 1 FROM email_outbox e WHERE e.token_hash=r.token_hash AND e.status IN ('pending','processing'))`;
    return this.#simple(client, cutoff, limit, apply, {
      eligible: `SELECT count(*)::integer AS count FROM ${table} r WHERE ${base} AND NOT ${work}`,
      blocked: `SELECT count(*)::integer AS count FROM ${table} r WHERE ${base} AND ${work}`,
      apply: `WITH selected AS(SELECT r.token_hash FROM ${table} r WHERE ${base} AND NOT ${work}
        ORDER BY COALESCE(r.consumed_at,r.expires_at),r.token_hash LIMIT $2 FOR UPDATE OF r SKIP LOCKED)
        DELETE FROM ${table} r USING selected s WHERE r.token_hash=s.token_hash AND ${base} AND NOT ${work} RETURNING r.token_hash`,
    });
  }

  async #registrationOperations(client: PoolClient, cutoff: string, limit: number, apply: boolean) {
    const requestBase = `COALESCE(r.completed_at,r.expires_at)<$1 AND (r.completed_at IS NOT NULL OR r.expires_at<=clock_timestamp())`;
    const metered = `EXISTS(SELECT 1 FROM usage_events u WHERE u.event_type='operation.installation_completed'
      AND u.source_kind='installation_operation' AND u.source_reference=o.installation_id::text||':'||o.operation_id::text)`;
    // Without its record, a fresh approval link stops working and a used one can work again if its message is repeated.
    const agedOperation = `o.created_at<LEAST($1::timestamptz,now()-interval '${afterSetupLinkMs} milliseconds')`;
    const eligibleRequests = await count(client, `SELECT count(*)::integer AS count FROM connection_requests r WHERE ${requestBase}`, [cutoff]);
    const eligibleOperations = await count(client, `SELECT count(*)::integer AS count FROM installation_operations o WHERE ${agedOperation} AND ${metered}`, [cutoff]);
    const blockedOperations = await count(client, `SELECT count(*)::integer AS count FROM installation_operations o WHERE ${agedOperation} AND NOT ${metered}`, [cutoff]);
    let deleted = 0;
    if (apply) {
      const requests = await client.query(`WITH selected AS(SELECT r.installation_key,r.operation_id FROM connection_requests r
        WHERE ${requestBase} ORDER BY COALESCE(r.completed_at,r.expires_at),r.installation_key,r.operation_id
        LIMIT $2 FOR UPDATE OF r SKIP LOCKED)
        DELETE FROM connection_requests r USING selected s
        WHERE r.installation_key=s.installation_key AND r.operation_id=s.operation_id AND ${requestBase}
        RETURNING r.operation_id`, [cutoff, limit]);
      deleted += requests.rowCount ?? 0;
      const remaining = limit - deleted;
      if (remaining > 0) {
        const operations = await client.query(`WITH selected AS(SELECT o.installation_id,o.operation_id FROM installation_operations o
          WHERE ${agedOperation} AND ${metered} ORDER BY o.created_at,o.installation_id,o.operation_id LIMIT $2 FOR UPDATE OF o SKIP LOCKED)
          DELETE FROM installation_operations o USING selected s
          WHERE o.installation_id=s.installation_id AND o.operation_id=s.operation_id AND ${agedOperation} AND ${metered} RETURNING o.operation_id`, [cutoff, remaining]);
        deleted += operations.rowCount ?? 0;
      }
    }
    const eligible = eligibleRequests + eligibleOperations;
    return {cutoff, eligible, blocked: blockedOperations, deleted, hasMore: apply ? eligible > deleted : eligible > 0};
  }

  async #emailDeliveries(client: PoolClient, cutoff: string, limit: number, apply: boolean) {
    const terminal = `e.status IN ('sent','expired','cancelled','failed') AND e.finished_at<$1`;
    // Take settled episode locks before delivery locks, matching the monitor's order.
    // An unfinished episode retains receipts even when its incident is already recovered.
    const settled=apply?(await client.query(`SELECT episode.id FROM venue_alert_episodes episode WHERE episode.status<>'open' AND episode.recovery_complete
      AND ((episode.opened_at<$2 AND NOT EXISTS(SELECT 1 FROM service_alert_deliveries remaining WHERE remaining.episode_id=episode.id)) OR EXISTS(SELECT 1 FROM service_alert_deliveries aged JOIN email_outbox mail ON mail.id=aged.outbox_id WHERE aged.episode_id=episode.id AND mail.finished_at<$2))
      AND NOT EXISTS(SELECT 1 FROM service_alert_deliveries d JOIN email_outbox mail ON mail.id=d.outbox_id
       WHERE d.episode_id=episode.id AND (mail.status IN ('pending','processing') OR NOT EXISTS(SELECT 1 FROM usage_events u
        WHERE u.event_type='message.service_alert_'||mail.status AND u.source_kind='service_alert' AND u.source_reference=mail.id::text)))
      ORDER BY episode.opened_at,episode.id LIMIT $1 FOR UPDATE OF episode SKIP LOCKED`,[Math.min(limit,100),cutoff])).rows.map(r=>r.id as string):[];
    const currentIncident = `EXISTS(SELECT 1 FROM service_alert_deliveries d JOIN venue_incidents i ON i.id=d.incident_id
      LEFT JOIN venue_alert_episodes episode ON episode.id=d.episode_id
      WHERE d.outbox_id=e.id AND (i.status='open' OR (episode.id IS NOT NULL AND (NOT episode.recovery_complete OR episode.status='open'
       OR EXISTS(SELECT 1 FROM service_alert_deliveries other JOIN email_outbox mail ON mail.id=other.outbox_id WHERE other.episode_id=episode.id
        AND (mail.status IN ('pending','processing') OR NOT EXISTS(SELECT 1 FROM usage_events u WHERE u.event_type='message.service_alert_'||mail.status
         AND u.source_kind='service_alert' AND u.source_reference=mail.id::text)))))))`;
    const metered = `(NOT EXISTS(SELECT 1 FROM service_alert_deliveries d WHERE d.outbox_id=e.id)
      OR EXISTS(SELECT 1 FROM usage_events u WHERE u.event_type='message.service_alert_'||e.status
       AND u.source_kind='service_alert' AND u.source_reference=e.id::text))`;
    // A sent warning's finish time is needed until the account can no longer use it to recover.
    // The reminder's terminal row prevents another scan from queuing it again on the same UTC day.
    // The operator's list reads the outcome of a block's email for as long as the block is recorded.
    const protectedDelivery = `(${currentIncident} OR EXISTS(SELECT 1 FROM menu_block_emails b WHERE b.outbox_id=e.id) OR (e.kind='billing_trial_reminder' AND e.expires_at>clock_timestamp()) OR (e.kind='email_recovery' AND e.status='sent' AND EXISTS(
      SELECT 1 FROM password_reset_requests r WHERE r.token_hash=e.token_hash AND r.recovery_warning_id=e.id
      AND r.consumed_at IS NULL AND r.expires_at>clock_timestamp())))`;
    const eligible = await count(client, `SELECT count(*)::integer AS count FROM email_outbox e WHERE ${terminal} AND NOT ${protectedDelivery} AND ${metered}`, [cutoff]);
    const blocked = await count(client, `SELECT count(*)::integer AS count FROM email_outbox e WHERE ${terminal} AND (${protectedDelivery} OR NOT ${metered})`, [cutoff]);
    let deleted = 0;
    if (apply) {
      const alerts = await client.query<{id: string}>(`SELECT e.id FROM email_outbox e
        JOIN service_alert_deliveries d ON d.outbox_id=e.id WHERE ${terminal} AND NOT ${currentIncident} AND ${metered}
        AND (d.episode_id IS NULL OR d.episode_id=ANY($3::uuid[]))
        ORDER BY e.finished_at,e.id LIMIT $2 FOR UPDATE OF e,d SKIP LOCKED`, [cutoff, limit, settled]);
      const ids = alerts.rows.map(row => row.id);
      if (ids.length < limit) {
        const plain = await client.query<{id: string}>(`SELECT e.id FROM email_outbox e WHERE ${terminal}
          AND NOT ${protectedDelivery} AND NOT EXISTS(SELECT 1 FROM service_alert_deliveries d WHERE d.outbox_id=e.id)
          ORDER BY e.finished_at,e.id LIMIT $2 FOR UPDATE OF e SKIP LOCKED`, [cutoff, limit - ids.length]);
        ids.push(...plain.rows.map(row => row.id));
      }
      if (ids.length) {
        // Selection locks the alert delivery and outbox row. Its usage event and terminal
        // status cannot change before these dependent rows are removed.
        await client.query('DELETE FROM service_alert_deliveries WHERE outbox_id=ANY($1::uuid[])', [ids]);
        const result = await client.query(`DELETE FROM email_outbox e WHERE e.id=ANY($2::uuid[]) AND ${terminal}
          AND NOT ${protectedDelivery} RETURNING e.id`, [cutoff, ids]);
        deleted = result.rowCount ?? 0;
      }
    }
    if(apply&&settled.length){
      await client.query(`WITH selected AS(SELECT r.episode_id,r.account_id FROM venue_alert_recipients r JOIN venue_alert_episodes episode ON episode.id=r.episode_id
       WHERE episode.id=ANY($1::uuid[]) AND episode.opened_at<$2 AND NOT EXISTS(SELECT 1 FROM service_alert_deliveries d WHERE d.episode_id=episode.id)
       ORDER BY r.episode_id,r.account_id LIMIT $3 FOR UPDATE OF r SKIP LOCKED)
       DELETE FROM venue_alert_recipients r USING selected s WHERE r.episode_id=s.episode_id AND r.account_id=s.account_id`,[settled,cutoff,Math.min(limit,100)]);
      await client.query(`DELETE FROM venue_alert_episodes episode WHERE episode.id=ANY($1::uuid[]) AND episode.opened_at<$2
       AND NOT EXISTS(SELECT 1 FROM service_alert_deliveries d WHERE d.episode_id=episode.id)
       AND NOT EXISTS(SELECT 1 FROM venue_alert_recipients r WHERE r.episode_id=episode.id)`,[settled,cutoff]);
    }
    const schedules=await count(client,`SELECT count(*)::integer AS count FROM venue_alert_episodes episode WHERE episode.opened_at<$1 AND episode.status<>'open' AND episode.recovery_complete
      AND NOT EXISTS(SELECT 1 FROM service_alert_deliveries d WHERE d.episode_id=episode.id)`,[cutoff]);
    return {cutoff, eligible, blocked, deleted, hasMore: (apply ? eligible > deleted : eligible > 0) || schedules > 0};
  }

  async #recoveryHistory(client: PoolClient, cutoff: string, limit: number, apply: boolean) {
    const aged = `r.status='closed' AND r.expires_at<$1`;
    const incomplete = `EXISTS(SELECT 1 FROM installation_replacements x WHERE x.id=r.id AND x.completed_at IS NULL)`;
    const metered = `(r.restored_at IS NULL OR r.source_kind<>'snapshot' OR EXISTS(SELECT 1 FROM usage_events u
      WHERE u.event_type='backup.restore_bytes' AND u.source_kind='backup_recovery' AND u.source_reference=r.id::text))`;
    const eligible = await count(client, `SELECT count(*)::integer AS count FROM backup_recoveries r WHERE ${aged} AND NOT ${incomplete} AND ${metered}`, [cutoff]);
    const blocked = await count(client, `SELECT count(*)::integer AS count FROM backup_recoveries r WHERE ${aged} AND (${incomplete} OR NOT ${metered})`, [cutoff]);
    let deleted = 0;
    if (apply) {
      const selected = await client.query<{id: string}>(`SELECT r.id FROM backup_recoveries r WHERE ${aged} AND NOT ${incomplete} AND ${metered}
        ORDER BY r.expires_at,r.id LIMIT $2 FOR UPDATE OF r SKIP LOCKED`, [cutoff, limit]);
      let ids = selected.rows.map(row => row.id);
      ids = await retainIdsWithLockedChildren(client, ids, 'backup_recovery_requests');
      ids = await retainIdsWithLockedChildren(client, ids, 'installation_replacements');
      if (ids.length) {
        await client.query('DELETE FROM backup_recovery_requests WHERE id=ANY($1::uuid[])', [ids]);
        await client.query('DELETE FROM installation_replacements WHERE id=ANY($1::uuid[]) AND completed_at IS NOT NULL', [ids]);
        const result = await client.query(`DELETE FROM backup_recoveries r WHERE r.id=ANY($2::uuid[]) AND ${aged}
          AND NOT ${incomplete} AND ${metered} RETURNING r.id`, [cutoff, ids]);
        deleted = result.rowCount ?? 0;
      }
    }
    return {cutoff, eligible, blocked, deleted, hasMore: apply ? eligible > deleted : eligible > 0};
  }

  async #backupTombstones(client: PoolClient, cutoff: string, limit: number, apply: boolean, jobCutoff?: string) {
    // Evidence and its job stay together until the point's own deletion policy permits both.
    const referenced = `(EXISTS(SELECT 1 FROM backup_recoveries r WHERE r.point_id=p.id)
      OR EXISTS(SELECT 1 FROM backup_jobs j WHERE j.target_id=p.id
        AND NOT (j.status='completed' AND $2::timestamptz IS NOT NULL AND COALESCE(j.last_success_at,j.available_at)<$2)))`;
    const aged = `p.deleted_at<$1`;
    const metered = `(p.kind<>'snapshot' OR (EXISTS(SELECT 1 FROM usage_events u WHERE u.event_type='backup.storage_added_bytes' AND u.source_kind='backup_point' AND u.source_reference=p.id::text)
      AND EXISTS(SELECT 1 FROM usage_events u WHERE u.event_type='backup.upload_bytes' AND u.source_kind='backup_point' AND u.source_reference=p.id::text)
      AND EXISTS(SELECT 1 FROM usage_events u WHERE u.event_type='backup.storage_removed_bytes' AND u.source_kind='backup_point' AND u.source_reference=p.id::text)))`;
    const values=[cutoff,jobCutoff??null];
    const eligible = await count(client, `SELECT count(*)::integer AS count FROM backup_points p
      WHERE ${aged} AND NOT ${referenced} AND ${metered}`, values);
    const blocked = await count(client, `SELECT count(*)::integer AS count FROM backup_points p
      WHERE ${aged} AND (${referenced} OR NOT ${metered})`, values);
    let deleted = 0;
    if (apply) {
      const selected = await client.query<{id: string}>(`SELECT p.id FROM backup_points p
        JOIN backup_captures c ON c.id=p.id
        WHERE ${aged} AND NOT ${referenced} AND ${metered}
        ORDER BY p.deleted_at,p.id LIMIT $3 FOR UPDATE OF p,c SKIP LOCKED`, [...values,limit]);
      for(const {id} of selected.rows){
        await client.query('SAVEPOINT backup_history_point');
        let complete=true;
        // Skip an entire graph if any child is busy; never erase only its history or pointers.
        for(const [table,column] of [['backup_jobs','target_id'],['backup_verification_attempts','point_id'],['backup_verifications','point_id']] as const){
          const total=await count(client,`SELECT count(*)::integer AS count FROM ${table} WHERE ${column}=$1`,[id]);
          const locked=await client.query(`SELECT id FROM ${table} WHERE ${column}=$1 ORDER BY id FOR UPDATE SKIP LOCKED`,[id]);
          if(locked.rowCount!==total){complete=false;break;}
        }
        if(complete){
          await client.query('UPDATE backup_points SET current_evidence_id=NULL,last_attempt_id=NULL WHERE id=$1',[id]);
          await client.query('DELETE FROM backup_verification_attempts WHERE point_id=$1',[id]);
          await client.query('DELETE FROM backup_verifications WHERE point_id=$1',[id]);
          const result=await client.query(`DELETE FROM backup_points p WHERE p.id=$3 AND ${aged}
            AND NOT ${referenced} AND ${metered} RETURNING p.id`,[...values,id]);
          complete=result.rowCount===1;
          if(complete){
            await client.query(`DELETE FROM backup_jobs j WHERE target_id=$1 AND status='completed'
              AND COALESCE(last_success_at,available_at)<$2
              AND NOT EXISTS(SELECT 1 FROM backup_verification_attempts a WHERE a.job_id=j.id)`,[id,jobCutoff??null]);
            await client.query(`DELETE FROM backup_captures c WHERE id=$1 AND cleaned_at<$2
              AND NOT EXISTS(SELECT 1 FROM backup_points p WHERE p.id=c.id)`,[id,cutoff]);
            deleted++;
          }
        }
        if(!complete)await client.query('ROLLBACK TO SAVEPOINT backup_history_point');
        await client.query('RELEASE SAVEPOINT backup_history_point');
      }
    }
    return {cutoff, eligible, blocked, deleted, hasMore: apply ? eligible > deleted : eligible > 0};
  }
}

async function count(client: PoolClient, sql: string, values: unknown[]): Promise<number> {
  const result: QueryResult<{count: number}> = await client.query(sql, values);
  return result.rows[0]?.count ?? 0;
}

async function retainIdsWithLockedChildren(client: PoolClient, ids: string[],
  table: 'backup_recovery_requests' | 'installation_replacements'): Promise<string[]> {
  if (!ids.length) return ids;
  const existing = new Set((await client.query<{id: string}>(`SELECT id FROM ${table} WHERE id=ANY($1::uuid[])`, [ids])).rows.map(row => row.id));
  const locked = new Set((await client.query<{id: string}>(
    `SELECT id FROM ${table} WHERE id=ANY($1::uuid[]) FOR UPDATE SKIP LOCKED`, [ids])).rows.map(row => row.id));
  return ids.filter(id => !existing.has(id) || locked.has(id));
}
