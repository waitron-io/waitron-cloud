export {AccountBusinessStore} from './account-businesses.ts';
export {CloudActionError,type CloudActionProposal,type CloudActionDecision,type CloudActionRequest} from './cloud-action-store.ts';
export {CloudActions,cloudActionCatalogue} from './cloud-actions.ts';
import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { resolveSession, organisationScopeSql } from '@waitron-cloud/identity';
import { transaction } from './transaction.ts';
import {resetInstallationMonitor} from './monitoring.ts';
export {hostedDaysCents,renewalLines,chargeTotals,type PriceList,type VenueChargeView,type RenewalLine,type ChargeTotals} from './billing-charges.ts';
export {trialEnd,trialReminderDates,trialWasUsed,trialAllowanceTier,trialOutcome,mayStartTrial,TRIAL_DAYS,TRIAL_EXTENSION_DAYS,type TrialUsage,type TrialOutcome} from './billing-trials.ts';
export {addDays,renewalDateIn,nextRenewalAfter,renewalOnOrAfter,firstAttemptDate,firstChargedRenewal,failureTimeline,refundTimeline,ATTEMPT_LEAD_DAYS,HOSTED_GRACE_DAYS,DIRECT_DEBIT_RETRY_SPACING_DAYS,type CivilDate,type PaymentMethodKind,type PaidLevel,type FailureTimeline} from './billing-calendar.ts';
export {decideCountryFlow,spainCountryPolicy,type CountryPolicy,type CountryFlow,type FlowRequest,type CountryFlowDecision} from './country-policy.ts';
export { SignupStore, SignupError, defaultSignupMailLimits, type SignupEmail, type SignupMailer, type SignupDetails, type SignupResult } from './signup.ts';
export { PasswordRecoveryStore, PasswordRecoveryError, type PasswordRecoveryMailer } from './password-recovery.ts';
export {AccountSecurityStore,AccountSecurityError,type EmailChangeMailer} from './account-security.ts';
export { EmailOutbox, EmailWorker, emailDeliveryStatus, type EmailKind, type EmailDeliveryStatus } from './email-outbox.ts';
export type { AccountEmail, AccountSignInCheck, ContactMessage, MenuBlockReasons } from './account-input.ts';
export { createSmtpAccountMailer, type SmtpAccountMailConfig } from './smtp-mailer.ts';
export { EmailDeliveryError, type EmailDeliveryContext, type EmailDeliveryReceipt } from './email-delivery.ts';
export { createLocalAccountMailer } from './local-mailer.ts';
export { LocalPasswordCorpus, type PasswordScreeningProvider, type PasswordScreeningResult } from './compromised-passwords.ts';
export {SecurityAuditError,SecurityAuditStore,recordSecurityAuditEvent,securityAuditSourceId,type SecurityAuditActorKind,type SecurityAuditEvent,type SecurityAuditEventType,type SecurityAuditInput,type SecurityAuditPage,type SecurityAuditSubjectKind} from './security-audit.ts';
export {SupportGrantError,SupportGrantStore,type SupportGrant,type SupportGrantApproval,type SupportGrantAuthorization,type SupportGrantConfig} from './support-grants.ts';
export {recordUsageEvent,UsageError,UsageReconciler,UsageStore,usageEventTypes,usageReconciliationSourceNames,usageSourceKinds,type UsageEventInput,type UsageEventReceipt,type UsageEventType,type UsageReconciliationResult,type UsageReconciliationSource,type UsageReconciliationStatus,type UsageSourceKind,type UsageSummary} from './usage-metering.ts';
export {LifecycleStore,LifecycleError,lifecycleDownloadDeadline,type LifecycleRef,type LifecycleState,type LifecycleView,type LifecycleRequest,type LifecycleOperation,type LifecycleEffect,type LifecycleEffectInput} from './data-lifecycle.ts';
export {migrationNames} from './migrate.ts';
export {runWorkerLoop} from './worker-loop.ts';
export {OrganisationPlanStore, planAllows, readOrganisationPlan, requirePlanService, parsePlanMode, requireTestPlanVenue,
  readVenuePlan, advancePlanConfiguration, type OrganisationPlan, type PlanService, type PlanMode, type OrganisationPlanView} from './organisation-plans.ts';

