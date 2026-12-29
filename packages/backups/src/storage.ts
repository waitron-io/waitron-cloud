import { Agent } from "node:https";
import { createHash, createPublicKey, sign, type KeyObject } from "node:crypto";
import { Readable } from "node:stream";
import {
  S3Client,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  DeleteObjectCommand,
  type S3ClientConfig,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import {
  STSClient,
  AssumeRoleCommand,
  AssumeRoleWithWebIdentityCommand,
  type Credentials,
} from "@aws-sdk/client-sts";
import {
  MAX_LEGACY_BACKUP_BYTES,
  MAX_OBJECT_BYTES,
  bufferObject,
  stageReadable,
  type ObjectReceipt,
  type ReplayableObject,
  type StageOptions,
} from "./object-transfer.ts";
export { receipt, type ObjectReceipt } from "./object-transfer.ts";
import type { StoredCopy } from "./destroy.ts";
export function monthlyLocation(account:string):StorageLocation {
  return {endpoint:'https://s3.eu-west-3.amazonaws.com',region:'eu-west-3',bucket:'waitron-es-snapshot-'+account+'-eu-west-3'};
}
/** Where the months of a snapshot storage place are kept, or undefined when its name does not say. */
export function monthlyLocationFor(place:StorageLocation):StorageLocation|undefined {
  const account=/^waitron-es-snapshot-([0-9]{12})-eu-south-2$/.exec(place.bucket)?.[1];
  if(!account||place.region!=='eu-south-2'||new URL(place.endpoint).href!=='https://s3.eu-south-2.amazonaws.com/')return undefined;
  return monthlyLocation(account);
}

export interface StorageLocation {
  endpoint: string;
  bucket: string;
  region: string;
}
/** Fixed keys from the settings, or the sign-in of the role the program runs under. */
export type StorageSignIn = NonNullable<S3ClientConfig["credentials"]>;
export interface StorageScope {
  kind: "capture" | "stream" | "restore";
  bucket: string;
  scope: string;
}
export interface StorageCredentials {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
}
export function validateLocation(location: StorageLocation): void {
  try {
    const u = new URL(location.endpoint);
    if (
      u.protocol !== "https:" ||
      u.username ||
      u.password ||
      u.pathname !== "/" ||
      u.search ||
      u.hash ||
      !bucket(location.bucket) ||
      !location.region
    )
      throw new Error();
  } catch {
    throw new Error("backup.storage_configuration");
  }
}
function bucket(value: string) {
  return /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(value);
}
function scopeValid(value: StorageScope) {
  const patterns = {
    capture: /^incoming\/[a-zA-Z0-9-]{1,80}$/,
    stream: /^streams\/[a-zA-Z0-9-]{1,80}\/$/,
    restore: /^snapshots\/[a-zA-Z0-9-]{1,80}$/,
  };
  return (
    bucket(value.bucket) &&
    Object.hasOwn(patterns, value.kind) &&
    patterns[value.kind].test(value.scope)
  );
}
interface AuthorityOptions {
  issuer: string;
  audience: string;
  keyId: string;
  privateKey: KeyObject;
  roles: Record<StorageScope["kind"], string>;
}
/** Only trusted Cloud code selects scopes. Provider policy independently applies the signed claims. */
export class StorageAuthority {
  readonly #options: AuthorityOptions;
  constructor(options: AuthorityOptions) {
    this.#options = options;
  }
  token(scope: StorageScope, now = Date.now()): string {
    if (!scopeValid(scope)) throw new Error("backup.storage_scope");
    const { issuer, audience, keyId, privateKey } = this.#options,
      enc = (v: unknown) =>
        Buffer.from(JSON.stringify(v)).toString("base64url");
    const input =
      enc({ alg: "RS256", kid: keyId, typ: "JWT" }) +
      "." +
      enc({
        iss: issuer,
        aud: audience,
        sub: `${scope.kind}:${scope.bucket}:${scope.scope}`,
        iat: Math.floor(now / 1000),
        exp: Math.floor(now / 1000) + 60,
        ...scope,
      });
    return (
      input +
      "." +
      sign("RSA-SHA256", Buffer.from(input), privateKey).toString("base64url")
    );
  }
  jwks() {
    const { privateKey, keyId } = this.#options;
    return {
      keys: [
        {
          ...createPublicKey(privateKey).export({ format: "jwk" }),
          kid: keyId,
          alg: "RS256",
          use: "sig",
        },
      ],
    };
  }
  async grant(location: StorageLocation, scope: StorageScope, ca?: string) {
    validateLocation(location);
    if (scope.bucket !== location.bucket)
      throw new Error("backup.storage_scope");
    const client = new STSClient({
      endpoint: location.endpoint,
      region: location.region,
      maxAttempts: 1,
      requestHandler: { httpsAgent: new Agent({ ca }) },
    });
    try {
      const result = await client.send(
        new AssumeRoleWithWebIdentityCommand({
          RoleArn: this.#options.roles[scope.kind],
          RoleSessionName: "waitron-backup",
          WebIdentityToken: this.token(scope),
          DurationSeconds: 900,
        }),
        { abortSignal: AbortSignal.timeout(10000) },
      );
      return issued(result.Credentials, 901000);
    } finally {
      client.destroy();
    }
  }
}
/** 15 minutes, and a minute for a clock that runs behind storage's. */
export const MAX_RESTORE_KEY_MS = 960_000;
function issued(c: Credentials | undefined, longest: number) {
  if (
    !c?.AccessKeyId ||
    !c.SecretAccessKey ||
    !c.SessionToken ||
    !c.Expiration ||
    c.Expiration.getTime() <= Date.now() ||
    c.Expiration.getTime() > Date.now() + longest
  )
    throw new Error("backup.storage_grant");
  return {
    credentials: {
      accessKeyId: c.AccessKeyId,
      secretAccessKey: c.SecretAccessKey,
      sessionToken: c.SessionToken,
    },
    expiresAt: c.Expiration.toISOString(),
  };
}
/** On Amazon the server's own sign-in asks for a key that reads one finished copy, and nothing else. */
export class RestoreRole {
  readonly #role: string;
  readonly #credentials: StorageSignIn;
  constructor(role: string, credentials: StorageSignIn) {
    if (typeof role !== "string" || !/^arn:aws:iam::[0-9]{12}:role\/[a-zA-Z0-9-]{1,64}$/.test(role))
      throw new Error("backup.storage_configuration");
    this.#role = role;
    this.#credentials = credentials;
  }
  async grant(location: StorageLocation, scope: StorageScope, ca?: string) {
    validateLocation(location);
    if (scope.kind !== "restore" || !scopeValid(scope) || scope.bucket !== location.bucket)
      throw new Error("backup.storage_scope");
    const file = `arn:aws:s3:::${scope.bucket}/${scope.scope}`;
    return assume(this.#role, this.#credentials, location.region, "waitron-restore", [
      { Effect: "Allow", Action: "s3:GetObject", Resource: file },
      {
        Effect: "Allow",
        Action: "kms:Decrypt",
        Resource: "*",
        Condition: { StringEquals: { "kms:EncryptionContext:aws:s3:arn": file } },
      },
    ], ca);
  }
}

