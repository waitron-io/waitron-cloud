import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { migrationNames } from '../src/migrate.ts';

test('guest menu language migration appends after 065 without replacing earlier migrations',()=>{
  assert.equal(migrationNames.at(58),'059_account_action_proof.sql');assert.equal(migrationNames.at(59),'060_account_email_changes.sql');assert.equal(migrationNames.at(60),'061_connection_action_proof.sql');assert.equal(migrationNames.at(61),'062_billing_method_action_proof.sql');assert.equal(migrationNames.at(62),'063_recovery_action_proof.sql');assert.equal(migrationNames.at(63),'064_cloud_pairing_v2.sql');assert.equal(migrationNames.at(64),'065_guest_menus.sql');assert.equal(migrationNames.at(65),'066_guest_menu_languages.sql');assert.equal(migrationNames.at(66),'067_cloud_actions.sql');assert.equal(migrationNames.at(67),'068_owner_transfer.sql');assert.equal(migrationNames.at(68),'069_billing_tax_details.sql');assert.equal(migrationNames.at(69),'070_stable_remote_names.sql');assert.equal(migrationNames.at(70),'071_owner_recovery.sql');assert.equal(migrationNames.at(71),'072_remote_name_records.sql');assert.equal(migrationNames.at(72),'073_retire_certificate_expiry_incidents.sql');assert.equal(migrationNames.at(73),'074_remote_certificate_orders.sql');assert.equal(migrationNames.at(74),'075_record_moved_incidents.sql');assert.equal(migrationNames.at(75),'076_pairing_venue_name.sql');assert.equal(migrationNames.at(76),'077_venue_display_name.sql');assert.equal(migrationNames.at(77),'078_installation_portal_removal.sql');assert.equal(migrationNames.at(78),'079_setup_pairing.sql');assert.equal(migrationNames.at(79),'080_early_setup_pairing.sql');assert.equal(migrationNames.at(80),'081_relay_staff_notices.sql');assert.equal(migrationNames.at(81),'082_relay_box_notices.sql');assert.equal(migrationNames.at(82),'083_sent_report_bodies.sql');assert.equal(migrationNames.at(83),'084_venue_snapshot_recovery.sql');assert.equal(migrationNames.at(84),'085_address_lookup.sql');assert.equal(migrationNames.at(85),'086_operator_venues.sql');assert.equal(migrationNames.at(86),'087_venue_mail_sender.sql');assert.equal(migrationNames.at(87),'088_venue_mail_domain.sql');assert.equal(migrationNames.at(88),'089_venue_mail_signing.sql');assert.equal(migrationNames.at(89),'090_venue_mail_sender_selection.sql');assert.equal(migrationNames.at(90),'091_venue_mail_ses_delivery.sql');assert.equal(migrationNames.at(91),'092_venue_mail_signing_failure.sql');assert.equal(migrationNames.at(92),'093_staff_bug_status.sql');assert.equal(migrationNames.at(93),'094_delayed_email_recovery.sql');assert.equal(migrationNames.at(94),'095_country_feature_requests.sql');assert.equal(migrationNames.at(95),'096_paid_venue_mail.sql');assert.equal(migrationNames.at(96),'097_cloud_country_release.sql');assert.equal(migrationNames.at(97),'098_retire_hosted_guest_menus.sql');
  assert.equal(migrationNames.at(98),'099_venue_mail_rotation_recovery.sql');
  assert.equal(migrationNames.at(99),'100_paid_mail_typed_retry.sql');
  assert.equal(migrationNames.at(100),'101_paid_mail_retention.sql');
  assert.equal(migrationNames.at(101),'102_paid_mail_pause.sql');
  assert.equal(migrationNames.at(102),'103_paid_mail_pause_notices.sql');
  assert.equal(migrationNames.at(103),'104_sent_feature_requests.sql');
  assert.equal(migrationNames.at(104),'105_billing_trial_reminders.sql');
  assert.equal(migrationNames.at(105),'106_feature_request_votes_and_hiding.sql');
  assert.equal(migrationNames.at(106),'107_emergency_handover.sql');
  assert.equal(migrationNames.at(107),'108_automatic_report_receipts.sql');
  assert.equal(migrationNames.at(108),'109_country_feature_request_comments.sql');
  assert.equal(migrationNames.at(109),'110_demo_pairing.sql');
  assert.equal(migrationNames.at(110),'111_relay_claim_settlement.sql');
  assert.equal(migrationNames.at(111),'112_preparation_venues.sql');
  assert.equal(migrationNames.at(112),'113_preparation_go_live.sql');
  assert.equal(migrationNames.at(113),'114_relay_recipient_refusal.sql');
  assert.equal(migrationNames.at(114),'115_translation_scale.sql');
  assert.equal(migrationNames.at(115),'116_staff_history_coverage.sql');
  assert.equal(migrationNames.at(116),'117_refused_venue_views.sql');
  assert.deepEqual(migrationNames.slice(-32),['121_menu_blocks.sql','122_contact_messages.sql','123_pairing_replacement.sql','124_pairing_other_business.sql','125_backup_stopped_notice.sql','126_backup_downloads.sql','127_collection_ready_mail.sql','128_practice_backup_keep.sql','129_email_codes.sql','130_backup_cleanup.sql','131_operator_alert_time.sql','134_backup_deletion.sql','135_connection_sends_email.sql','137_cloud_listening.sql','138_venue_mail_choice_gone.sql','139_shared_backup_places.sql','140_replacement_chart.sql','141_live_recovery.sql','142_venue_names.sql','143_weekly_backups.sql','144_release_removed_address.sql','145_source_go_live.sql','146_monthly_backups.sql','147_pending_monthly_copy.sql','148_booking_mail.sql','149_billing_choices.sql','150_first_bills.sql','151_sign_in_device.sql','152_venue_invoice_letters.sql','153_business_added_at.sql','154_go_live_groups.sql','155_one_business.sql']);
});

test('retained fiscal registry migration keeps its ledger position and original digest', async () => {
  assert.equal(migrationNames[37], '038_fiscal_allocation_registry.sql');
  const sql = await readFile(new URL('../migrations/038_fiscal_allocation_registry.sql', import.meta.url));
  assert.equal(createHash('sha256').update(sql).digest('hex'),
    '8828e2ca25fbff5bcfd61136b2b2d7501a654e3580225fd2ffac7e191f259fee');
});