export interface ConnectionBinding {
  operationId: string;
  /** Canonical public-key identifier supplied by the trusted identity adapter. */
  installationKey: string;
  venueId: string;
  environment: string;
  organisationId: string;
  legalBusinessId: string;
}
export interface Registration {
  venueId: string;
  installationId: string;
  organisationId: string;
  legalBusinessId: string;
}
export interface ServiceState {
  service: 'continuous_backup' | 'remote_access' | 'retained_snapshots';
  state: 'unconfigured' | 'provisioning' | 'ready' | 'failed';
}
export type RegistrationErrorCode = 'invalid_input' | 'binding_conflict' | 'request_not_found'
  | 'request_expired' | 'approval_required' | 'approval_conflict' | 'permission_denied'
  | 'business_not_found' | 'business_match_ambiguous' | 'registration_conflict' | 'installation_unavailable';
export class RegistrationError extends Error {
  readonly code: RegistrationErrorCode;
  constructor(code: RegistrationErrorCode) {
    super(code);
    this.name = 'RegistrationError';
    this.code = code;
  }
}
interface RequestRow {
  requested_venue_id: string | null;
  environment: string;
  organisation_id: string;
  legal_business_id: string;
  local_receipt_id: string | null;
  cloud_account_id: string | null;
  result: Registration | null;
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function requireUuid(value: string) {
  if (typeof value !== 'string' || !uuid.test(value)) throw new RegistrationError('invalid_input');
}
function requireText(value: string, max: number) {
  if (typeof value !== 'string' || value.length < 1 || value.length > max || value.trim() !== value || value.includes('\0')) {
    throw new RegistrationError('invalid_input');
  }
}
function validate(binding: ConnectionBinding) {
  for (const id of [binding.operationId, binding.organisationId, binding.legalBusinessId]) requireUuid(id);
  if (binding.venueId !== '') requireUuid(binding.venueId);
  requireText(binding.installationKey, 256);
  requireText(binding.environment, 64);
}
function key(binding: ConnectionBinding) { return [binding.installationKey, binding.operationId]; }
function checkBinding(row: RequestRow, binding: ConnectionBinding) {
  if ((row.requested_venue_id ?? '') !== binding.venueId || row.environment !== binding.environment
    || row.organisation_id !== binding.organisationId || row.legal_business_id !== binding.legalBusinessId) {
    throw new RegistrationError('binding_conflict');
  }
}
async function lockRequest(client: PoolClient, binding: ConnectionBinding): Promise<RequestRow | undefined> {
  const { rows } = await client.query<RequestRow>(
    'SELECT * FROM connection_requests WHERE installation_key = $1 AND operation_id = $2 FOR UPDATE', key(binding));
  const row = rows[0];
  if (row) checkBinding(row, binding);
  return row;
}
async function requireUnexpired(client: PoolClient, binding: ConnectionBinding) {
  // Use wall time after lock waits: transaction-start time could accept an expired approval.
  const { rows } = await client.query(
    'SELECT expires_at > clock_timestamp() AS valid FROM connection_requests WHERE installation_key = $1 AND operation_id = $2', key(binding));
  if (!rows[0]?.valid) throw new RegistrationError('request_expired');
}
async function requirePermission(client: PoolClient, accountId: string, organisationId: string) {
  const { rows } = await client.query(`SELECT a.id, m.is_owner FROM cloud_accounts a
    JOIN organisation_memberships m ON m.account_id = a.id
    WHERE a.id = $1 AND m.organisation_id = $2 AND a.disabled_at IS NULL AND m.can_register_venues AND ${organisationScopeSql('a.id','m.organisation_id')}
    FOR SHARE OF a, m`, [accountId, organisationId]);
  if (!rows[0]) throw new RegistrationError('permission_denied');
  return rows[0].is_owner === true;
}
function isUniqueViolation(error: unknown, constraints: readonly string[]): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === '23505'
    && 'constraint' in error && typeof error.constraint === 'string' && constraints.includes(error.constraint);
}

/**
 * Internal persistence only. Callers must authenticate the installation/account and verify local
 * approval before calling these methods. Keys, account IDs and receipt IDs are not bearer credentials.
 */
