import {createPublicKey,verify} from 'node:crypto';
import {PairingError,type PairingClaims} from '@waitron-io/contract';
export {PairingError,pairingPayload,verifyPairingProof,verifyPairingV4Proof,verifyPairingV5Proof,verifyPairingDemoProof,type PairingDemoClaims,type PairingAction,type PairingClaims,type PairingV4Claims} from '@waitron-io/contract';
export const isPairingUuid=(value:unknown):value is string=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);

const unsafeText=/[\u0000-\u001f\u007f-\u009f\u2028\u2029\uD800-\uDFFF]/u;
export const isTaxNumber=(value:unknown):value is string=>typeof value==='string'&&!!value.replace(/[\s-]/g,'')&&[...value].length<=32&&!unsafeText.test(value);

export type LiveBusiness = {organisationId:string;legalBusinessId:string;country:string;taxNumber:string;name:string};
export type GoLiveBinding = {business?:LiveBusiness; sourceInstallationId: string; nodeId: string; tunnelPublicKey: string};
export type PairingAttempt = PairingClaims & {goLive?: GoLiveBinding};

export function readGoLivePairing(payload: string, signature: string, origin: string, action: string): PairingAttempt | undefined {
  const bytes = Buffer.from(payload, 'base64url');
  let tuple: unknown;
  try { tuple = JSON.parse(bytes.toString('utf8')); } catch { return; }
  if (!Array.isArray(tuple) || tuple[0] !== 'waitron-cloud-pair-go-live-v1') return;
  const invalid = () => { throw new PairingError('invalid_proof'); };
  const [, at, signedAction, requestId, publicKey, environment, issuedAt, venueId, sourceInstallationId, nodeId, tunnelPublicKey, args] = tuple;
  if (tuple.length !== 12 || at !== origin || signedAction !== action || environment !== 'production'
    || !isPairingUuid(requestId) || !isPairingUuid(venueId) || !isPairingUuid(sourceInstallationId) || !isPairingUuid(nodeId)
    || !Number.isSafeInteger(issuedAt) || Math.abs(Date.now()-issuedAt) > 60_000 || !Array.isArray(args)
    || typeof tunnelPublicKey !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(tunnelPublicKey)
    || Buffer.from(tunnelPublicKey, 'base64').toString('base64') !== tunnelPublicKey
    || typeof publicKey !== 'string' || !/^[A-Za-z0-9_-]{59}$/.test(publicKey)
    || !/^[A-Za-z0-9_-]{86}$/.test(signature) || bytes.toString('base64url') !== payload
    || !bytes.equals(Buffer.from(JSON.stringify(tuple)))) return invalid();
  let code = '', venueName = '', organisationId = '', legalBusinessId = '';
  let business: LiveBusiness | undefined;
  if (action === 'start' && args.length === 7) {
    const [, , organisationId, legalBusinessId, country, taxNumber, name] = args;
    if (!isPairingUuid(organisationId) || !isPairingUuid(legalBusinessId)
      || typeof country !== 'string' || !/^[A-Z]{2}$/.test(country)
      || !isTaxNumber(taxNumber)
      || typeof name !== 'string' || !name.trim() || [...name].length > 200 || unsafeText.test(name)) return invalid();
    business = {organisationId,legalBusinessId,country,taxNumber,name};
  }
  if (action === 'start' && (args.length === 2 || business) && typeof args[0] === 'string' && /^\d{8}$/.test(args[0])
    && typeof args[1] === 'string' && [...args[1]].length <= 120) [code, venueName] = args;
  else if (action === 'complete' && args.length === 2 && isPairingUuid(args[0]) && isPairingUuid(args[1])) [organisationId, legalBusinessId] = args;
  else if (action !== 'status' || args.length !== 0) return invalid();
  try {
    const der = Buffer.from(publicKey, 'base64url'), signed = Buffer.from(signature, 'base64url');
    const key = createPublicKey({key: der, format: 'der', type: 'spki'});
    if (key.asymmetricKeyType !== 'ed25519' || der.toString('base64url') !== publicKey || !key.export({type: 'spki', format: 'der'}).equals(der)
      || signed.toString('base64url') !== signature || !verify(null, bytes, key, signed)) return invalid();
  } catch { return invalid(); }
  return {origin, action: action as PairingClaims['action'], requestId, venueId, publicKey, environment, issuedAt,
    code, venueName, organisationId, legalBusinessId, goLive: {business, sourceInstallationId, nodeId, tunnelPublicKey}};
}
