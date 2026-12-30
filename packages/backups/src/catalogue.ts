import {checkedWeekSql,keepOrderSql,keptUncheckedSql,maxDueDays,monthNotCopiedSql,passedCheckSql,retentionExpirySql} from './retention.ts';
import type {RemovalOptions,StoredCopy,StoredVersion} from './destroy.ts';
import {randomUUID} from 'node:crypto';
import {exportBackup} from './backup-export.ts';
import {createReadStream} from 'node:fs';
import {mkdir,rm,stat} from 'node:fs/promises';
import {join} from 'node:path';
import type {Readable} from 'node:stream';
import {finished} from 'node:stream/promises';
import type { Pool, PoolClient } from "pg";
import { InstallationError, LifecycleStore, readVenuePlan, readVenuePermissions, requireVenueService, type PlanMode, transaction } from "@waitron-cloud/registration";
import { BackupKeyVault, type BackupKeys } from "./keys.ts";
import {
  status as storageStatus,
  validateLocation,
  monthlyLocationFor,
  type ObjectReceipt,
  type StorageLocation,
} from "./storage.ts";
import { bufferObject, MAX_LEGACY_BACKUP_BYTES, MAX_OBJECT_BYTES, type ReplayableObject, type StageOptions } from "./object-transfer.ts";
import { PublicationDeadline } from "./publication-deadline.ts";
import { isBackupCancellation } from "./cancellation.ts";
import {prepareVerification,admitVerification,recordVerificationUnavailable,lockVerificationPolicy,type VerificationClaim} from './verification-admission.ts';
import type {DataRestoreVerifier,VerifiedChildOutput} from './container-verifier.ts';
import {DISK_VERIFIER_CLEANUP_MS,type BackupVerificationReason} from './verification-protocol.ts';
export type MutationFence = (client:PoolClient)=>Promise<void>;
const exitDownloadMaxBytes = 16 * 1024 * 1024;
const exitRangeBytes = 4 * 1024 * 1024;
export interface ExitRangeOptions { stageRoot: string; enabled: boolean }
interface ExitDownloadOwner { session: string; venueId: string; pointId: string }
interface ExitStage {
  directory: string;
  id: string;
  owner?: ExitDownloadOwner;
  source?: ReplayableObject;
  selected?: BackupPoint;
  storage?: StorageLocation;
  stream?: Readable;
  timer?: ReturnType<typeof setTimeout>;
  closing?: Promise<void>;
  cleanupFailed?: boolean;
}
interface StreamingObjectStore {
  stage(
    key: string,
    streamKey?: string,
    options?: StageOptions,
  ): Promise<ReplayableObject>;
  putStaged(key: string, source: ReplayableObject, streamKey?:string, options?: StageOptions): Promise<ObjectReceipt>;
}
interface BufferedObjectStore {
  read(key: string): Promise<Buffer>;
  put(key: string, bytes: Uint8Array): Promise<ObjectReceipt>;
}
export type ObjectStore = (StreamingObjectStore | BufferedObjectStore) & {
  /** Only the clean-up's storage asks held, before each single deletion. */
  remove(key: string, options?: RemovalOptions, held?: () => Promise<unknown>): Promise<void>;
  stageMonth?(key:string,options:StageOptions):Promise<ReplayableObject>;
  monthlyReceipt?(key:string):Promise<ObjectReceipt>;
  copyMonthly?(key:string,signal?:AbortSignal):Promise<ObjectReceipt>;
  newestUpload?(prefix: string): Promise<Date | undefined>;
  /** What stands under one name in each place. Every real storage has it; only in-memory test storage may not. */
  look?(key: string): Promise<StoredCopy>;
};
export type ObjectFactory = (location: StorageLocation) => ObjectStore;
async function staged(objects:ObjectStore,key:string,options?:StageOptions){
  options?.signal?.throwIfAborted();
  const source='stage' in objects?await objects.stage(key,undefined,options):bufferObject(await objects.read(key));
  if(options?.signal?.aborted){
    await source.dispose();
    options.signal.throwIfAborted();
  }
  return source;
}
async function retainedMatches(objects:StreamingObjectStore & ObjectStore,key:string,expected:ObjectReceipt,options?:StageOptions){
  let retained:ReplayableObject;
  try{
    retained=await staged(objects,key,options);
  }catch(error){
    // Without listing rights, a missing key can return 403. The fallback can only create.
    const code=storageStatus(error);
    if(code===403||code===404)return false;
    throw error;
  }
  try{
    if(retained.receipt.digest!==expected.digest||retained.receipt.size!==expected.size)
      throw Error('backup.object_conflict');
    return true;
  }finally{await retained.dispose();}
}
async function putStaged(objects:ObjectStore,key:string,source:ReplayableObject,options?:StageOptions){
  if('putStaged' in objects)return objects.putStaged(key,source,undefined,options);
  const chunks:Buffer[]=[];
  for await(const chunk of source.open())chunks.push(Buffer.from(chunk));
  return objects.put(key,Buffer.concat(chunks,source.receipt.size));
}
export interface PointMetadata extends ObjectReceipt {
  capturedAt: string;
  retention: "daily" | "monthly";
  sourceNodeId: string;
  modules: Record<string, number>;
}
export interface BackupPoint extends PointMetadata {
  id: string;
  venueId: string;
  installationId: string;
  keyVersion: number;
  kind: "snapshot" | "continuous";
  objectKey: string;
  verification: "pending" | "verified" | "failed";
  deleting: boolean;
  deletedAt: string | null;
}
export const uuid = (v: string) =>
  typeof v === "string" &&
  /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(v);
export function backupFail(code: string): never {
  throw new Error("backup." + code);
}
export async function backupPlan(client: PoolClient, venueId: string, mode: PlanMode): Promise<void> {
  try {
    if ((await client.query("SELECT 1 FROM venues WHERE id=$1 AND venue_kind='demo'", [venueId])).rowCount)
      backupFail('permission_denied');
    if (mode === 'test-venue-levels') return await requireVenueService(client,venueId,'retained_snapshots',mode);
    if (await readVenuePlan(client, venueId, mode) !== 'paid') backupFail('permission_denied');
  }
  catch (error) { if (error instanceof Error && error.message === 'permission_denied') backupFail('permission_denied'); throw error; }
}
async function snapshotsAllowed(client:PoolClient,venueId:string,mode:PlanMode):Promise<boolean>{
  if(mode==='test-venue-levels')return (await readVenuePermissions(client,venueId,mode)).level!=='registered';
  return await readVenuePlan(client,venueId,mode)==='paid';
}
type PublicationTransaction = <T>(action:(client:PoolClient)=>Promise<T>)=>Promise<T>;
async function publicationSession<T>(pool:Pool,id:string,deadline:PublicationDeadline|undefined,action:(transact:PublicationTransaction)=>Promise<T>):Promise<T>{
  const client=deadline?await deadline.run(()=>pool.connect(),late=>late.release()):await pool.connect();
  const lock='snapshot-publication:'+id;
  let discard=false;
  const onError=()=>{discard=true;};client.on('error',onError);
  const run=<Result>(operation:()=>Promise<Result>)=>deadline?deadline.run(operation):operation();
  const transact:PublicationTransaction=work=>run(async()=>{
    await client.query('BEGIN');
    try{
      // PostgreSQL must stop waiting for locks even if the client has already disconnected.
      if(deadline)await client.query("SELECT set_config('transaction_timeout',$1,true)",[`${deadline.remaining()}ms`]);
      const result=await work(client);
      deadline?.remaining();
      await client.query('COMMIT');
      return result;
    }catch(error){
      try{await client.query('ROLLBACK');}catch{}
      throw error;
    }
  });
  try{
    // One capture's session lock stays held when its authority transactions release their locks.
    const acquire=()=>client.query('SELECT pg_advisory_lock(hashtextextended($1,0))',[lock]);
    if(deadline)await transact(acquire);
    else await acquire();
    return await action(transact);
  }catch(error){discard=true;throw error;}
  finally{
    // Discard a timed-out session so its advisory lock cannot follow the pooled connection.
    try{if(!discard)await run(()=>client.query('SELECT pg_advisory_unlock(hashtextextended($1,0))',[lock]));}
    catch(error){discard=true;throw error;}
    finally{client.release(discard);client.removeListener('error',onError);}
  }
}
const realSnapshotVenue = "v.environment='production'";
export const customerSnapshotVenue = `(${realSnapshotVenue} OR (v.environment='test' AND v.venue_kind='preparation'))`;
export function snapshotVenueSql(customerOnly: string) {
  return `(CASE WHEN ${customerOnly}::boolean THEN ${customerSnapshotVenue} ELSE v.environment='test' END)`;
}
export async function lockCustomerSnapshotVenue(client: PoolClient, id: string) {
  // Hold the venue kind and environment until recovery finishes using its backup authority.
  const {rowCount} = await client.query(
    `SELECT v.id FROM venues v WHERE v.id=$1 AND ${customerSnapshotVenue} FOR SHARE`,
    [id],
  );
  if (!rowCount) backupFail('permission_denied');
}
async function lockBackupLocation(client: PoolClient, id: string, customerOnly: boolean) {
  const row = (
    await client.query(
      `SELECT l.*,v.environment,${realSnapshotVenue} AS real_venue
       FROM backup_locations l JOIN venues v ON v.id=l.venue_id WHERE l.venue_id=$1 FOR UPDATE OF l`,
      [id],
    )
  ).rows[0];
  if (!row) backupFail("unavailable");
  if (row.environment !== "test" && !(customerOnly && row.real_venue)) backupFail("local_integration_only");
  return row;
}
export async function lockVenue(client: PoolClient, id: string, customerOnly = false) {
  if (customerOnly) await lockCustomerSnapshotVenue(client, id);
  return lockBackupLocation(client, id, customerOnly);
}
export async function expireRecoveries(client: PoolClient, venueId: string) {
  await client.query(
    "UPDATE backup_recoveries SET status='closed' WHERE venue_id=$1 AND status<>'closed' AND expires_at<=clock_timestamp()",
    [venueId],
  );
}
export function uniqueViolation(error: unknown, constraint: string) {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "23505" &&
    "constraint" in error &&
    error.constraint === constraint
  );
}
export function location(row: {
  endpoint: string;
  bucket: string;
  region: string;
}): StorageLocation {
  return { endpoint: row.endpoint, bucket: row.bucket, region: row.region };
}
export async function snapshotLocation(client:PoolClient,id:string,storage:StorageLocation){
  if(!(await client.query('SELECT paris_only FROM backup_points WHERE id=$1',[id])).rows[0].paris_only)return storage;
  return monthlyLocationFor(storage)??backupFail('unavailable');
}
export type StageMonth=(place:StorageLocation,key:string,options:StageOptions)=>Promise<ReplayableObject>;
async function snapshotServiceActive(client: PoolClient, venueId: string, mode: PlanMode) {
  if (mode === 'existing') return true;
  const exit = await LifecycleStore.readExitRecovery(client, venueId);
  return exit.allowed && !exit.window;
}
async function requireSnapshotAdmission(client: PoolClient, venueId: string, mode: PlanMode) {
  if (!await snapshotServiceActive(client, venueId, mode)) backupFail('permission_denied');
}
async function active(client: PoolClient, id: string, mode: PlanMode, customerOnly: boolean) {
  if (!uuid(id)) backupFail("unavailable");
  const initial=(await client.query('SELECT venue_id FROM installations WHERE id=$1',[id])).rows[0];
  if(!initial)backupFail('unavailable');
  await backupPlan(client,initial.venue_id,mode);
  const row = (
    await client.query(
      `SELECT i.*,v.environment,${realSnapshotVenue} AS real_venue
       FROM installations i JOIN venues v ON v.id=i.venue_id WHERE i.id=$1 FOR UPDATE OF i`,
      [id],
    )
  ).rows[0];
  if (!row) backupFail("unavailable");
  if(mode==='test-venue-levels'&&row.venue_id!==initial.venue_id)backupFail('permission_denied');
  if (row.revoked_at) backupFail("revoked");
  if (row.environment !== "test" && !(customerOnly && row.real_venue)) backupFail("local_integration_only");
  if(mode==='test-venue-levels' && (await client.query("SELECT configuration FROM installation_services WHERE installation_id=$1 AND service='retained_snapshots'",[id])).rows[0]?.configuration.testCloudEnabled===false)backupFail('permission_denied');
  return row;
}
// Keep weekly service off until monthly recovery and cleanup protect three independent months (A2330 PRs 11 and 12).
export const weeklyServiceSql = (id: string) => `EXISTS(SELECT 1 FROM installation_services WHERE installation_id=${id}
  AND service='retained_snapshots' AND state<>'unconfigured' AND configuration->>'schedule'='weekly')`;

