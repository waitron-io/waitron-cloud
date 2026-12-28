import { createPublicKey, verify } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { effectiveVenueLevel, levelAllows, readBillingVenue, readVenueHistory, type PlanMode, transaction } from "@waitron-cloud/registration";
import { backupPlan, backupFail, location, uuid } from "./catalogue.ts";
import type { BackupKeyVault } from "./keys.ts";
import { MAX_RESTORE_KEY_MS, type StorageCredentials, type StorageLocation } from "./storage.ts";

type StreamCredentials = StorageCredentials & { expiresAt?: string };

export function validStreamCredentials(value: StreamCredentials): boolean {
  if (!value || typeof value.accessKeyId !== "string" || !value.accessKeyId ||
      typeof value.secretAccessKey !== "string" || !value.secretAccessKey) return false;
  const fields = ["accessKeyId", "secretAccessKey"];
  if (exactObject(value, fields)) return true;
  if (!exactObject(value, [...fields, "sessionToken", "expiresAt"]) ||
      typeof value.sessionToken !== "string" || !value.sessionToken ||
      typeof value.expiresAt !== "string") return false;
  const expires = Date.parse(value.expiresAt), now = Date.now();
  return expires > now && expires <= now + MAX_RESTORE_KEY_MS;
}

export interface ManagedStreamProvision {
  writerReference: string;
  readerReference: string;
  writerCredentials: StreamCredentials;
}

export interface ManagedStreamAuthority {
  provision(input: {
    venueId: string;
    location: StorageLocation;
    prefix: string;
  }): Promise<ManagedStreamProvision>;
  read(
    readerReference: string,
    location: StorageLocation,
    key: string,
  ): Promise<Buffer>;
  newestUpload?(readerReference:string,location:StorageLocation,prefix:string):Promise<Date|undefined>;
  reader?(input:{reference:string;venueId:string;location:StorageLocation;prefix:string}):Promise<StreamCredentials>;
}

export interface ManagedStreamInput {
  sourceNodeId: string;
  pointerSignerPublicKey: string;
}
export type ManagedStreamFence = (client: PoolClient) => Promise<void>;

export interface ManagedStreamConfiguration {
  venueId: string;
  installationId: string;
  configurationRevision: number;
  streamId: string;
  sourceNodeId: string;
  bucket: StorageLocation & StreamCredentials & { prefix: string };
}

export interface ManagedStreamRecovery {
  venueId: string;
  installationId: string;
  configurationRevision: number;
  keyVersion: number;
  streamId: string;
  sourceNodeId: string;
  pointerSignerPublicKey: string;
  location: StorageLocation;
  prefix: string;
  readerReference: string;
  generation: string | null;
  recoverableAt: string | null;
  checkedAt: string | null;
}

interface StreamRow {
  venue_id: string;
  installation_id: string;
  requested_revision: number;
  configuration_revision: number;
  key_version: number;
  source_node_id: string;
  pointer_signer_public_key: string;
  object_prefix: string;
  writer_reference: string;
  reader_reference: string;
  generation: string | null;
  recoverable_at: Date | null;
  observed_at: Date | null;
  endpoint: string;
  bucket: string;
  region: string;
}

interface PointerBody {
  recovery?: { signerPublicKey: string; keyNumber: number; masterKeyId: string };
  streamId: string;
  term: number;
  nodeId: string;
  generation: string;
  writtenAt: string;
}

function exactObject(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).sort().join(",") === [...keys].sort().join(",")
  );
}

function canonicalize(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(",")}]`;
  const object = value as Record<string, unknown>;
  return `{${Object.keys(object)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalize(object[key])}`)
    .join(",")}}`;
}

function publicKey(value: string) {
  try {
    if (!/^[A-Za-z0-9+/]{59}=$/.test(value)) throw new Error();
    const bytes = Buffer.from(value, "base64");
    if (bytes.toString("base64") !== value) throw new Error();
    const key = createPublicKey({ key: bytes, type: "spki", format: "der" });
    if (
      key.asymmetricKeyType !== "ed25519" ||
      !key.export({ type: "spki", format: "der" }).equals(bytes)
    )
      throw new Error();
    return key;
  } catch {
    backupFail("invalid_stream_configuration");
  }
}

