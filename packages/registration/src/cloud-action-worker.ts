import type {Pool, PoolClient} from 'pg';
import {cloudActionCatalogue} from './cloud-actions.ts';
import {proposeCloudAction, readCloudActionRequest, type CloudActionOutcome, type CloudActionRequest, type CloudReleaseRefusal} from './cloud-action-store.ts';
import type {EmailOutbox} from './email-outbox.ts';
import {transaction} from './transaction.ts';

export function cloudActionDemoEnabled(environment: Record<string, string | undefined>) {
  const flag = environment.CLOUD_ACTION_DEMO ?? '0';
  if (!['0', '1'].includes(flag) || flag === '1' && environment.NODE_ENV === 'production') {
    throw Error('cloud_action_demo_refused');
  }
  return flag === '1';
}

export interface CloudActionDemoExecutor {
  eligible(request: CloudActionRequest): Promise<boolean>;
  restart(request: CloudActionRequest): Promise<void>;
  observe(effectId: string): Promise<'confirmed' | 'unknown'>;
}

export type ReleaseCell = {
  sourceCommit: string;
  resourceVersion: string;
  effectId: string | null;
  appliedCommit: string;
  image: string;
  ready: boolean;
};

type LocalRelease = {
  country: string;
  cells: readonly string[];
  outbox: EmailOutbox;
  executor: {
    imageFor(commit: string): Promise<string | null>;
    read(cell: string): Promise<ReleaseCell>;
    pin(cell: string, version: string, commit: string, effectId: string): Promise<CloudReleaseRefusal | void>;
    probe?(cell: string): Promise<Partial<Record<'signIn' | 'remoteAccess' | 'backup', boolean>>>;
  };
  healthClock?: () => Promise<Date>;
};

type ReleaseProgress = {
  release_commit: string | null;
  cell: string | null;
  request_id: string | null;
  hold: 'effect_pending' | 'patch_refused' | 'awaiting_health' | 'unhealthy' | 'stale' | null;
  healthy_since: Date | null;
  last_sample_at: Date | null;
};
type LockedProgress = ReleaseProgress & {request_outcome: CloudActionOutcome | null};

const lockProgress = async (client: PoolClient, country: string) => (await client.query<LockedProgress>(
  'SELECT progress.*, request.outcome AS request_outcome FROM cloud_country_release progress ' +
  'LEFT JOIN cloud_action_requests request ON request.id=progress.request_id WHERE country=$1 FOR UPDATE OF progress', [country],
)).rows[0];

const sha = /^[a-f0-9]{40}$/;
const cellName = /^[a-z0-9][a-z0-9-]{0,62}$/;
const fiveMinutes = 300_000;
const day = 86_400_000;

function matchesRelease(cell: ReleaseCell, commit: string, image: string, effectId: string) {
  return cell.ready && cell.sourceCommit === commit && cell.appliedCommit === commit &&
    cell.image === image && cell.effectId === effectId;
}

function atBaseline(cell: ReleaseCell, baseline: string) {
  return cell.ready && cell.sourceCommit === baseline && cell.appliedCommit === baseline && !!cell.resourceVersion;
}

function releasePosition(release: LocalRelease, progress: LockedProgress, commit: string, cell: string) {
  if (!progress.hold && progress.request_outcome?.status === 'held') {
    return progress.release_commit === commit && progress.cell === cell;
  }
  const position = release.cells.indexOf(cell);
  if (position === 0) {
    return !progress.request_id || progress.release_commit !== commit &&
      progress.cell === release.cells.at(-1) && !progress.hold;
  }
  return position > 0 && progress.release_commit === commit && progress.cell === release.cells[position - 1] &&
    progress.hold !== 'effect_pending' && progress.hold !== 'patch_refused';
}

export class CloudActionWorker {
  readonly pool: Pool;
  readonly options: {
    demo?: boolean;
    operatorAccountId?: string;
    executor?: CloudActionDemoExecutor;
    release?: LocalRelease;
  };