export async function provisionRetainedService(client: PoolClient, id: string, bucket: string, previous: string) {
  await client.query(`UPDATE installation_services SET state='provisioning',configuration=$2::jsonb ||
    CASE WHEN ${weeklyServiceSql('$3')} THEN '{"schedule":"weekly"}'::jsonb ELSE '{}'::jsonb END
    WHERE installation_id=$1 AND service='retained_snapshots'`, [id, {version:1,provider:'local-s3',bucket}, previous]);
}

// The box's clock may go backwards. Compare the times Cloud reserved the uploads.
const newerWeekly = `q.weekly AND q.installation_id=p.installation_id AND
  (SELECT created_at FROM backup_captures WHERE id=q.id)>(SELECT created_at FROM backup_captures WHERE id=p.id)`;

// Storage can keep the file and lose the reply. Commit its schedule before the first write.
async function pinSchedule(client: PoolClient, id: string, installationId: string) {
  const {rows} = await client.query<{weekly:boolean}>(`UPDATE backup_captures SET weekly=${weeklyServiceSql('$2')}
    WHERE id=$1 AND installation_id=$2 AND weekly IS NULL AND expired_at IS NULL
      AND created_at+interval '24 hours'>clock_timestamp()
      AND NOT EXISTS (SELECT 1 FROM backup_points WHERE id=$1) RETURNING weekly`, [id, installationId]);
  return rows[0]?.weekly;
}

const insertSnapshot = `INSERT INTO backup_points(id,venue_id,installation_id,key_version,kind,object_key,digest,size,captured_at,retention,source_node_id,modules,weekly)
  VALUES($1,$2,$3,$4,'snapshot',$5,$6,$7,$8,$9,$10,$11,$12)`;

const metadataColumns = `p.id,p.venue_id AS "venueId",p.installation_id AS "installationId",p.key_version AS "keyVersion",p.kind,p.object_key AS "objectKey",p.digest,p.size,p.captured_at AS "capturedAt",p.retention,p.source_node_id AS "sourceNodeId",p.modules,p.deleting,p.deleted_at AS "deletedAt"`;
const pointColumns = `${metadataColumns},CASE WHEN p.kind='snapshot' THEN COALESCE(q.current_verification,'pending') ELSE p.verification END AS verification`;
export const keptPracticeSql = `p.deleting AND p.ordered_at IS NULL AND p.keep_until > clock_timestamp()
  AND EXISTS (SELECT 1 FROM venues v WHERE v.id=p.venue_id AND v.environment='production')`;
const qualifiedPoints = `backup_points p LEFT JOIN backup_point_qualification q ON q.point_id=p.id`;
type StoredPoint = Omit<BackupPoint, "size" | "capturedAt" | "deletedAt"> & {
  size: string | number;
  capturedAt: Date;
  deletedAt: Date | null;
};
function decodedPoint(row: StoredPoint): BackupPoint {
  return {
    ...row,
    size: Number(row.size),
    capturedAt: row.capturedAt.toISOString(),
    deletedAt: row.deletedAt?.toISOString() ?? null,
  };
}
export async function point(
  client: PoolClient,
  id: string,
): Promise<BackupPoint | undefined> {
  const row = (
    await client.query(
      `SELECT ${pointColumns} FROM ${qualifiedPoints} WHERE p.id=$1`,
      [id],
    )
  ).rows[0];
  return row ? decodedPoint(row) : undefined;
}
// Recovery checks the signed proof before consulting evidence; metadata alone carries no verdict.
export async function pointMetadata(client:PoolClient,id:string):Promise<Omit<BackupPoint,'verification'>|undefined>{
  const row=(await client.query<Omit<StoredPoint,'verification'>>(`SELECT ${metadataColumns} FROM backup_points p WHERE p.id=$1`,[id])).rows[0];
  return row?{...row,size:Number(row.size),capturedAt:row.capturedAt.toISOString(),deletedAt:row.deletedAt?.toISOString()??null}:undefined;
}
export async function venuePoints(
  client: PoolClient,
  id: string,
): Promise<BackupPoint[]> {
  const rows = await client.query(
    `SELECT ${pointColumns} FROM ${qualifiedPoints} WHERE p.venue_id=$1 AND p.deleted_at IS NULL AND NOT p.deleting ORDER BY p.captured_at DESC,p.id DESC`,
    [id],
  );
  return rows.rows.map(decodedPoint);
}
export async function checkedRecoveryPoints(client:PoolClient,venueId:string,targetDigest:string,pointId?:string) {
  // OFFSET 0 keeps PostgreSQL from flattening qualification and rechecking other copies for each candidate.
  const {rows}=await client.query<StoredPoint & {attemptId:string}>(
    `SELECT ${pointColumns},q.verification_id AS "attemptId"
      FROM backup_points p JOIN LATERAL (
        SELECT current_verification,verification_id FROM backup_point_qualification
        WHERE point_id=p.id AND current_verification='verified' AND qualified_target_digest=$2 OFFSET 0
      ) q ON true
      WHERE p.venue_id=$1
        AND p.kind='snapshot' AND NOT p.deleting AND p.deleted_at IS NULL
        AND p.object_key='snapshots/' || p.id::text AND ($3::uuid IS NULL OR p.id=$3)
      ORDER BY p.captured_at DESC,p.id DESC LIMIT 50`,
    [venueId,targetDigest,pointId??null],
  );
  return rows.map(({attemptId,...row})=>({point:decodedPoint(row),attemptId}));
}
export async function pointKeys(
  client: PoolClient,
  vault: BackupKeyVault,
  venue: string,
  version: number,
): Promise<BackupKeys> {
  const row = (
    await client.query(
      "SELECT sealed FROM backup_key_versions WHERE venue_id=$1 AND version=$2",
      [venue, version],
    )
  ).rows[0];
  if (!row) backupFail("key_unavailable");
  return vault.open(venue, version, row.sealed);
}
function validateMetadata(m: PointMetadata, maximum: number) {
  if (
    !m ||
    Object.keys(m).sort().join(",") !==
      "capturedAt,digest,modules,retention,size,sourceNodeId" ||
    !uuid(m.sourceNodeId) ||
    !/^[0-9a-f]{64}$/.test(m.digest) ||
    !Number.isSafeInteger(m.size) ||
    m.size < 1 ||
    m.size > maximum ||
    !["daily", "monthly"].includes(m.retention) ||
    !Number.isFinite(Date.parse(m.capturedAt)) ||
    new Date(m.capturedAt).toISOString() !== m.capturedAt ||
    Date.parse(m.capturedAt) > Date.now() + 60000 ||
    !m.modules ||
    typeof m.modules !== "object" ||
    Array.isArray(m.modules) ||
    Object.keys(m.modules).length > 100 ||
    Object.entries(m.modules).some(
      ([k, v]) =>
        !/^[a-z][a-z0-9_-]{0,63}$/.test(k) || !Number.isSafeInteger(v) || v < 0,
    )
  )
    backupFail("invalid_metadata");
}
function sameMetadata(p: BackupPoint, m: PointMetadata) {
  return (
    p.digest === m.digest &&
    p.size === m.size &&
    p.capturedAt === m.capturedAt &&
    p.retention === m.retention &&
    p.sourceNodeId === m.sourceNodeId &&
    JSON.stringify(Object.entries(p.modules).sort()) ===
      JSON.stringify(Object.entries(m.modules).sort())
  );
}
interface DueCopy {id: string; day: string}
const dueDays = (copies: DueCopy[]) => new Set(copies.map(p => p.day)).size;
const stands = (versions: StoredVersion[], size: string) => versions.some(v => v.latest && !v.marker && v.size === Number(size));
/** Whether Paris holds this very file. Storage that keeps no receipt is judged by the size alone. */
async function wholeInParis(objects: ObjectStore, found: StoredCopy, file: {key: string; size: string; digest: string}) {
  if (!stands(found.second ?? [], file.size)) return false;
  const receipt = await objects.monthlyReceipt?.(file.key);
  return !receipt || receipt.digest === file.digest;
}
// The venue stays locked while storage is searched.
const searchLimitMs = 20000;
// The proxy and the page give up at 15 seconds: an order must not go through after they have.
const orderLimitMs = 12000;
/** A pass already running keeps its own time. */
export const startRetention = (client: PoolClient, venueId: string) =>
  client.query("UPDATE backup_jobs SET available_at=clock_timestamp() WHERE kind='retention' AND venue_id=$1 AND status='pending'", [venueId]);