export async function insertVenueInstallation(client:PoolClient,venueId:string,publicKey:string,predecessorId?:string){
  const id=randomUUID();
  // The deferred foreign key lets the old row leave the unique current slot before the insert.
  if(predecessorId)await client.query(`UPDATE installations SET superseded_by=$2,
    revoked_at=COALESCE(revoked_at,clock_timestamp()) WHERE id=$1`,[predecessorId,id]);
  const {rows:[installation]}=await client.query('INSERT INTO installations (id, venue_id, public_key) VALUES ($1, $2, $3) RETURNING *',
    [id,venueId,publicKey]);
  await client.query(`INSERT INTO installation_services (installation_id, service, state)
    VALUES ($1, 'remote_access', 'unconfigured'), ($1, 'continuous_backup', 'unconfigured'), ($1, 'retained_snapshots', 'unconfigured'), ($1, 'content_translation', 'ready')`,[id]);
  if(predecessorId)await resetInstallationMonitor(client,venueId);
  return installation;
}

/**
 * Joins `i` (installations) to its last contact, else when it was connected, and whether that is recent.
 * Hold the installation's row for an answer that stays true until commit.
 */
export const installationContactSql=`CROSS JOIN LATERAL (SELECT t.contact_at,t.contact_at>clock_timestamp()-interval '5 minutes' AS recent FROM (
  SELECT COALESCE(i.last_contact_at,GREATEST(
    (SELECT max(e.occurred_at) FROM security_audit_events e JOIN venues ev ON ev.id=e.venue_id AND ev.organisation_id=e.organisation_id
      WHERE e.venue_id=i.venue_id AND e.event_type IN ('pairing.local_approved','replacement.approved')),
    -- A handover records no pairing event; the box it retired carries the time instead.
    (SELECT max(p.revoked_at) FROM installations p WHERE p.superseded_by=i.id)
  )) AS contact_at) t) contact`;

export class RegistrationStore {
  readonly #pool: Pool;
  readonly #client: PoolClient | undefined;
  /** A supplied client must already be inside the caller's transaction. */
  constructor(pool: Pool, client?: PoolClient) { this.#pool = pool; this.#client = client; }
  #transaction<T>(action: (client: PoolClient) => Promise<T>): Promise<T> {
    return this.#client ? action(this.#client) : transaction(this.#pool, action);
  }