function validInput(input: ManagedStreamInput) {
  if (
    !exactObject(input, ["sourceNodeId", "pointerSignerPublicKey"]) ||
    !uuid(input.sourceNodeId)
  )
    backupFail("invalid_stream_configuration");
  publicKey(input.pointerSignerPublicKey);
}

function validProvision(value: ManagedStreamProvision) {
  if (
    !exactObject(value, ["writerReference", "readerReference", "writerCredentials"]) ||
    typeof value.writerReference !== "string" ||
    !value.writerReference ||
    value.writerReference.length > 512 ||
    typeof value.readerReference !== "string" ||
    !value.readerReference ||
    value.readerReference.length > 512 ||
    !validStreamCredentials(value.writerCredentials)
  )
    backupFail("storage_grant");
}

function sameSource(row: StreamRow, installationId: string, input: ManagedStreamInput) {
  return row.installation_id === installationId && sameWriter(row, input);
}

function sameWriter(row: StreamRow, input: ManagedStreamInput) {
  return row.source_node_id === input.sourceNodeId &&
    row.pointer_signer_public_key === input.pointerSignerPublicKey;
}

async function checkReplacement(
  client: PoolClient, row: StreamRow, input: ManagedStreamInput,
  install: {id:string;venue_id:string;location_owner:string;configuration_revision:number},
  revision: number,
) {
  if (install.configuration_revision !== revision || install.location_owner !== install.id ||
      row.writer_reference !== `writer:${install.venue_id}` || !sameWriter(row, input)) backupFail("conflict");
  // Only the installation bound to the stream could have collected its last writer grant.
  const retired = (await client.query(
    `SELECT revoked_at + $3 * interval '1 millisecond' <= clock_timestamp() AS ready
     FROM installations WHERE id=$1 AND venue_id=$2 AND revoked_at IS NOT NULL AND superseded_by IS NOT NULL`,
    [row.installation_id, install.venue_id, MAX_RESTORE_KEY_MS],
  )).rows[0];
  if (!retired) backupFail("conflict");
  if (!retired.ready) backupFail("temporarily_unavailable");
}

function canRenew(row: StreamRow, install: { configuration_revision: number; managed: boolean }, revision: number) {
  return row.configuration_revision === install.configuration_revision &&
    (row.requested_revision === revision || (install.managed && row.configuration_revision === revision));
}

export function streamLocation(row: StorageLocation): StorageLocation {
  const place = location(row);
  if (place.region === "eu-south-2" && /^waitron-es-snapshot-[0-9]{12}-eu-south-2$/.test(place.bucket))
    place.bucket = place.bucket.replace("-snapshot-", "-stream-");
  return place;
}

function decodeRow(row: StreamRow): ManagedStreamRecovery {
  return {
    venueId: row.venue_id,
    installationId: row.installation_id,
    configurationRevision: row.configuration_revision,
    keyVersion: row.key_version,
    streamId: row.venue_id,
    sourceNodeId: row.source_node_id,
    pointerSignerPublicKey: row.pointer_signer_public_key,
    location: streamLocation(row),
    prefix: row.object_prefix,
    readerReference: row.reader_reference,
    generation: row.generation,
    recoverableAt: row.recoverable_at?.toISOString() ?? null,
    checkedAt: row.observed_at?.toISOString() ?? null,
  };
}

export async function customerLiveAllowed(client: PoolClient, venueId: string) {
  // Billing transitions lock the venue before changing either the level or its trials.
  const venue = (await client.query(
    "SELECT organisation_id,legal_business_id FROM venues WHERE id=$1 AND environment='production' FOR SHARE", [venueId],
  )).rows[0];
  if (!venue) return false;
  const scope = {organisationId: venue.organisation_id, legalBusinessId: venue.legal_business_id};
  const context = {client, scope};
  const billing = await readBillingVenue(context, venueId);
  if (billing.lapsedOn) return false;
  const day = (await client.query("SELECT (clock_timestamp() AT TIME ZONE 'UTC')::date::text AS day")).rows[0].day;
  const level = billing.scheduledLevel === 'registered' && billing.scheduledOn && billing.scheduledOn <= day
    ? billing.scheduledLevel : billing.level;
  if (levelAllows(level, "continuous_backup")) return true;
  const {trials} = await readVenueHistory(context, venueId);
  return levelAllows(effectiveVenueLevel(level, trials, day), "continuous_backup");
}