  constructor(pool: Pool, options: CloudActionWorker['options']) {
    this.pool = pool;
    this.options = options;
    const {release} = options;
    if (release && (!/^[a-z]{2}$/.test(release.country) || !release.cells.length ||
        release.cells.some(cell => !cellName.test(cell)) || new Set(release.cells).size !== release.cells.length)) {
      throw Error('Invalid local release scope');
    }
  }

  private async operatorEnabled(client: PoolClient, operator: string) {
    return !!(await client.query('SELECT id FROM cloud_accounts WHERE id=$1 AND disabled_at IS NULL FOR SHARE', [operator])).rowCount;
  }

  private async healthTime(release: LocalRelease, database: Pool | PoolClient) {
    if (release.healthClock) return release.healthClock();
    return (await database.query<{now: Date}>('SELECT clock_timestamp() AS now')).rows[0]!.now;
  }

  private async releaseLocale(client: PoolClient, operator: string) {
    return (await client.query<{locale: string}>(
      'SELECT locale FROM account_alert_preferences WHERE account_id=$1', [operator],
    )).rows[0]?.locale;
  }

  async proposeRelease(commit: string, cell?: string): Promise<CloudActionRequest | undefined> {
    const {release, operatorAccountId: operator} = this.options;
    if (process.env.NODE_ENV === 'production' || !release || !operator || !sha.test(commit)) return;
    const image = await release.executor.imageFor(commit);
    if (!image) return;
    return transaction(this.pool, async client => {
      if (!await this.operatorEnabled(client, operator)) return;
      await client.query('INSERT INTO cloud_country_release(country) VALUES($1) ON CONFLICT DO NOTHING', [release.country]);
      const progress = await lockProgress(client, release.country);
      if (!progress) return;
      if (!cell && progress.release_commit === commit && (progress.hold === 'patch_refused' || progress.hold === 'unhealthy')) {
        return this.proposeResume(client, release, progress, image, operator);
      }
      const position = progress.release_commit === commit && progress.cell ? release.cells.indexOf(progress.cell) : -1;
      const selected = cell ?? release.cells[progress.request_outcome?.status === 'held' && !progress.hold ? position : position + 1];
      if (!selected || !release.cells.includes(selected)) return;
      const prefix = 'release:' + commit + ':' + selected + ':';
      const {rows: [prior]} = await client.query(
        "SELECT *, approval_expires_at<=clock_timestamp() AS expired FROM cloud_action_requests WHERE action_id='release_expand' AND occurrence LIKE $1 ORDER BY created_at DESC, version DESC LIMIT 1",
        [prefix + '%'],
      );
      const resumed = prior?.outcome?.status === 'held' && !!(await client.query(
        "SELECT id FROM cloud_action_requests WHERE occurrence=$1 AND action_id='release_resume' AND outcome->>'status'='confirmed'",
        ['resume:' + prior.id + ':patch_refused:1'],
      )).rowCount;
      if (prior?.dispatch_started_at && !resumed || prior?.state === 'rejected') return readCloudActionRequest(client, prior.id);
      if (!releasePosition(release, progress, commit, selected)) return;
      if (selected !== release.cells[0] && !await this.expansionReady(client, release, progress)) return;
      const live = await release.executor.read(selected);
      if (!sha.test(live.sourceCommit) || !atBaseline(live, live.sourceCommit) || live.sourceCommit === commit) return;
      const newAttempt = resumed || prior?.expired === true;
      const attempt = prior ? Number(prior.occurrence.slice(prefix.length)) + Number(!!newAttempt) : 1;
      const description = await this.releaseLocale(client, operator) === 'es' ? 'Aplicar la versión revisada de cuentas' : 'Apply the reviewed account release';
      const proposal = !prior || newAttempt ? description : prior.evidence === live.sourceCommit
        ? prior.proposal : description + ' (' + (prior.version + 1) + ')';
      return proposeCloudAction(client, {occurrence: prefix + attempt, actionId: 'release_expand',
        cell: selected, target: commit, proposal, evidence: live.sourceCommit}, 'ask-first', operator, release.outbox);
    });
  }