export class StreamRole {
  readonly #role: string;
  readonly #credentials: StorageSignIn;
  readonly bucket: string;

  constructor(role: string, credentials: StorageSignIn) {
    const account = typeof role === "string" && /^arn:aws:iam::([0-9]{12}):role\/[a-zA-Z0-9-]{1,64}$/.exec(role);
    if (!account) throw new Error("backup.storage_configuration");
    this.#role = role;
    this.#credentials = credentials;
    this.bucket = "waitron-es-stream-" + account[1] + "-eu-south-2";
  }

  async grant(location: StorageLocation, venueId: string, access: "writer" | "pointer" | "recovery", ca?: string) {
    validateLocation(location);
    if (location.bucket !== this.bucket || location.region !== "eu-south-2" ||
        !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(venueId) ||
        !["writer", "pointer", "recovery"].includes(access)) throw new Error("backup.storage_scope");
    const resource = "arn:aws:s3:::" + this.bucket;
    const prefix = "streams/" + venueId + "/";
    const actions = access === "writer" ? ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"] : ["s3:GetObject"];
    const statements = access === "pointer"
      ? [{Effect: "Allow", Action: actions, Resource: resource + "/" + prefix + "current.json"}]
      : [
          {Effect: "Allow", Action: actions, Resource: resource + "/" + prefix + "*"},
          {Effect: "Allow", Action: "s3:ListBucket", Resource: resource, Condition: {StringLike: {"s3:prefix": prefix + "*"}}},
        ];
    return assume(this.#role, this.#credentials, location.region, "waitron-stream-" + access, statements, ca);
  }
}

async function assume(role: string, credentials: StorageSignIn, region: string, name: string, statements: object[], ca?: string) {
  // Given no address, the library asks the region's own one, which Spain needs.
  const client = new STSClient({
    region,
    credentials,
    maxAttempts: 1,
    requestHandler: { httpsAgent: new Agent({ ca }) },
  });
  try {
    const result = await client.send(
      new AssumeRoleCommand({
        RoleArn: role,
        RoleSessionName: name,
        DurationSeconds: 900,
        Policy: JSON.stringify({Version: "2012-10-17", Statement: statements}),
      }),
      { abortSignal: AbortSignal.timeout(10000) },
    );
    return issued(result.Credentials, MAX_RESTORE_KEY_MS);
  } finally {
    client.destroy();
  }
}
export class BackupObjects {
  readonly #client: S3Client;
  readonly #temporaryRoot: string | undefined;
  readonly location: StorageLocation;
  constructor(
    location: StorageLocation,
    credentials: StorageSignIn,
    ca?: string,
    temporaryRoot?: string,
  ) {
    validateLocation(location);
    this.location = location;
    this.#temporaryRoot = temporaryRoot;
    const options: S3ClientConfig = {
      endpoint: location.endpoint,
      region: location.region,
      credentials,
      forcePathStyle: true,
      maxAttempts: 1,
      logger: streamingLogger,
      requestHandler: { httpsAgent: new Agent({ ca }) },
    };
    this.#client = new S3Client(options);
  }
  async newestUpload(prefix: string) {
    const abortSignal = AbortSignal.timeout(10000);
    let continuation: string | undefined, newest: Date | undefined;
    do {
      const page = await this.#client.send(new ListObjectsV2Command({
        Bucket: this.location.bucket, Prefix: prefix, ContinuationToken: continuation,
      }), { abortSignal });
      for (const object of page.Contents ?? []) {
        if (!object.LastModified) throw Error("backup.unavailable");
        if (!newest || object.LastModified > newest) newest = object.LastModified;
      }
      if (!page.IsTruncated) return newest;
      continuation = page.NextContinuationToken;
    } while (continuation);
    throw Error("backup.unavailable");
  }
  async signCaptureUpload(key: string) {
    const { endpoint, region, bucket } = this.location;
    if (!scopeValid({ kind: "capture", bucket, scope: key }))
      throw new Error("backup.storage_scope");
    const signIn = this.#client.config.credentials;
    let credentials = await signIn();
    // The library replaces a role's key in its last 5 minutes, but hands out the old one meanwhile.
    if (credentials.expiration && credentials.expiration.getTime() < Date.now() + 300_000)
      credentials = await signIn({ forceRefresh: true });
    const client = new S3Client({
      endpoint,
      region,
      credentials,
      forcePathStyle: true,
      // The box streams bytes after signing, so the URL cannot carry an empty-body checksum.
      requestChecksumCalculation: "WHEN_REQUIRED",
    });
    try {
      const signingDate = new Date(Math.floor(Date.now() / 1000) * 1000);
      const expiresIn = 900;
      const uploadUrl = await getSignedUrl(client, new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        IfNoneMatch: "*",
      }), { signingDate, expiresIn, signableHeaders: new Set(["if-none-match"]) });
      // A link signed with a role's key ends when that key ends.
      const ends = Math.min(signingDate.getTime() + expiresIn * 1000, credentials.expiration?.getTime() ?? Infinity);
      return { uploadUrl, expiresAt: new Date(ends).toISOString() };
    } finally {
      client.destroy();
    }
  }
  async stage(
    key: string,
    streamKey?: string,
    options: StageOptions = {},
  ): Promise<ReplayableObject> {
    const operationSignal = abortSignal(options);
    return this.#stage(key, streamKey, options, operationSignal);
  }
  async #stage(
    key: string,
    streamKey: string | undefined,
    options: StageOptions,
    operationSignal: AbortSignal,
  ): Promise<ReplayableObject> {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const result = await this.#client.send(
          new GetObjectCommand({
            Bucket: this.location.bucket,
            Key: key,
            ...encryption(streamKey),
          }),
          { abortSignal: operationSignal },
        );
        if (!result.Body) throw new Error("backup.object_invalid");
        return await stageReadable(
          result.Body instanceof Readable ? result.Body : Readable.from(result.Body as AsyncIterable<Uint8Array>),
          result.ContentLength as number,
          { temporaryRoot: this.#temporaryRoot, ...options, signal: operationSignal },
        );
      } catch (error) {
        if (operationSignal.aborted) throw new Error("backup.cancelled");
        if (attempt === 0 && transient(error)) continue;
        throw error;
      }
    }
    throw new Error("backup.object_invalid");
  }
  async read(key: string, streamKey?: string): Promise<Buffer> {
    const staged = await this.stage(key, streamKey, {maxBytes:MAX_LEGACY_BACKUP_BYTES});
    const chunks: Buffer[] = [];
    try {
      for await (const chunk of staged.open()) chunks.push(Buffer.from(chunk));
      return Buffer.concat(chunks, staged.receipt.size);
    } finally {
      await staged.dispose();
    }
  }
  async put(
    key: string,
    bytes: Uint8Array,
    streamKey?: string,
  ): Promise<ObjectReceipt> {
    if (bytes.length > MAX_LEGACY_BACKUP_BYTES) throw Error("backup.object_invalid");
    return this.putStaged(key, bufferObject(bytes), streamKey, {maxBytes:MAX_LEGACY_BACKUP_BYTES});
  }
  async putStaged(
    key: string,
    source: ReplayableObject,
    streamKey?: string,
    options: StageOptions = {},
  ): Promise<ObjectReceipt> {
    const expected = source.receipt;
    if (
      !Number.isSafeInteger(expected.size) ||
      expected.size < 1 ||
      expected.size > (options.maxBytes ?? MAX_OBJECT_BYTES) ||
      !/^[0-9a-f]{64}$/.test(expected.digest)
    )
      throw new Error("backup.object_invalid");
    const operationSignal = abortSignal(options);
    for (let attempt = 0; attempt < 2; attempt++) {
      const bodyController = new AbortController();
      const requestSignal = AbortSignal.any([
        operationSignal,
        bodyController.signal,
      ]);
      let bodyError: unknown;
      try {
        const result = await this.#client.send(
          new PutObjectCommand({
            Bucket: this.location.bucket,
            Key: key,
            Body: guardedUploadBody(source.open(), (error) => {
              bodyError = error;
              bodyController.abort(error);
            }),
            ContentLength: expected.size,
            ...(key.startsWith("snapshots/") && !options.weekly ? { Tagging: "schedule=daily" } : {}),
            IfNoneMatch: "*",
            ...encryption(streamKey),
          }),
          { abortSignal: requestSignal },
        );
        if (bodyError !== undefined) throw bodyError;
        if (streamKey && result.SSECustomerAlgorithm !== "AES256")
          throw new Error("backup.encryption_unconfirmed");
        options.created?.();
        return expected;
      } catch (error) {
        if (bodyError !== undefined) throw bodyError;
        if (operationSignal.aborted) throw new Error("backup.cancelled");
        if (status(error) === 412) {
          const prior = await this.#stage(
            key,
            streamKey,
            options,
            requestSignal,
          );
          try {
            if (
              prior.receipt.digest !== expected.digest ||
              prior.receipt.size !== expected.size
            )
              throw new Error("backup.object_conflict");
            return expected;
          } finally {
            await prior.dispose();
          }
        }
        if (attempt === 0 && transient(error)) continue;
        throw error;
      }
    }
    throw new Error("backup.object_invalid");
  }
  async remove(key: string, options: StageOptions = {}): Promise<void> {
    const operationSignal = abortSignal({timeoutMs:10000,...options});
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await this.#client.send(
          new DeleteObjectCommand({ Bucket: this.location.bucket, Key: key }),
          { abortSignal: operationSignal },
        );
        return;
      } catch (error) {
        if (attempt === 0 && transient(error)) continue;
        throw error;
      }
    }
  }
  /** Only the clean-up worker knows the second place, so the clean-up refuses any other storage. */
  async look(_key: string): Promise<StoredCopy> {
    throw new Error("backup.second_place_unknown");
  }
  close() {
    this.#client.destroy();
  }
}
function guardedUploadBody(
  source: Readable,
  failed: (error: unknown) => void,
): Readable {
  return Readable.from(
    (async function* () {
      try {
        for await (const chunk of source) yield chunk;
      } catch (error) {
        // A source failure must abort the request before any SDK wrapper can emit it unhandled.
        failed(error);
      }
    })(),
  );
}
export function status(error: unknown) {
  return error && typeof error === "object" && "$metadata" in error
    ? (error.$metadata as { httpStatusCode?: number }).httpStatusCode
    : undefined;
}
function transient(error: unknown) {
  const code = status(error);
  return (
    code === 408 ||
    code === 429 ||
    (code !== undefined && code >= 500) ||
    (error !== null &&
      typeof error === "object" &&
      "$retryable" in error &&
      Boolean(error.$retryable)) ||
    (error instanceof Error &&
      ["ECONNRESET", "ETIMEDOUT", "EPIPE"].includes(
        (error as Error & { code?: string }).code ?? "",
      ))
  );
}
function abortSignal(options: StageOptions) {
  const deadline = AbortSignal.timeout(options.timeoutMs ?? 30000);
  return options.signal ? AbortSignal.any([options.signal, deadline]) : deadline;
}
const streamingLogger = {
  debug() {},
  info() {},
  warn(...values: unknown[]) {
    if (values[0] !== "An error was encountered in a non-retryable streaming request.")
      console.warn(...values);
  },
  error() {},
};
function encryption(key?: string) {
  if (key === undefined) return {};
  if (!/^[A-Za-z0-9+/]{43}=$/.test(key))
    throw new Error("backup.key_unavailable");
  return {
    SSECustomerAlgorithm: "AES256",
    SSECustomerKey: key,
    SSECustomerKeyMD5: createHash("md5")
      .update(Buffer.from(key, "base64"))
      .digest("base64"),
  };
}