async function lockedInstallation(client: PoolClient, installationId: string, mode: PlanMode, customer: boolean) {
  if (!uuid(installationId)) backupFail("unavailable");
  const initial=(await client.query('SELECT venue_id FROM installations WHERE id=$1',[installationId])).rows[0];if(!initial)backupFail('unavailable');
  await backupPlan(client,initial.venue_id,mode);
  if (customer && !await customerLiveAllowed(client, initial.venue_id)) backupFail("permission_denied");
  const row = (
    await client.query(
      `SELECT i.*,v.environment,l.endpoint,l.bucket,l.region,l.active_key_version,l.installation_id AS location_owner
       FROM installations i JOIN venues v ON v.id=i.venue_id
       JOIN backup_locations l ON l.venue_id=i.venue_id
       WHERE i.id=$1 FOR UPDATE OF i`,
      [installationId],
    )
  ).rows[0];
  if (!row) backupFail("unavailable");
  if ((customer || mode === 'test-venue-levels') && row.venue_id !== initial.venue_id) backupFail('permission_denied');
  if (row.revoked_at || row.superseded_by) backupFail("revoked");
  if (!customer && row.environment !== "test") backupFail("local_integration_only");
  if (row.id !== installationId) backupFail("conflict");
  const service = (await client.query(
    "SELECT state,configuration FROM installation_services WHERE installation_id=$1 AND service='continuous_backup'",
    [installationId],
  )).rows[0];
  if (mode === "test-venue-levels" && service?.configuration.testCloudEnabled === false) backupFail("permission_denied");
  return { ...row, serviceState: service?.state, managed: service?.configuration.managed === true && service.state !== "unconfigured" };
}

async function streamRow(client: PoolClient, venueId: string, lock = false) {
  return (
    await client.query<StreamRow>(
      `SELECT s.*,l.endpoint,l.bucket,l.region FROM backup_managed_streams s
       JOIN backup_locations l ON l.venue_id=s.venue_id WHERE s.venue_id=$1${lock ? " FOR UPDATE OF s" : ""}`,
      [venueId],
    )
  ).rows[0];
}

function configuration(
  row: StreamRow,
  provision: ManagedStreamProvision,
): ManagedStreamConfiguration {
  return {
    venueId: row.venue_id,
    installationId: row.installation_id,
    configurationRevision: row.configuration_revision,
    streamId: row.venue_id,
    sourceNodeId: row.source_node_id,
    bucket: {
      ...streamLocation(row),
      prefix: row.object_prefix,
      ...provision.writerCredentials,
    },
  };
}

function pointer(bytes: Buffer, expected: StreamRow): PointerBody & { signature: string } {
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    backupFail("invalid_stream_pointer");
  }
  if (!exactObject(value, ["body", "signature"]) || typeof value.signature !== "string")
    backupFail("invalid_stream_pointer");
  const body = value.body;
  const fields = ["streamId", "term", "nodeId", "generation", "writtenAt"];
  if (!exactObject(body, fields) && !exactObject(body, [...fields, "recovery"]))
    backupFail("invalid_stream_pointer");
  if ("recovery" in body) {
    const recovery = body.recovery;
    if (
      !exactObject(recovery, ["signerPublicKey", "keyNumber", "masterKeyId"]) ||
      recovery.signerPublicKey !== expected.pointer_signer_public_key ||
      typeof recovery.keyNumber !== "number" ||
      !Number.isInteger(recovery.keyNumber) ||
      recovery.keyNumber < 1 ||
      recovery.keyNumber > 0xffffffff ||
      typeof recovery.masterKeyId !== "string" ||
      !/^[a-f0-9]{16}$/.test(recovery.masterKeyId)
    ) backupFail("invalid_stream_pointer");
  }
  if (
    typeof body.streamId !== "string" ||
    !Number.isSafeInteger(body.term) ||
    Number(body.term) < 0 ||
    typeof body.nodeId !== "string" ||
    typeof body.generation !== "string" ||
    typeof body.writtenAt !== "string" ||
    body.streamId !== expected.venue_id ||
    body.nodeId !== expected.source_node_id
  )
    backupFail("invalid_stream_pointer");
  const generation = /^gen-(0|[1-9][0-9]*)-([A-Za-z0-9][A-Za-z0-9-]*)-([0-9]{8}T[0-9]{6}Z)$/.exec(
    body.generation,
  );
  const written = new Date(body.writtenAt);
  if (
    !generation ||
    Number(generation[1]) !== body.term ||
    generation[2] !== body.nodeId ||
    Number.isNaN(written.getTime()) ||
    written.toISOString() !== body.writtenAt ||
    !/^[A-Za-z0-9+/]{86}==$/.test(value.signature)
  )
    backupFail("invalid_stream_pointer");
  const signature = Buffer.from(value.signature, "base64");
  if (
    signature.length !== 64 ||
    signature.toString("base64") !== value.signature ||
    !verify(
      null,
      Buffer.from(
        canonicalize({ purpose: "waitron.stream.pointer.v1", pointer: body }),
        "utf8",
      ),
      publicKey(expected.pointer_signer_public_key),
      signature,
    )
  )
    backupFail("invalid_stream_pointer");
  return { ...(body as unknown as PointerBody), signature: value.signature };
}