  private async resumeBinding(client: PoolClient, release: LocalRelease, progress: LockedProgress, image: string) {
    const {cell, release_commit: target, request_id: stopped, hold} = progress;
    if (!cell || !target || !stopped || !release.cells.includes(cell)) return;
    const refused = hold === 'patch_refused' && progress.request_outcome?.status === 'held';
    const unhealthy = hold === 'unhealthy' && progress.request_outcome?.status === 'confirmed' && cell !== release.cells.at(-1);
    if (!refused && !unhealthy) return;
    const live = await release.executor.read(cell);
    const original = await readCloudActionRequest(client, stopped);
    if (refused ? !sha.test(live.sourceCommit) || !atBaseline(live, live.sourceCommit) || live.sourceCommit === target
      : !matchesRelease(live, target, image, original.effectId)) return;
    const prefix = 'resume:' + stopped + ':' + hold + ':';
    // Samples keep updating during a hold. Only a completed resume advances its occurrence.
    const {rows: [completed]} = await client.query<{count: number}>(
      "SELECT count(*)::int AS count FROM cloud_action_requests WHERE action_id='release_resume' AND occurrence LIKE $1 AND outcome->>'status'='confirmed'",
      [prefix + '%'],
    );
    return {occurrence: prefix + (completed!.count + 1), cell, target, evidence: refused ? live.sourceCommit : original.effectId};
  }

  private async proposeResume(client: PoolClient, release: LocalRelease, progress: LockedProgress, image: string, operator: string) {
    const binding = await this.resumeBinding(client, release, progress, image);
    if (!binding) return;
    const {rows: [prior]} = await client.query(
      'SELECT *, approval_expires_at<=clock_timestamp() AS expired FROM cloud_action_requests WHERE occurrence=$1 ORDER BY version DESC LIMIT 1',
      [binding.occurrence],
    );
    if (prior?.state === 'rejected' || prior && !prior.expired && prior.evidence === binding.evidence) {
      return readCloudActionRequest(client, prior.id);
    }
    const description = await this.releaseLocale(client, operator) === 'es' ? 'Reanudar la versión detenida' : 'Resume the held release';
    return proposeCloudAction(client, {...binding, actionId: 'release_resume',
      proposal: prior ? description + ' (' + (prior.version + 1) + ')' : description}, 'ask-first', operator, release.outbox);
  }

  async sampleRelease(): Promise<'healthy' | 'unhealthy' | undefined> {
    const {release} = this.options;
    if (process.env.NODE_ENV === 'production' || !release?.executor.probe) return;
    const {rows: [progress]} = await this.pool.query<ReleaseProgress & {effect_id: string}>(
      "SELECT progress.*, request.effect_id FROM cloud_country_release progress JOIN cloud_action_requests request ON request.id=progress.request_id WHERE country=$1 AND request.outcome->>'status'='confirmed'",
      [release.country],
    );
    if (!progress?.cell || !progress.release_commit) return;
    const {cell, release_commit: commit, effect_id: effect, last_sample_at: last} = progress;
    const now = await this.healthTime(release, this.pool);
    if (last && now.getTime() - last.getTime() < fiveMinutes) return;
    let healthy = false;
    try {
      const image = await release.executor.imageFor(commit);
      if (image && matchesRelease(await release.executor.read(cell), commit, image, effect)) {
        const checks = await release.executor.probe(cell);
        const sameEffect = matchesRelease(await release.executor.read(cell), commit, image, effect);
        healthy = checks.signIn === true && checks.remoteAccess === true && checks.backup === true && sameEffect;
      }
    } catch {
      // Unavailable evidence cannot extend a healthy interval.
    }
    const hasNextCell = cell !== release.cells.at(-1);
    const {rowCount} = await this.pool.query(
      "UPDATE cloud_country_release SET last_sample_at=$3, hold=CASE WHEN NOT $4 OR ($6 AND hold='unhealthy') THEN 'unhealthy' END, " +
      "healthy_since=CASE WHEN NOT $4 OR ($6 AND hold='unhealthy') THEN NULL WHEN last_sample_at >= $3::timestamptz-interval '10 minutes' THEN COALESCE(healthy_since,$3) ELSE $3 END " +
      'WHERE country=$1 AND request_id=$2 AND last_sample_at IS NOT DISTINCT FROM $5::timestamptz',
      [release.country, progress.request_id, now, healthy, last, hasNextCell],
    );
    if (rowCount) return healthy ? 'healthy' : 'unhealthy';
  }