/** Trusted local control-plane API. There is no unauthenticated customer provisioning endpoint. */
export class BackupCatalogue {
  readonly #planMode: PlanMode;
  readonly #pool: Pool;
  readonly #vault: BackupKeyVault;
  readonly #objects: ObjectFactory;
  readonly #exitRanges?: ExitRangeOptions;
  readonly #customerSnapshotsOnly: boolean;
  #exitStage?: ExitStage;
  readonly #stageMonth?:StageMonth;
  constructor(pool: Pool, vault: BackupKeyVault, objects: ObjectFactory, planMode: PlanMode = 'existing', exitRanges?: ExitRangeOptions, customerSnapshotsOnly = false,stageMonth?:StageMonth) {
    this.#stageMonth=stageMonth;
    this.#planMode = planMode;
    this.#pool = pool;
    this.#vault = vault;
    this.#objects = objects;
    this.#exitRanges = exitRanges;
    this.#customerSnapshotsOnly = customerSnapshotsOnly;
  }
  get exitRangesEnabled() { return this.#exitRanges?.enabled === true; }

  async #exitPoint(client: PoolClient, venueId: string, pointId: string, fence: MutationFence, deadline: PublicationDeadline, maxBytes = exitDownloadMaxBytes, exporting = false) {
    if (!(exporting && this.#planMode === 'existing') && this.#planMode !== 'test-free-paid' && this.#planMode !== 'test-venue-levels') backupFail('local_integration_only');
    // The database must release its locks even when the HTTP request times out first.
    await client.query("SELECT set_config('transaction_timeout',$1,true)",[`${deadline.remaining()}ms`]);
    await fence(client);
    await lockVerificationPolicy(client);
    const storage = location(await lockBackupLocation(client, venueId, exporting));
    const {rows:[row]} = await client.query<StoredPoint>(`SELECT ${pointColumns} FROM ${qualifiedPoints}
      WHERE p.id=$1 AND p.venue_id=$2 AND p.kind='snapshot' AND p.deleted_at IS NULL
        AND (NOT p.deleting OR ($3 AND ${keptPracticeSql}))`, [pointId, venueId, exporting]);
    if (!row) backupFail('unavailable');
    const selected = decodedPoint(row);
    if (!exporting && selected.verification !== 'verified') backupFail('unverified');
    if (selected.size > maxBytes) backupFail('download_too_large');
    await fence(client);
    const place=await snapshotLocation(client,pointId,storage);
    return {storage:place,selected,monthly:place!==storage};
  }
  async #stageExit(venueId: string, pointId: string, fence: MutationFence, requestSignal: AbortSignal, rangeOwner?: ExitDownloadOwner, exporting = false, outputLimit?:number) {
    const clock = (ms: number) => new PublicationDeadline(Date.now() + ms);
    // An owner export gives its long fetch and each database check a clock of its own.
    const shared = exporting ? undefined : clock(rangeOwner ? 25_000 : 10_000);
    // Version 2 replaces the 49-byte Cloud header with a 71-byte header.
    const maxBytes = outputLimit!==undefined ? Math.min(MAX_OBJECT_BYTES,outputLimit-22)
      : rangeOwner || exporting ? MAX_OBJECT_BYTES : exitDownloadMaxBytes;
    const check = async () => {
      const deadline = shared ?? clock(10_000);
      const read = await deadline.run(() => transaction(this.#pool, client =>
        this.#exitPoint(client, venueId, pointId, fence, deadline, maxBytes, exporting)));
      requestSignal.throwIfAborted();
      return read;
    };
    const first = await check();
    const objects = first.monthly?undefined:this.#objects(first.storage);
    const stage = first.monthly?this.#stageMonth:undefined;
    let slot: ExitStage | undefined, source: ReplayableObject | undefined;
    try {
      if (this.#exitRanges) slot = await this.#claimExitStage(this.#exitRanges.stageRoot);
      const deadline = shared ?? clock(180_000);
      const signal = AbortSignal.any([deadline.signal, requestSignal]);
      const fetch = () => {
        const options={maxBytes,signal,timeoutMs:deadline.remaining(),...(slot?{temporaryRoot:slot.directory}:{})};
        if(stage)return stage(first.storage,first.selected.objectKey,options);
        if(!objects||!('stage' in objects))backupFail('unavailable');
        return objects.stage(first.selected.objectKey,undefined,options);
      };
      // A private slot stays occupied while the provider may still be writing into it.
      source = slot ? await fetch() : await deadline.run(fetch, late => { void late.dispose().catch(() => {}); });
      if (slot) slot.source = source;
      const second = await check();
      this.#matchExitStage(source, first.selected, first.storage, second);
      if (slot) Object.assign(slot, {owner: rangeOwner, selected: first.selected, storage: first.storage});
      return {source, slot};
    } catch (error) {
      if (slot) await this.#closeExitStage(slot);
      else await source?.dispose();
      throw error;
    }
  }

  #matchExitStage(source: ReplayableObject, original: BackupPoint, location: StorageLocation,
    {selected, storage}: {selected: BackupPoint; storage: StorageLocation}) {
    // Only the same qualified bytes, location and key can reuse the staged copy.
    if (source.receipt.digest !== selected.digest || source.receipt.size !== selected.size ||
        original.objectKey !== selected.objectKey || original.keyVersion !== selected.keyVersion ||
        JSON.stringify(location) !== JSON.stringify(storage)) backupFail('unavailable');
  }

  async #claimExitStage(root: string) {
    const slot: ExitStage = {directory: join(root, 'exit-download'), id: randomUUID()};
    try { await mkdir(slot.directory, {mode: 0o700}); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') backupFail('exit_busy');
      throw error;
    }
    this.#exitStage = slot;
    return slot;
  }

  #expireExitStage(slot: ExitStage, ms = 600_000) {
    clearTimeout(slot.timer);
    slot.timer = setTimeout(() => { void this.#closeExitStage(slot).catch(() => {}); }, ms).unref();
  }

  #trackExitStream(slot: ExitStage, stream: Readable) {
    // Tracking progress must leave the response adapter in control of when the stream flows.
    stream.pause().on('data', () => this.#expireExitStage(slot));
    slot.stream = stream;
    this.#expireExitStage(slot);
    return stream;
  }

  #closeExitStage(slot: ExitStage) {
    if (this.#exitStage !== slot) return Promise.resolve();
    return slot.closing ??= (async () => {
      clearTimeout(slot.timer);
      const stream = slot.stream;
      if (stream && !stream.closed) {
        const closed = finished(stream, {cleanup:true}).catch(() => {});
        stream.destroy();
        await closed;
      }
      await slot.source?.dispose();
      await rm(slot.directory, {recursive: true, force: true});
      if (this.#exitStage === slot) this.#exitStage = undefined;
    })().catch(error => {
      if (!slot.cleanupFailed) console.error('Could not clear the private exit download stage');
      slot.cleanupFailed = true;
      slot.closing = undefined;
      this.#expireExitStage(slot, 1000);
      throw error;
    });
  }

  async exportSnapshot(venueId:string, pointId:string, fence:MutationFence, signal:AbortSignal, released:MutationFence, maxBytes?:number) {
    if (!this.#exitRanges) backupFail('unavailable');
    const {source,slot}=await this.#stageExit(venueId,pointId,fence,signal,undefined,true,maxBytes);
    if (!slot) backupFail('unavailable');
    try {
      const file=join(slot.directory,'export');
      const point=slot.selected!;
      const keys=await transaction(this.#pool,client=>pointKeys(client,this.#vault,venueId,point.keyVersion));
      await exportBackup(source,keys.recoveryKey,file,signal);
      const {size}=await stat(file);
      if(maxBytes!==undefined&&size>maxBytes)backupFail('download_too_large');
      await transaction(this.#pool,async client=>{
        const current=await this.#exitPoint(client,venueId,pointId,fence,new PublicationDeadline(Date.now()+10_000),MAX_OBJECT_BYTES,true);
        this.#matchExitStage(source,point,slot.storage!,current);
        signal.throwIfAborted();
        await released(client);
        signal.throwIfAborted();
      });
      signal.throwIfAborted();
      this.#expireExitStage(slot);
      return {size,capturedAt:point.capturedAt,sourceNodeId:point.sourceNodeId,
        open:()=>this.#trackExitStream(slot,createReadStream(file)),dispose:()=>this.#closeExitStage(slot)};
    } catch(error) {
      await this.#closeExitStage(slot);
      throw error;
    }
  }

  async exitArchive(venueId: string, pointId: string, fence: MutationFence, requestSignal: AbortSignal) {
    const {source, slot} = await this.#stageExit(venueId, pointId, fence, requestSignal);
    if (!slot) return source;
    this.#expireExitStage(slot);
    return {receipt: source.receipt, open: () => this.#trackExitStream(slot, source.open()), dispose: () => this.#closeExitStage(slot)};
  }

  async startExitRange(owner: ExitDownloadOwner, fence: MutationFence, signal: AbortSignal) {
    if (!this.exitRangesEnabled) backupFail('unavailable');
    const {source, slot} = await this.#stageExit(owner.venueId, owner.pointId, fence, signal, owner);
    if (!slot) backupFail('unavailable');
    this.#expireExitStage(slot);
    return {attemptId: slot.id, size: source.receipt.size};
  }

  #ownedExitStage(owner: ExitDownloadOwner, attemptId: string) {
    const slot = this.#exitStage, bound = slot?.owner;
    if (slot?.id !== attemptId || !bound) return undefined;
    return bound.session === owner.session && bound.venueId === owner.venueId && bound.pointId === owner.pointId ? slot : undefined;
  }

  async readExitRange(owner: ExitDownloadOwner, attemptId: string, offset: number, fence: MutationFence, signal: AbortSignal) {
    const slot = this.#ownedExitStage(owner, attemptId);
    if (!slot?.source || !slot.selected || !slot.storage || slot.closing || slot.cleanupFailed) backupFail('unavailable');
    const size = slot.source.receipt.size;
    if (!Number.isSafeInteger(offset) || offset < 0 || offset >= size || offset % exitRangeBytes) backupFail('invalid_range');
    const deadline = new PublicationDeadline(Date.now() + 10_000);
    const current = await deadline.run(() => transaction(this.#pool, client =>
      this.#exitPoint(client, owner.venueId, owner.pointId, fence, deadline, MAX_OBJECT_BYTES)));
    signal.throwIfAborted();
    if (this.#exitStage !== slot || slot.closing || slot.cleanupFailed) backupFail('unavailable');
    this.#matchExitStage(slot.source, slot.selected, slot.storage, current);
    if (slot.stream) backupFail('exit_busy');
    const length = Math.min(size - offset, exitRangeBytes);
    const stream = this.#trackExitStream(slot, slot.source.open({offset, length}));
    const cancel = () => { stream.destroy(); void this.#closeExitStage(slot).catch(() => {}); };
    signal.addEventListener('abort', cancel, {once: true});
    stream.once('close', () => {
      signal.removeEventListener('abort', cancel);
      slot.stream = undefined;
      if (!stream.readableEnded) void this.#closeExitStage(slot).catch(() => {});
    });
    return {stream, length, size};
  }

  async releaseExitRange(owner: ExitDownloadOwner, attemptId: string) {
    const slot = this.#ownedExitStage(owner, attemptId);
    if (slot) await this.#closeExitStage(slot);
  }

  async cancelExitSession(session: string) {
    const slot = this.#exitStage;
    if (slot?.owner?.session === session) await this.#closeExitStage(slot);
  }
  async exitArchiveKey(venueId: string, pointId: string, fence: MutationFence) {
    const deadline = new PublicationDeadline(Date.now() + 10_000);
    return deadline.run(() => transaction(this.#pool, async client => {
      const {selected} = await this.#exitPoint(client, venueId, pointId, fence, deadline,
        this.exitRangesEnabled ? MAX_OBJECT_BYTES : exitDownloadMaxBytes);
      return (await pointKeys(client, this.#vault, venueId, selected.keyVersion)).recoveryKey;
    }));
  }
  async exitArchiveManifest(venueId: string, pointId: string, fence: MutationFence) {
    const deadline = new PublicationDeadline(Date.now() + 10_000);
    return deadline.run(() => transaction(this.#pool, async client => {
      const {selected} = await this.#exitPoint(client, venueId, pointId, fence, deadline,
        this.exitRangesEnabled ? MAX_OBJECT_BYTES : exitDownloadMaxBytes);
      // Current qualification binds the archive manifest version, timestamp and digest to this point.
      return {archiveManifestVersion: 1, capturedAt: selected.capturedAt, archiveSha256: selected.digest, laterChanges: 'unknown'};
    }));
  }
  async provision(installationId: string, l: StorageLocation, client?: PoolClient) {
    validateLocation(l);
    const provision = async (client: PoolClient) => {
      const install = await active(client, installationId, this.#planMode, this.#customerSnapshotsOnly),
        prior = (
          await client.query(
            "SELECT * FROM backup_locations WHERE venue_id=$1 FOR UPDATE",
            [install.venue_id],
          )
        ).rows[0];
      if (prior) {
        if (
          prior.endpoint !== l.endpoint || prior.bucket !== l.bucket || prior.region !== l.region
        )
          backupFail("conflict");
        let reclaimed = false;
        if (prior.installation_id !== installationId) {
          const predecessor = await client.query(`WITH RECURSIVE retired AS (
            SELECT id FROM installations WHERE superseded_by=$1 AND venue_id=$2 AND revoked_at IS NOT NULL
            UNION ALL SELECT i.id FROM installations i JOIN retired r ON i.superseded_by=r.id
              WHERE i.venue_id=$2 AND i.revoked_at IS NOT NULL
          ) SELECT 1 FROM retired WHERE id=$3`, [installationId, install.venue_id, prior.installation_id]);
          if (!predecessor.rowCount) backupFail("conflict");
          const version = prior.active_key_version + 1;
          await client.query('INSERT INTO backup_key_versions(venue_id,version,sealed) VALUES($1,$2,$3)',
            [install.venue_id, version, this.#vault.create(install.venue_id, version)]);
          await client.query('UPDATE backup_locations SET installation_id=$2,active_key_version=$3 WHERE venue_id=$1',
            [install.venue_id, installationId, version]);
          reclaimed = true;
        }
        const setup=(await client.query("SELECT state FROM installation_services WHERE installation_id=$1 AND service='retained_snapshots'",[installationId])).rows[0];
        if(reclaimed || ((this.#planMode==='test-free-paid'||this.#planMode==='test-venue-levels') && setup?.state==='unconfigured')) {
          await provisionRetainedService(client, installationId, l.bucket, prior.installation_id);
          await client.query('UPDATE installations SET configuration_revision=configuration_revision+1 WHERE id=$1',[installationId]);
        }
        return;
      }
      await client.query(
        "INSERT INTO backup_locations(venue_id,installation_id,endpoint,bucket,region) VALUES($1,$2,$3,$4,$5)",
        [install.venue_id, installationId, l.endpoint, l.bucket, l.region],
      );
      await client.query(
        "INSERT INTO backup_key_versions(venue_id,version,sealed) VALUES($1,1,$2)",
        [install.venue_id, this.#vault.create(install.venue_id, 1)],
      );
      await client.query(
        "UPDATE installation_services SET state='provisioning',configuration=$2 WHERE installation_id=$1 AND service='retained_snapshots'",
        [
          installationId,
          { version: 1, provider: "local-s3", bucket: l.bucket },
        ],
      );
      await client.query(
        "UPDATE installations SET configuration_revision=configuration_revision+1 WHERE id=$1",
        [installationId],
      );
    };
    return client ? provision(client) : transaction(this.#pool, provision);
  }
  async rotate(installationId: string) {
    return transaction(this.#pool, async (client) => {
      const install = await active(client, installationId, this.#planMode, this.#customerSnapshotsOnly),
        l = await lockBackupLocation(client, install.venue_id, this.#customerSnapshotsOnly),
        version = l.active_key_version + 1;
      await client.query(
        "INSERT INTO backup_key_versions(venue_id,version,sealed) VALUES($1,$2,$3)",
        [
          install.venue_id,
          version,
          this.#vault.create(install.venue_id, version),
        ],
      );
      await client.query(
        "UPDATE backup_locations SET active_key_version=$2 WHERE venue_id=$1",
        [install.venue_id, version],
      );
      return version;
    });
  }
  async weeklyPresence(installationId: string, id: string, fence?: MutationFence) {
    if (!uuid(id)) backupFail("conflict");
    const result = await transaction(this.#pool, async (client) => {
      const install = await active(client, installationId, this.#planMode, this.#customerSnapshotsOnly);
      const l = await lockBackupLocation(client, install.venue_id, this.#customerSnapshotsOnly);
      await fence?.(client);
      await requireSnapshotAdmission(client, install.venue_id, this.#planMode);
      if (l.installation_id !== installationId) return;
      const {rows: [row]} = await client.query(
        `SELECT p.deleted_at, p.deleting, q.current_verification FROM ${qualifiedPoints}
         WHERE p.id=$1 AND p.venue_id=$2 AND p.installation_id=$3 AND p.kind='snapshot' AND p.weekly`,
        [id, install.venue_id, installationId],
      );
      if (!row) return;
      return {row, storage: location(l)};
    });
    if (!result) return "unknown";
    const {row, storage} = result;
    if (row.deleted_at) return "gone";
    if (row.deleting) return "unknown";
    if (row.current_verification === "failed") return "failed";
    try {
      const objects = this.#objects(storage);
      if (!objects.newestUpload) return "unknown";
      if (!await objects.newestUpload("snapshots/" + id)) return "gone";
      return row.current_verification === "verified" ? "present" : "unknown";
    } catch {
      return "unknown";
    }
  }
  async reserveCapture(installationId: string, id: string, fence?: MutationFence) {
    if (!uuid(id)) backupFail("conflict");
    return transaction(this.#pool, async (client) => {
      const install = await active(client, installationId, this.#planMode, this.#customerSnapshotsOnly),
        l = await lockBackupLocation(client, install.venue_id, this.#customerSnapshotsOnly);
      await fence?.(client);
      await requireSnapshotAdmission(client, install.venue_id, this.#planMode);
      await client.query(
        "INSERT INTO backup_captures(id,venue_id,installation_id,key_version) VALUES($1,$2,$3,$4) ON CONFLICT(id) DO NOTHING",
        [id, install.venue_id, installationId, l.active_key_version],
      );
      const row = (
        await client.query("SELECT *,expired_at IS NOT NULL OR created_at+interval '24 hours'<=clock_timestamp() AS expired FROM backup_captures WHERE id=$1", [id])
      ).rows[0];
      if (
        row.installation_id !== installationId ||
        row.venue_id !== install.venue_id
      )
        backupFail("conflict");
      if(row.expired)backupFail("capture_expired");
      const keys=await pointKeys(client,this.#vault,install.venue_id,row.key_version);
      await fence?.(client);
      return {
        id,
        venueId: install.venue_id as string,
        keyVersion: row.key_version as number,
        location: location(l),
        incomingKey: "incoming/" + id,
        keys,
      };
    });
  }
  async publish(
    installationId: string,
    id: string,
    m: PointMetadata,
    fence?: MutationFence,
    deadline?: PublicationDeadline,
  ): Promise<BackupPoint> {
    if (!uuid(id)) backupFail("unavailable");
    const venueMode=this.#planMode==='test-venue-levels';
    validateMetadata(m,venueMode?MAX_OBJECT_BYTES:MAX_LEGACY_BACKUP_BYTES);
    const storageOptions=()=>deadline?{signal:deadline.signal,timeoutMs:deadline.remaining()}:undefined;
    return publicationSession(this.#pool,id,deadline,async transact=>{
      const first=await transact(async client=>{
        const install=await active(client,installationId,this.#planMode,this.#customerSnapshotsOnly),l=await lockBackupLocation(client,install.venue_id,this.#customerSnapshotsOnly);
        const capture=(await client.query("SELECT *,expired_at IS NOT NULL OR created_at+interval '24 hours'<=clock_timestamp() AS expired FROM backup_captures WHERE id=$1 AND installation_id=$2",[id,installationId])).rows[0];
        if(!capture)backupFail('unavailable');
        await fence?.(client);
        const prior=await point(client,id);
        if(prior&&!sameMetadata(prior,m))backupFail('conflict');
        if(!prior&&capture.expired)backupFail('capture_expired');
        const permission=venueMode?await readVenuePermissions(client,install.venue_id,'test-venue-levels'):undefined;
        await requireSnapshotAdmission(client, install.venue_id, this.#planMode);
        const weekly=capture.weekly??(!prior&&await pinSchedule(client,id,installationId));
        if(weekly===undefined)backupFail('capture_expired');
        return {prior,weekly,venueId:install.venue_id as string,publicKey:install.public_key as string,generation:permission?.revision,keyVersion:capture.key_version as number,location:location(l)};
      });
      const objects=this.#objects(first.location);
      if(first.prior){await objects.remove('incoming/'+id,storageOptions());return first.prior;}
      if(m.size>MAX_LEGACY_BACKUP_BYTES&&!('stage' in objects))backupFail('invalid_metadata');
      const objectKey='snapshots/'+id;
      let created=false;
      if(!venueMode||!('stage' in objects)||!await retainedMatches(objects,objectKey,m,storageOptions())){
        const source=await staged(objects,'incoming/'+id,venueMode?storageOptions():{...storageOptions(),maxBytes:MAX_LEGACY_BACKUP_BYTES});
        try{
          if(source.receipt.digest!==m.digest||source.receipt.size!==m.size)backupFail('object_mismatch');
          await putStaged(objects,objectKey,source,{...storageOptions(),weekly:first.weekly,created:()=>{created=true;}});
        }finally{await source.dispose();}
      }
      const finish=async(client:PoolClient)=>{
        const install=await active(client,installationId,this.#planMode,this.#customerSnapshotsOnly),l=await lockBackupLocation(client,install.venue_id,this.#customerSnapshotsOnly);
        await fence?.(client);
        const permission=venueMode?await readVenuePermissions(client,install.venue_id,'test-venue-levels'):undefined;
        if(permission?.revision!==first.generation)backupFail('conflict');
        if(install.venue_id!==first.venueId)backupFail('conflict');
        if(install.public_key!==first.publicKey)backupFail('conflict');
        if(l.endpoint!==first.location.endpoint||l.bucket!==first.location.bucket||l.region!==first.location.region)backupFail('conflict');
        const latest=(await client.query("SELECT *,expired_at IS NOT NULL OR created_at+interval '24 hours'<=clock_timestamp() AS expired FROM backup_captures WHERE id=$1 AND installation_id=$2",[id,installationId])).rows[0];
        if(!latest)backupFail('unavailable');
        if(latest.venue_id!==first.venueId||latest.key_version!==first.keyVersion)backupFail('conflict');
        const prior=await point(client,id);
        await requireSnapshotAdmission(client, install.venue_id, this.#planMode);
        if(prior){if(!sameMetadata(prior,m))backupFail('conflict');return prior;}
        if(latest.expired)backupFail('capture_expired');
        await client.query(insertSnapshot,
          [id,first.venueId,installationId,first.keyVersion,objectKey,m.digest,m.size,m.capturedAt,m.retention,m.sourceNodeId,m.modules,first.weekly]);
        return (await point(client,id))!;
      };
      // A COMMIT failure can mean that the record exists. Only a refusal inside the transaction counts.
      let refused=false;
      const published=await transact(client=>finish(client).catch(error=>{
        refused=error instanceof InstallationError?error.code==='permission_denied'||error.code==='revoked':
          error instanceof Error&&/^backup\.(revoked|permission_denied|conflict|capture_expired|unavailable)$/.test(error.message);
        throw error;
      })).catch(async error=>{
        if(!venueMode&&created&&refused)await transact(async client=>{
          const l=await lockBackupLocation(client,first.venueId,this.#customerSnapshotsOnly);
          if(JSON.stringify(location(l))!==JSON.stringify(first.location))return;
          await client.query(`UPDATE backup_captures SET expired_at=COALESCE(expired_at,clock_timestamp()),
            discard_snapshot=true,cleaned_at=NULL,unrecorded_at=NULL WHERE id=$1 AND installation_id=$2 AND venue_id=$3
            AND NOT EXISTS(SELECT 1 FROM backup_points WHERE id=$1)`,[id,installationId,first.venueId]);
        }).catch(()=>console.error('Could not mark a refused backup for removal',id));
        throw error;
      });
      await objects.remove('incoming/'+id,storageOptions());
      return published;
    });
  }
  async verifyClaim(claim:VerificationClaim,verify:DataRestoreVerifier,signal:AbortSignal=new AbortController().signal) {
    const prepared=await transaction(this.#pool,async client=>{
      const attempt=await prepareVerification(client,claim);
      if(!attempt)return;
      const row=(await client.query('SELECT endpoint,bucket,region,paris_only FROM backup_locations l JOIN backup_points p ON p.venue_id=l.venue_id WHERE p.id=$1',[claim.pointId])).rows[0];
      return {attempt,location:location(row),monthly:row.paris_only};
    });
    if(!prepared)return 'stale' as const;
    const {attempt}=prepared;
    const stagingCutoff=claim.diskBackedVerification?Date.parse(attempt.request.attempt.deadline)-DISK_VERIFIER_CLEANUP_MS:undefined;
    let source:ReplayableObject|undefined,output:VerifiedChildOutput|undefined,reason:BackupVerificationReason|undefined;
    try {
      signal.throwIfAborted();
      let keys:BackupKeys;
      try {keys=await transaction(this.#pool,client=>pointKeys(client,this.#vault,attempt.point.venueId,attempt.point.keyVersion));}
      catch {reason='secret_unavailable';throw Error('backup.key_unavailable');}
      signal.throwIfAborted();
      const objects=this.#objects(prepared.location);
      const options:StageOptions={signal};
      if(stagingCutoff!==undefined){
        const remaining=stagingCutoff-Date.now();
        if(remaining<=0)throw Error('backup.verifier_timeout');
        if(!('stage' in objects))throw Error('backup.verifier_configuration');
        options.signal=AbortSignal.any([signal,AbortSignal.timeout(remaining)]);
        options.timeoutMs=remaining;
      }
      try{
        if(prepared.monthly){
          if(!objects.stageMonth)throw Error('backup.second_place_unknown');
          source=await objects.stageMonth(attempt.point.objectKey,options);
        }else source=await staged(objects,attempt.point.objectKey,options);
      }
      catch(error){
        if(options.signal?.aborted&&!signal.aborted)throw Error('backup.verifier_timeout');
        throw error;
      }
      signal.throwIfAborted();
      const stagedReceipt={...source.receipt};
      output=await verify(source,{version:attempt.point.keyVersion,reference:attempt.request.backupKey.reference,secret:keys.recoveryKey},attempt.request,signal);
      // Independent stage and child measurements must agree before an archive verdict.
      const measured=output?.result?.measuredArchive;
      if(output?.result?.status==='invalid'&&stagedReceipt.size>0&&!measured)throw Error('backup.verifier_output');
      if(measured&&(measured.sha256!==stagedReceipt.digest||measured.bytes!==stagedReceipt.size))throw Error('backup.verifier_output');
      const mismatch=stagedReceipt.size!==attempt.point.size?'archive_size_mismatch':stagedReceipt.digest!==attempt.point.digest?'archive_digest_mismatch':undefined;
      if(output?.result?.status==='invalid'&&(mismatch||['archive_size_mismatch','archive_digest_mismatch'].includes(output.result.reason))&&output.result.reason!==mismatch)throw Error('backup.verifier_output');
    } catch(error) {
      if(!reason)reason=isBackupCancellation(error,signal)?'cancelled':error instanceof Error&&error.message==='backup.verifier_timeout'?'deadline':error instanceof Error&&error.message==='backup.verifier_resource'?'resource_limit':error instanceof Error&&error.message==='backup.verifier_cleanup'?'cleanup_uncertain':'unexpected';
    } finally {
      // A verdict becomes admissible only after the caller-owned encrypted stage is gone.
      try {await source?.dispose();}catch {reason='cleanup_uncertain';}
    }
    if(!reason&&signal.aborted)reason='cancelled';
    return transaction(this.#pool,client=>reason?recordVerificationUnavailable(client,attempt,reason):admitVerification(client,attempt,output!));
  }
  /** Orders the owner's chosen copies destroyed, all or none. `ordered` hears once of the copies this call added, in the same transaction. */
  async order(venueId: string, ids: string[], fence: MutationFence, ordered: (client: PoolClient, order: {ids: string[]; noneLeft: boolean}) => Promise<void>): Promise<void> {
    if (!uuid(venueId) || !ids.length || !ids.every(uuid)) backupFail('unavailable');
    const deadline = new PublicationDeadline(Date.now() + orderLimitMs);
    await transaction(this.#pool, async client => {
      await client.query("SELECT set_config('transaction_timeout',$1,true)", [`${deadline.remaining()}ms`]);
      await fence(client);
      await lockBackupLocation(client, venueId, this.#customerSnapshotsOnly);
      await expireRecoveries(client, venueId);
      const {rows} = await client.query<{id: string; done: boolean; used: boolean; passed: boolean}>(`SELECT p.id,p.ordered_at IS NOT NULL OR p.deleted_at IS NOT NULL AS done,${passedCheckSql('p')} AS passed,
        EXISTS(SELECT 1 FROM backup_recoveries r WHERE r.point_id=p.id AND r.status<>'closed') AS used
        FROM backup_points p WHERE p.venue_id=$1 AND p.kind='snapshot' AND p.id=ANY($2::uuid[]) ORDER BY p.id`, [venueId, ids]);
      if (rows.length !== new Set(ids).size) backupFail('unavailable');
      if (rows.some(p => p.used)) backupFail('in_use');
      const fresh = rows.filter(p => !p.done), added = fresh.map(p => p.id);
      if (!added.length) return;
      await client.query('UPDATE backup_points SET deleting=true,ordered_at=statement_timestamp() WHERE id=ANY($1::uuid[])', [added]);
      const {rows: listed} = await client.query<{verified: boolean}>(`SELECT q.current_verification='verified' AS verified FROM ${qualifiedPoints}
        WHERE p.venue_id=$1 AND p.kind='snapshot' AND p.deleted_at IS NULL AND (NOT p.deleting OR (${keptPracticeSql}))`, [venueId]);
      // A half-destroyed copy the page hides would come back to it. While another is listed, or when none ordered now had passed its check, it may be the last good one.
      if (!listed.length && fresh.some(p => p.passed)) await client.query(`UPDATE backup_points SET ordered_at=statement_timestamp()
        WHERE venue_id=$1 AND kind='snapshot' AND deleting AND deleted_at IS NULL AND ordered_at IS NULL`, [venueId]);
      await ordered(client, {ids: added, noneLeft: !listed.some(p => p.verified)});
      await startRetention(client, venueId);
    });
  }
  async #arrived(objects:ObjectStore,key:string,id:string){
    const found=await objects.look?.(key).catch(error=>{throw Object.assign(error,{copyId:id});});
    if(!found?.second)backupFail('second_place_unknown');
    return found.second.filter(version=>!version.marker);
  }
  // Commit sight of the copy before removal. A lost removal reply can leave an empty listing.
  async #pending(client:PoolClient,objects:ObjectStore,id:string,key:string){
    const {rows:[pending]}=await client.query(`SELECT paris_transfer+interval '24 hours'<=clock_timestamp() AS elapsed
      FROM backup_points WHERE id=$1 AND paris_transfer IS NOT NULL AND NOT paris_seen`,[id]);
    if(!pending)return false;
    // An old version under a delete marker was there before this copy was sent.
    if((await this.#arrived(objects,key,id)).some(v=>v.latest)){
      // It may be another file, with the copy still to come: look again seven days after the deletion.
      await client.query('UPDATE backup_points SET paris_seen=true,paris_recheck=true WHERE id=$1',[id]);
      return true;
    }
    if(!pending.elapsed)throw Object.assign(Error('backup.copy_on_its_way'),{copyId:id});
    return false;
  }
  async destroyOrdered(venueId: string, fence?: MutationFence, skip: string[] = []): Promise<string | null> {
    const result=await transaction(this.#pool, async client => {
      const l = await lockBackupLocation(client, venueId, this.#customerSnapshotsOnly);
      await fence?.(client);
      await expireRecoveries(client, venueId);
      const {rows: [row]} = await client.query<{id:string;key:string;weekly:boolean;recheck:boolean;paris_seen:boolean}>(`SELECT p.id,p.object_key AS key,p.weekly,p.paris_seen,p.deleted_at IS NOT NULL AS recheck FROM backup_points p
        WHERE p.venue_id=$1 AND p.id<>ALL($2::uuid[]) AND
          ((p.ordered_at IS NOT NULL AND p.deleted_at IS NULL) OR
           ((p.paris_recheck OR p.paris_transfer IS NOT NULL) AND p.deleted_at+interval '168 hours'<=clock_timestamp()))
          AND NOT EXISTS(SELECT 1 FROM backup_recoveries r WHERE r.point_id=p.id AND r.status<>'closed')
        ORDER BY p.deleted_at NULLS FIRST,p.ordered_at,p.captured_at,p.id LIMIT 1`, [venueId, skip]);
      if (!row) return null;
      const objects=this.#objects(location(l));
      if(row.recheck){
        const late=row.paris_seen||(await this.#arrived(objects,row.key,row.id)).length>0;
        if(late&&!row.paris_seen){
          await client.query('UPDATE backup_points SET paris_seen=true WHERE id=$1',[row.id]);
          return {retry:true};
        }
        if(late)await this.#destroy(client,objects,row.id,[row.key],true,true);
        await fence?.(client);
        await client.query('UPDATE backup_points SET paris_transfer=NULL,paris_seen=false,paris_recheck=false WHERE id=$1',[row.id]);
        return {id:row.id,late};
      }
      if(await this.#pending(client,objects,row.id,row.key))return {retry:true};
      await this.#destroy(client, objects, row.id, [row.key, 'incoming/' + row.id],row.weekly,true);
      await fence?.(client);
      // An order spends none of the operator's allowance.
      await client.query(`UPDATE backup_points SET deleted_at=clock_timestamp(),
        paris_transfer=CASE WHEN NOT paris_seen THEN paris_transfer END,paris_seen=false WHERE id=$1`, [row.id]);
      return {id:row.id,late:false};
    });
    if(!result)return null;
    if('retry' in result)return this.destroyOrdered(venueId,fence,skip);
    if(result.late)console.warn('Removed a late monthly backup',result.id);
    return result.id;
  }
  async #destroy(client: PoolClient, objects: ObjectStore, id: string, keys: string[], weekly=false, removeMonthly=false) {
    // A lost connection has already released the locks: then nothing more may go.
    const lost = new AbortController(), onError = () => lost.abort();
    client.on('error', onError);
    try { for (const key of keys) await objects.remove(key, {signal: lost.signal,weekly,removeMonthly}, () => client.query('SELECT 1')); }
    catch (error) { throw Object.assign(error as Error, {copyId: id}); }
    finally { client.removeListener('error', onError); }
  }
  /** Destroys one copy that is due, for good. Copies in skip have already refused in this pass. The month in again has gone from Paris and is copied there first. */
  async cleanupOne(venueId: string, now = new Date(), fence?: MutationFence, skip: string[] = [], transfers:string[]=[], claim?:{renewMs:number;renew:()=>Promise<void>;signal:AbortSignal}, missing:string[]=[], again?:string): Promise<string | null> {
    if (!uuid(venueId) || !Number.isFinite(now.getTime())) backupFail("unavailable");
    const admitted = async (client: PoolClient) => {
      if (!await snapshotsAllowed(client, venueId, this.#planMode)) return null;
      await lockVerificationPolicy(client);
      const l = await lockBackupLocation(client, venueId, this.#customerSnapshotsOnly);
      await fence?.(client);
      if (!await snapshotServiceActive(client, venueId, this.#planMode)) return null;
      return l;
    };
    const candidate=(client:PoolClient)=>client.query(`SELECT p.id,p.object_key,p.digest,p.size,p.paris_transfer,
        p.paris_transfer+interval '24 hours'<=clock_timestamp() AS elapsed,
        date_trunc('month',c.created_at AT TIME ZONE 'UTC')::date::text AS month
        FROM backup_points p JOIN backup_captures c ON c.id=p.id
        WHERE p.venue_id=$1 AND p.id<>ALL($3::uuid[])
          AND NOT EXISTS(SELECT 1 FROM backup_captures pending WHERE pending.id=ANY($4::uuid[])
            AND date_trunc('month',pending.created_at AT TIME ZONE 'UTC')=date_trunc('month',c.created_at AT TIME ZONE 'UTC'))
          AND CASE WHEN p.id=$5 THEN ${checkedWeekSql} ELSE p.id<>ALL($2::uuid[]) AND ${monthNotCopiedSql} END
        ORDER BY p.id IS NOT DISTINCT FROM $5 DESC,c.created_at,p.id LIMIT 1`,[venueId,skip,missing,transfers,again]);
    const selected = await transaction(this.#pool, async client => {
      const l = await admitted(client);
      if (!l) return null;
      await expireRecoveries(client, venueId);
      // Dates come from this machine, lateness and practice dates from the database: five minutes apart, nothing is destroyed.
      const {rows: [clock]} = await client.query<{agrees: boolean}>('SELECT abs(extract(epoch FROM clock_timestamp()-$1::timestamptz))<300 AS agrees', [new Date()]);
      if (!clock?.agrees) return 'clock_wrong' as const;
      const {rows:[file]}=await candidate(client);
      if(file)return {file,location:location(l)};
      // A mark or a past date alone passes nothing.
      const {rows: due} = await client.query<{id: string; key: string; size: string; digest: string; weekly: boolean; weeklyUpload:boolean; monthly:boolean; practice: boolean; weeklyService: boolean; day: string}>(
        `SELECT p.id,p.object_key AS key,p.size,p.digest,policy.weekly,${weeklyServiceSql('$3')} AS "weeklyService",p.weekly AS "weeklyUpload",
            p.paris_month IS NOT NULL AND p.verification<>'failed' AND p.keep_until IS NULL AND NOT p.paris_only AND NOT policy.rotate AS monthly,p.keep_until IS NOT NULL AS practice,(SELECT (c.created_at AT TIME ZONE 'UTC')::date::text FROM backup_captures c WHERE c.id=p.id) AS day
          FROM backup_points p CROSS JOIN LATERAL
            (SELECT p.weekly AND p.installation_id=$3 AND ${weeklyServiceSql('$3')} AND NOT p.paris_only AS weekly,
             (SELECT count(DISTINCT m.paris_month) FROM backup_points m WHERE m.venue_id=p.venue_id AND m.deleted_at IS NULL
               AND NOT m.practice AND NOT m.deleting AND m.ordered_at IS NULL AND m.verification='verified' AND m.paris_month>p.paris_month)>=3 AS rotate) policy
          WHERE p.venue_id=$1 AND p.deleted_at IS NULL AND p.ordered_at IS NULL
          AND NOT EXISTS(SELECT 1 FROM backup_recoveries r WHERE r.point_id=p.id AND r.status<>'closed')
          AND (p.keep_until IS NOT NULL OR NOT ${keptUncheckedSql(weeklyServiceSql('$3'),'$2')})
          AND CASE WHEN p.keep_until IS NOT NULL THEN p.practice AND p.deleting AND p.keep_until<=$2
            WHEN p.paris_only AND ${weeklyServiceSql('$3')} THEN policy.rotate
            WHEN policy.weekly THEN p.deleting OR EXISTS(SELECT 1 FROM backup_points q WHERE q.venue_id=p.venue_id AND ${newerWeekly}
              AND q.kind='snapshot' AND NOT q.deleting AND q.deleted_at IS NULL
              AND ${passedCheckSql('q')})
            ELSE (${retentionExpirySql})<=$2 AND p.id IS DISTINCT FROM (SELECT q.id FROM backup_points q WHERE q.venue_id=$1 AND q.kind='snapshot'
              AND NOT q.deleting AND q.deleted_at IS NULL ORDER BY ${keepOrderSql('q')} LIMIT 1) END
          -- A daily fallback can itself be due. Skipping it must never select a weekly file under the daily rule.
          ORDER BY p.keep_until IS NULL,policy.weekly DESC,p.deleting DESC,p.captured_at,p.id`, [venueId, now, l.installation_id]);
      // An interrupted weekly removal is cancelled when the file is no longer due: after a schedule or box change, or because it must stay unchecked.
      const cancelled = await client.query<{id: string}>(`SELECT id FROM backup_points WHERE venue_id=$1 AND weekly AND deleting
        AND deleted_at IS NULL AND ordered_at IS NULL AND keep_until IS NULL AND id<>ALL($2::uuid[])`, [venueId, [...skip,...due.map(p => p.id)]]);
      if (cancelled.rows.length) await this.#unmark(client, venueId, this.#objects(location(l)), cancelled.rows.map(p => p.id), due.filter(p => !p.practice));
      if (due.every(p => p.practice)) await this.#withinCeiling(client, l, 0);
      const first = due.find(p => !skip.includes(p.id));
      if (!first) return null;
      if (first.practice) return {...first, location: location(l), kept: null, due: due.filter(p => !p.practice)};
      const objects = this.#objects(location(l)), kept = await this.#keptCopy(client, venueId, objects, undefined, first.weekly ? first.id : undefined);
      const routine = due.filter(p => !p.practice && p.id !== kept);
      if (!kept) {
        await this.#unmark(client, venueId, objects, routine.filter(p=>!skip.includes(p.id)).map(p => p.id), routine);
        return 'no_checked_copy' as const;
      }
      if (!await this.#withinCeiling(client, l, dueDays(routine))) return 'too_many_due' as const;
      const row = routine.find(p => !skip.includes(p.id));
      if (!row) return null;
      await client.query('UPDATE backup_points SET deleting=true WHERE id=$1', [row.id]);
      return {...row, location: location(l), kept, due: routine};
    });
    if (!selected) return null;
    if (typeof selected === 'string') backupFail(selected);
    const objects = this.#objects(selected.location);
    if('file' in selected){
      const file=selected.file;
      let failure:Error|undefined;
      if(!objects.copyMonthly)backupFail('second_place_unknown');
      // Keep the venue available for reservations and owner orders during storage I/O.
      await claim?.renew();
      const arrived=file.paris_transfer&&(await this.#arrived(objects,file.object_key,file.id)).some(v=>v.latest);
      if(!arrived){
        if(file.paris_transfer&&!file.elapsed){
          transfers.push(file.id);
          throw Object.assign(Error('backup.copy_on_its_way'),{copyId:file.id});
        }
        const started=await transaction(this.#pool,async client=>{
          const l=await admitted(client);
          if(!l||JSON.stringify(location(l))!==JSON.stringify(selected.location))return false;
          const {rows:[current]}=await candidate(client);
          if(current?.id!==file.id||current.object_key!==file.object_key)return false;
          if(current.paris_transfer&&(!file.paris_transfer||!current.elapsed))return false;
          // Even a successful retry leaves the original request's address due for a final look.
          await client.query(`UPDATE backup_points SET paris_seen=false,paris_recheck=paris_recheck OR paris_transfer IS NOT NULL,
            paris_transfer=clock_timestamp() WHERE id=$1`,[file.id]);
          return true;
        });
        if(!started)return null;
      }
      const lost=new AbortController();
      const timer=claim?setInterval(()=>{void claim.renew().catch(error=>lost.abort(error));},claim.renewMs):undefined;
      let settled=false;
      try{
        const result=arrived?await objects.monthlyReceipt?.(file.object_key):
          await objects.copyMonthly(file.object_key,claim?AbortSignal.any([lost.signal,claim.signal]):lost.signal);
        settled=!!result;
        if(!result||result.digest!==file.digest||result.size!==Number(file.size))backupFail('object_conflict');
      }catch(error){
        const cause=error as Error & {copyRefused?:boolean};
        settled||=!arrived&&(!!cause.copyRefused||cause.name==='NoSuchKey');
        if(settled&&cause.name==='NoSuchKey')missing.push(file.id);
        else failure=Object.assign(Error('backup.copy_transfer_failed',{cause:error}),{copyId:file.id});
      }finally{clearInterval(timer);}
      await transaction(this.#pool,async client=>{
        const l=await lockBackupLocation(client,venueId,this.#customerSnapshotsOnly);
        if(settled&&(failure||missing.includes(file.id)))await client.query('UPDATE backup_points SET paris_transfer=NULL,paris_recheck=paris_recheck OR $2 WHERE id=$1 AND deleted_at IS NULL',[file.id,!!arrived]);
        if(failure||missing.includes(file.id))return;
        await fence?.(client);
        const {rows:[current]}=await candidate(client);
        if(current?.id===file.id&&current.object_key===file.object_key&&current.digest===file.digest&&current.size===file.size&&
          current.month===file.month&&JSON.stringify(location(l))===JSON.stringify(selected.location))
          await client.query('UPDATE backup_points SET paris_month=$2,paris_transfer=NULL,paris_seen=false WHERE id=$1',[file.id,file.month]);
      });
      claim?.signal.throwIfAborted();
      if(failure)throw failure;
      return this.cleanupOne(venueId,now,fence,skip,transfers,claim,missing);
    }
    // One transaction holds the policy and venue locks through the second look, the removal and the record.
    const refused = await transaction(this.#pool, async client => {
      const l = await admitted(client);
      // After a switch of schedule, the next pass must choose again.
      if (!l || (await client.query(`SELECT ${weeklyServiceSql('$1')} AS weekly`, [l.installation_id])).rows[0].weekly !== selected.weeklyService) return 'stopped';
      if (!(await client.query(`SELECT 1 FROM backup_points p WHERE p.id=$1 AND p.deleting AND p.deleted_at IS NULL AND p.ordered_at IS NULL
        AND (p.keep_until IS NOT NULL OR NOT ${keptUncheckedSql(weeklyServiceSql('$2'),'$3')})
        AND NOT EXISTS(SELECT 1 FROM backup_recoveries r WHERE r.point_id=p.id AND r.status<>'closed')`, [selected.id, l.installation_id, now])).rowCount) return 'stopped';
      if (selected.kept && !await this.#keptCopy(client, venueId, objects, selected.kept)) {
        await this.#unmark(client, venueId, objects, [selected.id], selected.due);
        return 'no_checked_copy';
      }
      // On daily service a month is due only once it has expired, wherever it stands.
      const found = selected.weeklyService && selected.monthly ? await objects.look?.(selected.key) : undefined;
      if (found) {
        if (!await wholeInParis(objects, found, selected)) {
          // The month keeps its date: without it, this file would be removed as an ordinary week.
          if (stands(found.main, selected.size) && (await client.query("UPDATE backup_points SET deleting=false WHERE id=$1 AND verification='verified'", [selected.id])).rowCount) return 'copy_again';
          await this.#unmark(client, venueId, objects, [selected.id], selected.due, found);
          return 'not_in_paris';
        }
        // This also settles a copy whose reply was lost.
        await client.query('UPDATE backup_points SET paris_transfer=NULL,paris_seen=false WHERE id=$1', [selected.id]);
      }
      if(await this.#pending(client,objects,selected.id,selected.key))return 'seen';
      await this.#destroy(client, objects, selected.id, [selected.key],selected.weeklyUpload,!selected.monthly);
      await fence?.(client);
      if(selected.monthly)await this.#recordParisOnly(client,[selected.id]);
      else await this.#recordDeleted(client, venueId, [selected.id], selected.due);
    });
    // Only the next pass may remove this month, after another look in Paris.
    if(refused==='copy_again'||refused==='not_in_paris')skip.push(selected.id);
    if(refused==='seen'||refused==='copy_again'||refused==='not_in_paris')
      return this.cleanupOne(venueId,now,fence,skip,transfers,claim,missing,refused==='copy_again'?selected.id:undefined);
    if (refused === 'no_checked_copy') backupFail(refused);
    return refused ? null : selected.id;
  }
  /** Refuses more days at once than ordinary clean-up reaches, unless the operator allowed that number. */
  async #withinCeiling(client: PoolClient, l: {venue_id: string; cleanup_due: number | null; cleanup_allowed: number | null}, days: number): Promise<boolean> {
    const within = days <= Math.max(maxDueDays, l.cleanup_allowed ?? 0);
    const due = within ? null : days, allowed = within && days > maxDueDays ? days : null;
    if (due !== l.cleanup_due || allowed !== l.cleanup_allowed)
      await client.query('UPDATE backup_locations SET cleanup_due=$2,cleanup_allowed=$3 WHERE venue_id=$1', [l.venue_id, due, allowed]);
    return within;
  }
  /** Spends the operator's allowance with the record, so more days than are left need a new answer. */
  async #recordDeleted(client: PoolClient, venueId: string, ids: string[], due: DueCopy[]) {
    await client.query('UPDATE backup_points SET deleted_at=COALESCE(deleted_at,clock_timestamp()),paris_transfer=CASE WHEN NOT paris_seen THEN paris_transfer END,paris_seen=false WHERE id=ANY($1::uuid[]) AND deleting', [ids]);
    await client.query('UPDATE backup_locations SET cleanup_allowed=CASE WHEN $2::integer>$3 THEN LEAST(cleanup_allowed,$2) END WHERE venue_id=$1 AND cleanup_allowed IS NOT NULL',
      [venueId, dueDays(due.filter(p => !ids.includes(p.id))), maxDueDays]);
  }
  async #recordParisOnly(client:PoolClient,ids:string[]){
    await client.query("UPDATE backup_jobs SET status='completed',last_error=NULL,claim_id=NULL,lease_until=NULL WHERE kind='verify' AND target_id=ANY($1::uuid[])",[ids]);
    await client.query('UPDATE backup_points SET paris_only=true,deleting=false WHERE id=ANY($1::uuid[])',[ids]);
  }
  /** A marked copy whose file stands goes back on the owner's page; its weekly check starts again unless it is held only in Paris. A month found only in Paris is recorded as such, and a copy found in neither place as deleted. A look already made at the only copy named is not repeated. */
  async #unmark(client: PoolClient, venueId: string, objects: ObjectStore, ids: string[], due: DueCopy[], looked?: StoredCopy) {
    const {rows} = await client.query<{id: string; key: string; size: string; digest: string; paris: boolean; month: boolean}>("SELECT id,object_key AS key,size,digest,paris_only AS paris,weekly AND paris_month IS NOT NULL AND verification<>'failed' AS month FROM backup_points WHERE id=ANY($1::uuid[]) AND deleting AND deleted_at IS NULL ORDER BY captured_at DESC,id", [ids]);
    const back: string[] = [], moved: string[] = [], gone: string[] = [], end = Date.now() + searchLimitMs;
    for (const p of rows) {
      // The next pass goes on with the rest, which stay marked.
      if (Date.now() > end) break;
      const found = looked ?? await objects.look?.(p.key);
      if (!found || stands((p.paris ? found.second : found.main) ?? [], p.size)) back.push(p.id);
      else if (p.month && !found.main.length && await wholeInParis(objects, found, p)) moved.push(p.id);
      else if (!found.main.length && !found.second?.length && !await this.#pending(client,objects,p.id,p.key)) gone.push(p.id);
    }
    if (gone.length) await this.#recordDeleted(client, venueId, gone, due);
    if (moved.length) await this.#recordParisOnly(client, moved);
    await client.query(`WITH back AS (UPDATE backup_points SET deleting=false WHERE id=ANY($1::uuid[]) AND deleting RETURNING id,paris_only)
      UPDATE backup_jobs SET status='pending',attempts=0,claim_id=NULL,lease_until=NULL,available_at=clock_timestamp() WHERE kind='verify' AND status='completed' AND target_id IN(SELECT id FROM back WHERE NOT paris_only)`, [back]);
  }
  /** The newest copy, or the one named, that passed its latest check and whose file stands in both places. */
  async #keptCopy(client: PoolClient, venueId: string, objects: ObjectStore, only?: string, replacing?: string): Promise<string | null> {
    const {rows} = await client.query<{id: string; key: string; size: string; weekly:boolean}>(`SELECT q.id,q.object_key AS key,q.size,q.weekly FROM backup_points q
      WHERE q.venue_id=$1 AND ($2::uuid IS NULL OR q.id=$2) AND q.kind='snapshot'
        AND ($3::uuid IS NULL OR EXISTS(SELECT 1 FROM backup_points p WHERE p.id=$3 AND ${newerWeekly}))
        AND NOT q.paris_only AND NOT q.deleting AND q.deleted_at IS NULL AND ${passedCheckSql('q')} ORDER BY ${keepOrderSql('q')}`, [venueId, only, replacing]);
    const end = Date.now() + searchLimitMs;
    for (const q of rows) {
      if (Date.now() > end) throw new Error('backup.search_timeout');
      if (!objects.look) return q.id;
      const {main, second} = await objects.look(q.key);
      if (stands(main, q.size) && (q.weekly || !second || stands(second, q.size))) return q.id;
    }
    return null;
  }
  async cleanupCapture(venueId:string,fence?:MutationFence,skip:string[]=[]):Promise<string|null>{
    if(!uuid(venueId))backupFail('unavailable');
    const selected=await transaction(this.#pool,async client=>{
      const l=await lockBackupLocation(client,venueId,this.#customerSnapshotsOnly);await fence?.(client);
      const row=(await client.query(`SELECT c.id,c.discard_snapshot,EXISTS(SELECT 1 FROM backup_points p WHERE p.id=c.id) AS published
        FROM backup_captures c WHERE c.venue_id=$1 AND c.cleaned_at IS NULL
        AND(c.expired_at IS NOT NULL OR c.created_at+interval '24 hours 16 minutes'<=clock_timestamp())
        AND(c.unrecorded_at IS NULL OR c.unrecorded_at<clock_timestamp()-interval '1 day') AND c.id<>ALL($2::uuid[])
        ORDER BY c.created_at,c.id LIMIT 1`,[venueId,skip])).rows[0];
      if(!row)return null;
      // Tombstones block new publication before either object is removed; UUIDs cannot be reused.
      await client.query('UPDATE backup_captures SET expired_at=COALESCE(expired_at,clock_timestamp()) WHERE id=$1',[row.id]);
      return {id:row.id as string,published:row.published as boolean,discard:row.discard_snapshot as boolean,location:location(l)};
    });
    if(!selected)return null;
    const objects=this.#objects(selected.location);
    if(selected.discard)await transaction(this.#pool,async client=>{
      const l=await lockBackupLocation(client,venueId,this.#customerSnapshotsOnly);
      await fence?.(client);
      if(JSON.stringify(location(l))!==JSON.stringify(selected.location))backupFail('conflict');
      const {rows:[row]}=await client.query(`SELECT weekly FROM backup_captures WHERE id=$1 AND venue_id=$2
        AND discard_snapshot AND expired_at IS NOT NULL AND NOT EXISTS(SELECT 1 FROM backup_points WHERE id=$1)
        FOR UPDATE`,[selected.id,venueId]);
      if(!row)return;
      await this.#destroy(client,objects,selected.id,['snapshots/'+selected.id],row.weekly,true);
      await fence?.(client);
      await client.query('UPDATE backup_captures SET discard_snapshot=false WHERE id=$1',[selected.id]);
    });
    try{await objects.remove('incoming/'+selected.id);}catch(error){throw Object.assign(error as Error,{copyId:selected.id});}
    // A stored copy without a record may be a good one that a restored database forgot: report it, never destroy it.
    const found=selected.published||!objects.look?undefined:await objects.look('snapshots/'+selected.id);
    const unrecorded=!!found&&(found.main.length>0||(found.second?.length??0)>0);
    await transaction(this.#pool,async client=>{
      await lockBackupLocation(client,venueId,this.#customerSnapshotsOnly);await fence?.(client);
      await client.query(unrecorded?'UPDATE backup_captures SET unrecorded_at=clock_timestamp() WHERE id=$1'
        :'UPDATE backup_captures SET unrecorded_at=NULL,cleaned_at=COALESCE(cleaned_at,clock_timestamp()) WHERE id=$1 AND expired_at IS NOT NULL',[selected.id]);
    });
    return selected.id;
  }

}