function tooFarAhead(point: PointerBody) {
  return Date.parse(point.writtenAt) > Date.now() + 60_000;
}

class ReadLiveCopy {
  readonly row:StreamRow;
  readonly authority:ManagedStreamAuthority;
  constructor(row:StreamRow,authority:ManagedStreamAuthority){
    this.row=row;
    this.authority=authority;
  }
}

async function observeLive({row,authority}:ReadLiveCopy) {
  try {
    const bytes=await authority.read(row.reader_reference,streamLocation(row),row.object_prefix+'current.json');
    const point=pointer(bytes,row);
    if(!point.recovery)return {row};
    if(tooFarAhead(point))return {row,failed:true,future:true};
    const latest=await authority.newestUpload?.(row.reader_reference,streamLocation(row),row.object_prefix+point.generation+'/');
    if(!latest||!Number.isFinite(latest.getTime()))return {row};
    return {row,point,recoverableAt:latest.toISOString()};
  } catch(error) {
    if(error instanceof Error&&error.message==='backup.invalid_stream_pointer')return {row};
    console.warn('Cloud live recovery storage read failed',row.venue_id);
    return {row,failed:true};
  }
}
export type LiveObservation=Awaited<ReturnType<typeof observeLive>>;

// Roll back the first pass before storage I/O. Run the same permission and
// selection checks with fresh locks before using the observation.
export async function recoveryTransaction<T>(pool:Pool,action:(client:PoolClient,seen?:LiveObservation)=>Promise<T>){
  try{return await transaction(pool,client=>action(client));}
  catch(error){
    if(!(error instanceof ReadLiveCopy))throw error;
    const seen=await observeLive(error);
    return transaction(pool,client=>action(client,seen));
  }
}

export async function liveRecoveryPoint(client:PoolClient,venueId:string,authority:ManagedStreamAuthority,seen?:LiveObservation){
  // A settings change can advance the installation revision after the last upload.
  const row = (await client.query<StreamRow>(`
    SELECT s.*,l.endpoint,l.bucket,l.region FROM backup_managed_streams s
    JOIN backup_locations l USING (venue_id,installation_id)
    JOIN installations i ON i.id=s.installation_id AND i.venue_id=s.venue_id
    JOIN installation_services a ON a.installation_id=i.id AND a.service='continuous_backup'
    WHERE s.venue_id=$1 AND i.revoked_at IS NULL AND i.superseded_by IS NULL
      AND a.state<>'unconfigured' AND a.configuration @> '{"managed":true}'
      AND a.configuration->>'testCloudEnabled' IS DISTINCT FROM 'false'`, [venueId])).rows[0];
  if (!row) return;
  if(!seen)throw new ReadLiveCopy(row,authority);
  const old=seen.row;
  if(seen.failed||old.venue_id!==row.venue_id||old.installation_id!==row.installation_id||
    old.configuration_revision!==row.configuration_revision||old.reader_reference!==row.reader_reference||
    old.pointer_signer_public_key!==row.pointer_signer_public_key||old.source_node_id!==row.source_node_id||
    old.object_prefix!==row.object_prefix||old.bucket!==row.bucket||old.endpoint!==row.endpoint||old.region!==row.region)
    backupFail('temporarily_unavailable');
  const {point,recoverableAt}=seen;
  if(!point||!recoverableAt||(row.recoverable_at&&Date.parse(point.writtenAt)<row.recoverable_at.getTime()))return;
  return {row,point,recoverableAt};
}