  private async expansionReady(client: PoolClient, release: LocalRelease, progress: ReleaseProgress) {
    if (!release.executor.probe || progress.hold) return false;
    const now = (await this.healthTime(release, client)).getTime();
    if (!progress.last_sample_at || now - progress.last_sample_at.getTime() > 2 * fiveMinutes) {
      await client.query("UPDATE cloud_country_release SET hold='stale', healthy_since=NULL WHERE country=$1", [release.country]);
      return false;
    }
    return !!progress.healthy_since && now - progress.healthy_since.getTime() >= day;
  }

  private async completeResume(client: PoolClient, release: LocalRelease, progress: LockedProgress, id: string) {
    let active = progress.request_id;
    let cell = progress.cell;
    let hold: ReleaseProgress['hold'] = 'awaiting_health';
    if (progress.hold === 'patch_refused') {
      const previous = release.cells[release.cells.indexOf(cell!) - 1];
      if (previous) {
        const {rows: [confirmed]} = await client.query<{id: string}>(
          "SELECT id FROM cloud_action_requests WHERE action_id='release_expand' AND cell=$1 AND target=$2 " +
          "AND occurrence LIKE $3 AND outcome->>'status'='confirmed' ORDER BY dispatch_started_at DESC LIMIT 1",
          [previous, progress.release_commit, 'release:' + progress.release_commit + ':' + previous + ':%'],
        );
        if (!confirmed) return false;
        active = confirmed.id;
        cell = previous;
      } else {
        // Keep the refused request as the active release until its newly approved attempt dispatches.
        hold = null;
      }
    }
    await client.query('UPDATE cloud_country_release SET cell=$2, request_id=$3, hold=$4, healthy_since=NULL, last_sample_at=NULL WHERE country=$1',
      [release.country, cell, active, hold]);
    await client.query("UPDATE cloud_action_requests SET dispatch_started_at=clock_timestamp(), outcome='{\"status\":\"confirmed\"}' WHERE id=$1", [id]);
    return true;
  }