  async start(input: ConnectionBinding): Promise<void> {
    const binding = { ...input };
    validate(binding);
    await this.#transaction(async (client) => {
      const prior = await lockRequest(client, binding);
      if (prior) {
        if (!prior.result) await requireUnexpired(client, binding);
        return;
      }
      const business = await client.query('SELECT id FROM legal_businesses WHERE id = $1 AND organisation_id = $2',
        [binding.legalBusinessId, binding.organisationId]);
      if (!business.rowCount) throw new RegistrationError('business_not_found');
      await client.query(`INSERT INTO connection_requests
        (installation_key, operation_id, requested_venue_id, environment, organisation_id, legal_business_id)
        VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (installation_key, operation_id) DO NOTHING`,
      [...key(binding), binding.venueId || null, binding.environment, binding.organisationId, binding.legalBusinessId]);
      await lockRequest(client, binding);
      await requireUnexpired(client, binding);
    });
  }

  async #request<T>(input: ConnectionBinding, action: (client: PoolClient, row: RequestRow, binding: ConnectionBinding) => Promise<T>): Promise<T> {
    const binding = { ...input };
    validate(binding);
    return this.#transaction(async (client) => {
      const row = await lockRequest(client, binding);
      if (!row) throw new RegistrationError('request_not_found');
      return action(client, row, binding);
    });
  }

  async approveLocal(input: ConnectionBinding, receiptId: string): Promise<void> {
    requireUuid(receiptId);
    try {
      await this.#request(input, async (client, row, binding) => {
        await requireUnexpired(client, binding);
        if (row.local_receipt_id && row.local_receipt_id !== receiptId) throw new RegistrationError('approval_conflict');
        await client.query('UPDATE connection_requests SET local_receipt_id = $3 WHERE installation_key = $1 AND operation_id = $2',
          [...key(binding), receiptId]);
      });
    } catch (error) {
      if (isUniqueViolation(error, ['connection_requests_local_receipt_id_key'])) throw new RegistrationError('approval_conflict');
      throw error;
    }
  }

  async approveCloudWithSession(input: ConnectionBinding, sessionToken: string, csrfToken: string): Promise<void> {
    await this.#request(input, async (client, row, binding) => {
      const session = await resolveSession(client, sessionToken, { csrfToken, touch: false });
      await this.#approveCloud(client, row, binding, session.accountId);
      // Permission contention can outlast the session; an expired session rolls back the approval.
      await resolveSession(client, sessionToken, { csrfToken });
    });
  }

  /** Trusted adapter entry point. Browser callers must use approveCloudWithSession. */
  async approveCloud(input: ConnectionBinding, accountId: string): Promise<void> {
    requireUuid(accountId);
    await this.#request(input, (client, row, binding) => this.#approveCloud(client, row, binding, accountId));
  }

  async #approveCloud(client: PoolClient, row: RequestRow, binding: ConnectionBinding, accountId: string): Promise<void> {
    await requirePermission(client, accountId, binding.organisationId);
    await requireUnexpired(client, binding);
    if (row.cloud_account_id && row.cloud_account_id !== accountId) throw new RegistrationError('approval_conflict');
    await client.query('UPDATE connection_requests SET cloud_account_id = $3 WHERE installation_key = $1 AND operation_id = $2',
      [...key(binding), accountId]);
  }

  /** `replaces` is the one installation an owner approved replacing while it is still registered. */
  async complete(input: ConnectionBinding, replaces?: string): Promise<Registration> {
    try {
      return await this.#request(input, async (client, row, binding) => {
        if (!row.local_receipt_id || !row.cloud_account_id) throw new RegistrationError('approval_required');
        if (row.result) {
          const authority = await client.query('SELECT 1 FROM billing_service_authority WHERE venue_id=$1', [row.result.venueId]);
          if (authority.rowCount) {
            await client.query('SELECT id FROM organisations WHERE id=$1 FOR SHARE', [binding.organisationId]);
          }
          const venue = await client.query(`SELECT id FROM venues WHERE id=$1 AND organisation_id=$2
            AND legal_business_id=$3 AND environment=$4 FOR NO KEY UPDATE`,
          [row.result.venueId, binding.organisationId, binding.legalBusinessId, binding.environment]);
          if (!venue.rowCount) throw new RegistrationError('registration_conflict');
          const active = await client.query('SELECT id FROM installations WHERE id = $1 AND revoked_at IS NULL FOR SHARE',
            [row.result.installationId]);
          if (!active.rowCount) throw new RegistrationError('installation_unavailable');
          return row.result;
        }
        // Hold permission rows until commit so revocation cannot commit between checking and linking.
        const isOwner = await requirePermission(client, row.cloud_account_id, binding.organisationId);
        await requireUnexpired(client, binding);
        // Only enrolled venues share the parent lock with service transitions.
        const enrolled = binding.venueId
          ? await client.query('SELECT 1 FROM billing_service_authority WHERE venue_id=$1', [binding.venueId]) : {rowCount: 0};
        if (enrolled.rowCount) await client.query('SELECT id FROM organisations WHERE id=$1 FOR SHARE', [binding.organisationId]);
        let venue;
        if (binding.venueId) {
          venue = (await client.query(`SELECT * FROM venues WHERE id=$1 AND organisation_id=$2
            AND legal_business_id=$3 AND environment=$4 FOR NO KEY UPDATE`,
          [binding.venueId, binding.organisationId, binding.legalBusinessId, binding.environment])).rows[0];
          if (!venue) throw new RegistrationError('permission_denied');
        } else {
          // The installation key is unique: a second empty request rolls this venue back on conflict.
          venue = (await client.query(`INSERT INTO venues (id, organisation_id, legal_business_id, environment)
            VALUES ($1, $2, $3, $4) RETURNING *`,
          [randomUUID(), binding.organisationId, binding.legalBusinessId, binding.environment])).rows[0];
        }
        const { rows: installations } = await client.query('SELECT * FROM installations WHERE venue_id = $1 AND superseded_by IS NULL FOR UPDATE', [venue.id]);
        let installation = installations[0];
        let predecessorId: string | undefined;
        if (installation) {
          if (installation.public_key === binding.installationKey) {
            if (installation.revoked_at) throw new RegistrationError('installation_unavailable');
          } else {
            if (replaces ? replaces !== installation.id : !installation.revoked_at) throw new RegistrationError('registration_conflict');
            if (!isOwner) throw new RegistrationError('permission_denied');
            if (!installation.revoked_at && (await client.query(
              `SELECT contact.recent FROM installations i ${installationContactSql} WHERE i.id=$1`, [installation.id])).rows[0].recent) throw new RegistrationError('registration_conflict');
            predecessorId = installation.id;
            installation = undefined;
          }
        }
        if (!installation) installation=await insertVenueInstallation(client,venue.id,binding.installationKey,predecessorId);
        // A competing venue/installation insert may wait past expiry; roll back all writes then.
        await requireUnexpired(client, binding);
        const result: Registration = {
          venueId: venue.id, installationId: installation.id,
          organisationId: binding.organisationId, legalBusinessId: binding.legalBusinessId,
        };
        await client.query(`UPDATE connection_requests SET result = $3, completed_at = clock_timestamp(), completed_installation_id = $4
          WHERE installation_key = $1 AND operation_id = $2`, [...key(binding), result, result.installationId]);
        return result;
      });
    } catch (error) {
      if (isUniqueViolation(error, ['installations_public_key_key', 'installations_current_venue_key'])) {
        throw new RegistrationError('registration_conflict');
      }
      throw error;
    }
  }

  async configuration(installationKey: string): Promise<Registration & { services: ServiceState[] }> {
    requireText(installationKey, 256);
    const { rows } = await (this.#client ?? this.#pool).query(`SELECT i.id AS "installationId", v.id AS "venueId",
      v.organisation_id AS "organisationId", v.legal_business_id AS "legalBusinessId",
      jsonb_agg(jsonb_build_object('service', s.service, 'state', s.state) ORDER BY s.service) AS services
      FROM installations i JOIN venues v ON v.id = i.venue_id
      JOIN installation_services s ON s.installation_id = i.id AND s.service <> 'content_translation'
      WHERE i.public_key = $1 AND i.revoked_at IS NULL
      GROUP BY i.id, v.id`, [installationKey]);
    if (!rows[0]) throw new RegistrationError('installation_unavailable');
    return rows[0];
  }
}

export { transaction } from './transaction.ts';
export {assertBillingTransaction} from './billing-transaction-guard.ts';
export { normaliseEmail, validCalendarDay, validContactMessage, validLocale } from './account-input.ts';
export { PasskeyError, PasskeyStore } from './passkeys.ts';
export type { PasskeyAuthenticationOptions, PasskeyCeremonyAdapter, PasskeyRegistrationOptions, PasskeySummary } from './passkeys.ts';
export type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/server';

export type { AccountLocale, AccountNotification } from './account-input.ts';
export {PairingStore,type PairingView} from './pairing.ts';
export {PairingError,readGoLivePairing,verifyPairingProof,verifyPairingV4Proof,verifyPairingV5Proof,verifyPairingDemoProof,pairingPayload,type PairingClaims,type PairingV4Claims} from './pairing-proof.ts';

export {InstallationStore,installationView,EmergencyInstallationRevoked,ReplacedInstallationWentLive,type EmergencyHandoverState,type InstallationView,type DesiredService} from './installations.ts';
export {verifyEmergencyHandover,EMERGENCY_HANDOVER_REQUEST_MAX_BYTES,validateSpanishNif} from '@waitron-io/contract';
export {InstallationError,createLeaseIssuer,createLeaseTrust,readMachineClaims,encodeMachine,verifyMachine,verifyLease,
  verifyPlannedHandoverConfirmation,type PlannedHandoverConfirmation,type MachineAction,type SignedEnvelope,type LeaseIssuer} from './installation-proof.ts';

export {MonitorWorker,suppressAlertEpisode,resetInstallationMonitor,monitorStatus} from './monitoring.ts';
export type {ServiceAlert,ServiceAlertMailer,IncidentKind} from './service-alert.ts';
export {HistoryCleanup, historyCleanupCategories, parseHistoryCleanupPolicy} from './history-cleanup.ts';
export type {HistoryCleanupCategory, HistoryCleanupCategoryReport, HistoryCleanupPolicy, HistoryCleanupReport} from './history-cleanup.ts';

export {pairingCodeKeysFromEnv,upgradePairingCodes,type PairingCodeKeys} from './pairing-codes.ts';

export {RelayMessages,type RelayAdmissionConfig,type RelayAction} from './relay-messages.ts';
export {RelayMessageError,RelayKeys,relayDetachedField} from './relay-payload.ts';
export {privateManagementOrigin} from './test-relay-origin.ts';
export {RelayError,RelayGrantStore,setupEmailConsentBody,type RelayAfterSetupConsent} from './relay-grants.ts';
export {RelayControl, type RelayControlStatus} from './relay-control.ts';

export {RelayWorker,type RelayWorkerConfig} from './relay-worker.ts';

export {RelayBounds,RelayBoundsError,type RelayBoundsConfig} from './relay-bounds.ts';

export {PasswordLoginStore, FactorError, type FactorProof, type PasswordLoginPolicy, type PasswordLoginResult} from './password-login.ts';
export {AuthenticatorFactorStore, FactorManagementError, type FactorAuthority, type FactorManagementPolicy} from './authenticator-factor.ts';

export * from './billing-types.ts';
export {BillingPriceStore,readBillingPrice,validateBillingPrice} from './billing-config.ts';

export {BillingStore} from './billing-store.ts';

export {projectBillingDisplay,billingDisplayDay,type BillingDisplayV1,type BillingDisplayFacts} from './billing-display.ts';
export {BillingDisplayMachine,BillingDisplayError} from './billing-display-machine.ts';

export {readVenuePermissions,requireVenueService,type VenuePermission} from './venue-service-permissions.ts';
export type {PermissionCommand} from './billing-types.ts';

export {AllowanceConfigStore,reserveAllowance,spendAllowance,recordAllowanceAttempt,releaseUnstartedAllowance} from './billing-allowances.ts';
export type {AllowanceReservation} from './billing-allowances.ts';
export {AllowanceError,validateAllowanceOptions,allowanceOptionsFromEnv} from './billing-allowance-rules.ts';
export type {AllowanceOptions} from './billing-allowance-rules.ts';
export {admitAddressLookup,pruneAddressLookupCalls,AddressLookupAdmissionError,type AddressLookupPolicy,type AddressLookupCap} from './address-lookup-admission.ts';

export {BoxErrorReports,BoxErrorReportError,isFeatureRequestDescription,parseBoxReportVersion} from './box-error-reports.ts';
export {authorizeFlow,FlowAuthorityError} from './flow-authority.ts';
export type {BoundFlow,FlowPermit} from './flow-authority.ts';

export {readBillingVenue,readVenueHistory} from './billing-venues.ts';
export {effectiveVenueLevel,levelAllows} from './venue-service-rules.ts';

export {SignInCheckError, type SignInCheckMailer} from './sign-in-check.ts';

export {AccountActionProofStore,AccountActionProofError,requireAccountActionProof} from './account-action-proof.ts';
export {requireConnectionProof,requirePendingConnectionProof} from './connection-proof.ts';

export {OwnerTransferStore,OwnerTransferError,type OwnerTransferView} from './owner-transfer.ts';

export {organisationScopeSql,requireOrganisationScope} from '@waitron-cloud/identity';

export {OwnerRecoveryStore,OwnerRecoveryError,type OwnerRecoveryBinding} from './owner-recovery.ts';
export {SetupPairingStore,type SetupPairingAccess,type SetupPairingContext,type SetupPairingSignIn} from './setup-pairing.ts';
export {testInboxFrom,venueMailSigningJoin} from './venue-mail-sender.ts';
export {lockPaidMailPause,resumePaidMail,type PaidMailPause} from './paid-mail-pause.ts';
export {staffProblemReports} from './staff-problem-reports.ts';