export class ManagedStreams {
  readonly #planMode: PlanMode;
  readonly #customer: boolean;
  readonly #pool: Pool;
  readonly #authority: ManagedStreamAuthority;

  constructor(pool: Pool, _vault: BackupKeyVault, authority: ManagedStreamAuthority, planMode: PlanMode = 'existing', customer = false) {
    this.#customer = customer;
    this.#planMode = planMode;
    this.#pool = pool;
    this.#authority = authority;
  }

  async configure(
    installationId: string,
    revision: number,
    input: ManagedStreamInput,
    fence?: ManagedStreamFence,
  ): Promise<ManagedStreamConfiguration> {
    if (!Number.isSafeInteger(revision) || revision < 0) backupFail("invalid_stream_configuration");
    validInput(input);
    const initial = await transaction(this.#pool, async (client) => {
      const install = await lockedInstallation(client, installationId, this.#planMode, this.#customer);
      await fence?.(client);
      const existing = await streamRow(client, install.venue_id);
      const current = install.configuration_revision === revision;
      const cleared = existing && current && install.serviceState === "unconfigured" &&
        (this.#planMode === "test-free-paid" || this.#planMode === "test-venue-levels");
      const refresh = existing && current && existing.configuration_revision < revision && install.managed;
      if (existing && existing.installation_id !== installationId) {
        await checkReplacement(client, existing, input, install, revision);
        return {install, existing, replacing:true, cleared:false, refresh:false};
      }
      if (existing) {
        if (!sameSource(existing, installationId, input)) backupFail("conflict");
        if (!cleared && !refresh && !canRenew(existing, install, revision)) backupFail("conflict");
      } else if (!current) backupFail("conflict");
      return { install, existing, cleared, refresh, replacing:false };
    });
    const prefix = `streams/${initial.install.venue_id}/`;
    const provision = await this.#authority.provision({
      venueId: initial.install.venue_id,
      location: streamLocation(initial.install),
      prefix,
    });
    validProvision(provision);
    if (initial.replacing && (!provision.writerCredentials.sessionToken ||
        provision.writerReference !== initial.existing!.writer_reference)) backupFail("conflict");
    return transaction(this.#pool, async (client) => {
      const install = await lockedInstallation(client, installationId, this.#planMode, this.#customer);
      await fence?.(client);
      if ((initial.replacing || initial.refresh || this.#customer || this.#planMode === 'test-venue-levels') &&
          (install.venue_id !== initial.install.venue_id || install.endpoint !== initial.install.endpoint ||
           install.bucket !== initial.install.bucket || install.region !== initial.install.region)) backupFail('conflict');
      let row = await streamRow(client, install.venue_id, true);
      if (initial.replacing && (!row || install.location_owner !== installationId)) backupFail("conflict");
      const replacing = initial.replacing && row && row.installation_id !== installationId;
      if (replacing || initial.cleared || initial.refresh) {
        if (replacing && row) {
          if (row.installation_id !== initial.existing!.installation_id) backupFail("conflict");
          await checkReplacement(client, row, input, install, revision);
        } else if (!row || !sameSource(row, installationId, input))
          backupFail("conflict");
        if (initial.refresh && (!install.managed ||
            row.reader_reference !== provision.readerReference)) backupFail("conflict");
        if(install.configuration_revision!==revision || row.configuration_revision!==initial.existing!.configuration_revision)backupFail('conflict');
        row=(await client.query<StreamRow>(`UPDATE backup_managed_streams SET requested_revision=$2,configuration_revision=$2+1,writer_reference=$3,reader_reference=$4,
          installation_id=$8,key_version=$9 WHERE venue_id=$1 RETURNING *,$5::text AS endpoint,$6::text AS bucket,$7::text AS region`,[install.venue_id,revision,provision.writerReference,provision.readerReference,install.endpoint,install.bucket,install.region,
            installationId,replacing ? install.active_key_version : row.key_version])).rows[0]!;
        if (replacing || initial.cleared) await client.query("UPDATE installation_services SET state='provisioning',configuration=$2 WHERE installation_id=$1 AND service='continuous_backup'",[installationId,{version:1,managed:true}]);
        await client.query('UPDATE installations SET configuration_revision=configuration_revision+1 WHERE id=$1',[installationId]);
      } else if (row) {
        if (
          !sameSource(row, installationId, input) ||
          !canRenew(row, install, revision) ||
          row.writer_reference !== provision.writerReference ||
          row.reader_reference !== provision.readerReference
        )
          backupFail("conflict");
      } else {
        if (install.configuration_revision !== revision) backupFail("conflict");
        row = (
          await client.query<StreamRow>(
            `INSERT INTO backup_managed_streams(
              venue_id,installation_id,requested_revision,configuration_revision,key_version,
              source_node_id,pointer_signer_public_key,object_prefix,
              writer_reference,reader_reference)
             VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
             RETURNING *, $11::text AS endpoint,$12::text AS bucket,$13::text AS region`,
            [
              install.venue_id,
              installationId,
              revision,
              revision + 1,
              install.active_key_version,
              input.sourceNodeId,
              input.pointerSignerPublicKey,
              prefix,
              provision.writerReference,
              provision.readerReference,
              install.endpoint,
              install.bucket,
              install.region,
            ],
          )
        ).rows[0]!;
        await client.query(
          `UPDATE installation_services SET state='provisioning',configuration=$2
           WHERE installation_id=$1 AND service='continuous_backup'`,
          [installationId, { version: 1, managed: true }],
        );
        await client.query(
          "UPDATE installations SET configuration_revision=configuration_revision+1 WHERE id=$1",
          [installationId],
        );
      }
      return configuration(row, provision);
    });
  }