  async runOnce(): Promise<boolean> {
    const {operatorAccountId: operator, release} = this.options;
    const demo = this.options.demo ? this.options.executor : undefined;
    if (process.env.NODE_ENV === 'production' || !operator || !demo && !release) return false;
    const {rows: candidates} = await this.pool.query(
      "SELECT id, action_id FROM cloud_action_requests WHERE outcome IS NULL AND (" +
      "($1 AND (action_id='cloud_restart' AND (state='pending' OR dispatch_started_at IS NOT NULL) OR action_id='machine_drain' AND (state='approved' OR dispatch_started_at IS NOT NULL))) OR " +
      "($2 AND action_id IN ('release_expand','release_resume') AND (dispatch_started_at IS NOT NULL OR state='approved' AND approval_expires_at>clock_timestamp()))) ORDER BY created_at,id",
      [!!demo, !!release],
    );
    for (const {id, action_id: action} of candidates) {
      const resume = action === 'release_resume';
      const local = action === 'release_expand' || resume ? release : undefined;
      const initial = await transaction(this.pool, client => readCloudActionRequest(client, id));
      if (local && (!local.cells.includes(initial.cell) || !sha.test(initial.target) || (!resume && (!sha.test(initial.evidence) ||
          !initial.occurrence.startsWith('release:' + initial.target + ':' + initial.cell + ':'))))) continue;
      const image = local ? await local.executor.imageFor(initial.target) : null;
      if (local && !image || !local && !initial.dispatchStartedAt && !await demo?.eligible(initial)) continue;
      const claimed = await transaction(this.pool, async client => {
        // Console writes take the account before the request. Release proposals and claims also take the country row before the request.
        if (!initial.dispatchStartedAt && !await this.operatorEnabled(client, operator)) return;
        const progress = local ? await lockProgress(client, local.country) : undefined;
        if (local && !progress) return;
        // The cell lock lets independent workers share the same disruption boundary.
        if (!(await client.query("SELECT pg_try_advisory_xact_lock(hashtext('cloud-action-cell'),hashtext($1)) AS locked", [initial.cell])).rows[0].locked) return;
        const row = (await client.query('SELECT * FROM cloud_action_requests WHERE id=$1 FOR UPDATE', [id])).rows[0];
        if (row.outcome) return;
        if (row.dispatch_started_at) {
          if (!local || progress?.request_id === id) return {version: null};
          return;
        }
        const policy = cloudActionCatalogue.find(action => action.id === row.action_id);
        if (!policy || row.policy !== policy.policy) return;
        const approved = async () => row.state === 'approved' && policy.policy === 'ask-first' && !!(await client.query(
          "SELECT id FROM cloud_action_events WHERE request_id=$1 AND kind='approved' AND actor_account_id=$2 AND $3::timestamptz>clock_timestamp()",
          [id, operator, row.approval_expires_at],
        )).rowCount;
        if (resume && local && progress && image) {
          if (progress.release_commit !== row.target || progress.cell !== row.cell) return;
          const binding = await this.resumeBinding(client, local, progress, image);
          if (binding?.occurrence !== row.occurrence || binding?.evidence !== row.evidence || !await approved()) return;
          if (await this.completeResume(client, local, progress, id)) return {resumed: true} as const;
          return;
        }
        let version: string | undefined;
        if (local && progress) {
          if (!releasePosition(local, progress, row.target, row.cell)) return;
          if (local.cells[0] !== row.cell && !await this.expansionReady(client, local, progress)) return;
          const live = await local.executor.read(row.cell);
          if (!atBaseline(live, row.evidence) || live.sourceCommit === row.target) return;
          version = live.resourceVersion;
        }
        if (row.action_id === 'cloud_restart') {
          if (row.state !== 'pending' || policy.policy !== 'act-and-report') return;
        } else if (!await approved()) return;
        if ((await client.query('SELECT id FROM cloud_action_requests WHERE cell=$1 AND dispatch_started_at IS NOT NULL AND outcome IS NULL AND id<>$2 LIMIT 1', [row.cell, id])).rowCount) return;
        await client.query('UPDATE cloud_action_requests SET dispatch_started_at=clock_timestamp() WHERE id=$1', [id]);
        if (local) {
          await client.query(
            "UPDATE cloud_country_release SET release_commit=$2, cell=$3, request_id=$4, hold='effect_pending', healthy_since=NULL, last_sample_at=NULL WHERE country=$1",
            [local.country, row.target, row.cell, id],
          );
        }
        return {version};
      });
      if (!claimed) continue;
      if ('resumed' in claimed) return true;
      // The committed marker authorises one call. Later passes can only observe that effect.
      if (local && image) {
        if (claimed.version) {
          const refusal = await local.executor.pin(initial.cell, claimed.version, initial.target, initial.effectId);
          if (refusal) {
            await this.recordOutcome(id, {status: 'held', reason: refusal}, local);
            continue;
          }
        }
        if (!matchesRelease(await local.executor.read(initial.cell), initial.target, image, initial.effectId)) continue;
      } else {
        if (!demo) continue;
        if (claimed.version !== null) await demo.restart(initial);
        if (await demo.observe(initial.effectId) !== 'confirmed') continue;
      }
      if (await this.recordOutcome(id, {status: 'confirmed'}, local)) return true;
    }
    return false;
  }

  private async recordOutcome(id: string, outcome: CloudActionOutcome, release?: LocalRelease) {
    return transaction(this.pool, async client => {
      if (release) {
        const hold = outcome.status === 'held' ? 'patch_refused' : 'awaiting_health';
        const updated = await client.query(
          "UPDATE cloud_country_release SET hold=$3 WHERE country=$1 AND request_id=$2 AND hold='effect_pending'",
          [release.country, id, hold],
        );
        if (!updated.rowCount) return false;
      }
      const result = await client.query('UPDATE cloud_action_requests SET outcome=$2::jsonb WHERE id=$1 AND outcome IS NULL',
        [id, JSON.stringify(outcome)]);
      return !!result.rowCount;
    });
  }
}
