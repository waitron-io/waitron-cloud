import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { Pool } from 'pg';
import { transaction } from './transaction.ts';

export const migrationNames = ['001_registration.sql', '002_identity.sql', '003_signup.sql', '004_password_recovery.sql', '005_email_outbox.sql', '006_email_transport.sql', '007_account_http.sql', '008_pairing.sql', '009_installation_lifecycle.sql', '010_remote_access.sql', '011_managed_backups.sql', '012_backup_jobs.sql', '013_service_monitoring.sql', '014_remote_hostname_changes.sql','015_backup_recovery_requests.sql','016_server_replacement.sql','017_remote_probe_observations.sql','018_managed_continuous_recovery.sql','019_passkeys.sql','020_account_security_controls.sql','021_history_cleanup.sql','022_security_audit.sql','023_remote_cell_moves.sql','024_remote_configuration_jobs.sql','025_usage_metering.sql','026_support_grants.sql','027_pairing_code_protection.sql','028_recovery_code_protection.sql','029_backup_verification_unavailable.sql','030_staff_certificate_exchange.sql','031_relay_grants.sql','032_relay_messages.sql','033_relay_worker.sql','034_relay_admission_bounds.sql','035_authenticator_factor.sql','036_relay_operator_stop.sql','037_monitoring_quiet_escalation.sql','038_fiscal_allocation_registry.sql','039_translation_jobs.sql','040_translation_result_json.sql','041_content_translation_service.sql','042_organisation_service_plans.sql','043_backup_target_verification.sql','044_remote_forward_observations.sql','045_billing_store.sql','046_venue_service_authority.sql','047_data_lifecycle.sql','048_billing_allowances_traffic.sql','049_ses_feedback.sql','050_mail_legacy_suppression_scopes.sql','051_mail_suppression_reconciliation.sql','052_box_error_reports.sql','053_country_flow_authority.sql','054_staff_problem_reports.sql','055_billing_method_setups.sql','056_sign_in_checks.sql','057_recognised_browsers.sql','058_account_recovery_codes.sql','059_account_action_proof.sql','060_account_email_changes.sql','061_connection_action_proof.sql','062_billing_method_action_proof.sql','063_recovery_action_proof.sql','064_cloud_pairing_v2.sql','065_guest_menus.sql','066_guest_menu_languages.sql','067_cloud_actions.sql','068_owner_transfer.sql','069_billing_tax_details.sql','070_stable_remote_names.sql','071_owner_recovery.sql','072_remote_name_records.sql','073_retire_certificate_expiry_incidents.sql','074_remote_certificate_orders.sql','075_record_moved_incidents.sql', '076_pairing_venue_name.sql', '077_venue_display_name.sql', '078_installation_portal_removal.sql', '079_setup_pairing.sql', '080_early_setup_pairing.sql', '081_relay_staff_notices.sql','082_relay_box_notices.sql','083_sent_report_bodies.sql','084_venue_snapshot_recovery.sql','085_address_lookup.sql','086_operator_venues.sql','087_venue_mail_sender.sql','088_venue_mail_domain.sql','089_venue_mail_signing.sql','090_venue_mail_sender_selection.sql','091_venue_mail_ses_delivery.sql','092_venue_mail_signing_failure.sql','093_staff_bug_status.sql','094_delayed_email_recovery.sql','095_country_feature_requests.sql','096_paid_venue_mail.sql','097_cloud_country_release.sql','098_retire_hosted_guest_menus.sql','099_venue_mail_rotation_recovery.sql','100_paid_mail_typed_retry.sql','101_paid_mail_retention.sql','102_paid_mail_pause.sql','103_paid_mail_pause_notices.sql','104_sent_feature_requests.sql','105_billing_trial_reminders.sql','106_feature_request_votes_and_hiding.sql','107_emergency_handover.sql', '108_automatic_report_receipts.sql','109_country_feature_request_comments.sql','110_demo_pairing.sql','111_relay_claim_settlement.sql', '112_preparation_venues.sql','113_preparation_go_live.sql','114_relay_recipient_refusal.sql','115_translation_scale.sql','116_staff_history_coverage.sql','117_refused_venue_views.sql','118_passkey_aaguid.sql','119_operator_search_history.sql','120_private_bug_status.sql', '121_menu_blocks.sql','122_contact_messages.sql','123_pairing_replacement.sql','124_pairing_other_business.sql','125_backup_stopped_notice.sql','126_backup_downloads.sql','127_collection_ready_mail.sql','128_practice_backup_keep.sql','129_email_codes.sql','130_backup_cleanup.sql','131_operator_alert_time.sql','134_backup_deletion.sql','135_connection_sends_email.sql','137_cloud_listening.sql','138_venue_mail_choice_gone.sql','139_shared_backup_places.sql','140_replacement_chart.sql','141_live_recovery.sql','142_venue_names.sql','143_weekly_backups.sql','144_release_removed_address.sql','145_source_go_live.sql','146_monthly_backups.sql','147_pending_monthly_copy.sql','148_booking_mail.sql','149_billing_choices.sql','150_first_bills.sql','151_sign_in_device.sql','152_venue_invoice_letters.sql','153_business_added_at.sql','154_go_live_groups.sql','155_one_business.sql'] as const;
export async function migrate(pool: Pool): Promise<void> {
  let stage = 'transaction-start';
  let migrationOrdinal: number | undefined;
  try {
    await transaction(pool, async (client) => {
      // Serialise migration runners before creating the ledger, including its first creation.
      stage = 'advisory-lock';
      await client.query("SELECT pg_advisory_xact_lock(hashtext(current_schema()), hashtext('cloud_migrations'))");
      stage = 'ledger-create';
      await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY, digest text NOT NULL, applied_at timestamptz NOT NULL DEFAULT clock_timestamp()
    )`);
      stage = 'ledger-compatibility';
      const unknown = await client.query('SELECT name FROM schema_migrations WHERE NOT (name = ANY($1::text[]))', [migrationNames]);
      if (unknown.rowCount) throw new Error('schema_incompatible');
      for (const [index, name] of migrationNames.entries()) {
        migrationOrdinal = index + 1;
        stage = 'migration-load';
        const sql = await readFile(new URL(`../migrations/${name}`, import.meta.url), 'utf8');
        const digest = createHash('sha256').update(sql).digest('hex');
        stage = 'migration-lookup';
        const prior = await client.query('SELECT digest FROM schema_migrations WHERE name = $1', [name]);
        if (prior.rows.length) {
          if (prior.rows[0].digest !== digest) throw new Error(`Applied migration has changed: ${name}`);
          continue;
        }
        stage = 'migration-apply';
        await client.query(sql);
        stage = 'migration-record';
        await client.query('INSERT INTO schema_migrations (name, digest) VALUES ($1, $2)', [name, digest]);
      }
      stage = 'transaction-finish';
      migrationOrdinal = undefined;
    });
  } catch (error) {
    // Diagnostic fields come only from this runner, never from SQL or the caught value.
    try { console.error(JSON.stringify({event:'cloud-migration-setup-failed',stage,...(migrationOrdinal === undefined ? {} : {migrationOrdinal})})); } catch {}
    throw error;
  }
}