  async observe(installationId: string, revision: number, fence?: ManagedStreamFence): Promise<ManagedStreamRecovery> {
    if (!Number.isSafeInteger(revision) || revision < 0) backupFail("conflict");
    const initial = await transaction(this.#pool, async (client) => {
      const install = await lockedInstallation(client, installationId, this.#planMode, this.#customer);
      await fence?.(client);
      const row = await streamRow(client, install.venue_id);
      if (!row || row.installation_id !== installationId || row.configuration_revision !== revision)
        backupFail("conflict");
      if (install.configuration_revision !== revision) backupFail("conflict");
      return row;
    });
    const bytes = await this.#authority.read(
      initial.reader_reference,
      streamLocation(initial),
      `${initial.object_prefix}current.json`,
    );
    const observed = pointer(bytes, initial);
    if (tooFarAhead(observed)) backupFail("invalid_stream_pointer");
    return transaction(this.#pool, async (client) => {
      const install = await lockedInstallation(client, installationId, this.#planMode, this.#customer);
      await fence?.(client);
      const row = await streamRow(client, install.venue_id, true);
      if (
        !row ||
        row.installation_id !== installationId ||
        row.configuration_revision !== revision ||
        install.configuration_revision !== revision
      )
        backupFail("conflict");
      if ((this.#customer || this.#planMode === 'test-venue-levels') &&
          (row.venue_id !== initial.venue_id || row.endpoint !== initial.endpoint ||
           row.bucket !== initial.bucket || row.region !== initial.region)) backupFail('conflict');
      if (!row.recoverable_at || row.recoverable_at.getTime() < Date.parse(observed.writtenAt)) {
        const updated = (
          await client.query<StreamRow>(
            `UPDATE backup_managed_streams SET generation=$2,recoverable_at=$3,observed_at=clock_timestamp()
             WHERE venue_id=$1 RETURNING *, $4::text AS endpoint,$5::text AS bucket,$6::text AS region`,
            [
              row.venue_id,
              observed.generation,
              observed.writtenAt,
              row.endpoint,
              row.bucket,
              row.region,
            ],
          )
        ).rows[0]!;
        return decodeRow(updated);
      }
      return decodeRow(row);
    });
  }

  async recovery(venueId: string, revision: number): Promise<ManagedStreamRecovery | undefined> {
    if (!uuid(venueId) || !Number.isSafeInteger(revision) || revision < 0) return;
    return transaction(this.#pool, async (client) => {
      await backupPlan(client,venueId,this.#planMode);
      const row = await streamRow(client, venueId);
      if (!row || row.configuration_revision !== revision) return;
      return decodeRow(row);
    });
  }
}
