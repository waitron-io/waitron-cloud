import type {Pool, PoolClient} from 'pg';
import {RelayError} from './relay-connection.ts';
import {lockPaidMailPause, readPaidMailPause, resumePaidMail} from './paid-mail-pause.ts';
import {messageError} from './relay-payload.ts';
import {transaction} from './transaction.ts';

export interface RelayControlStatus {stopped: boolean}
export interface RelayVenueStatus {venueId: string; stopped: boolean}
export interface RelayPauseStatus {venueId: string; paused: boolean}
export interface RelayStops extends RelayControlStatus {venues: {venueId: string; stoppedAt: string}[]}

export class RelayControl {
  readonly #pool: Pool;
  constructor(pool: Pool) {this.#pool = pool;}

  async lock(client: PoolClient): Promise<RelayControlStatus> {
    try {await client.query('SAVEPOINT relay_control_transaction');}
    catch (error) {
      if ((error as {code?: string}).code === '25P01') throw new RelayError('transaction_required');
      throw error;
    }
    await client.query('RELEASE SAVEPOINT relay_control_transaction');
    // Hold SHARE through the caller's commit so acknowledged stop cannot overtake its work.
    const row = (await client.query<RelayControlStatus>('SELECT stopped FROM relay_control WHERE singleton FOR SHARE')).rows[0];
    if (!row) messageError('relay_unavailable');
    return {stopped: row.stopped};
  }

  async status(): Promise<RelayControlStatus> {
    const row = (await this.#pool.query<RelayControlStatus>('SELECT stopped FROM relay_control WHERE singleton')).rows[0];
    if (!row) messageError('relay_unavailable');
    return {stopped: row.stopped};
  }

  async #set(stopped: boolean): Promise<RelayControlStatus> {
    return transaction(this.#pool, async client => {
      const row = (await client.query<RelayControlStatus>('SELECT stopped FROM relay_control WHERE singleton FOR UPDATE')).rows[0];
      if (!row) messageError('relay_unavailable');
      await client.query('UPDATE relay_control SET stopped=$1 WHERE singleton', [stopped]);
      return {stopped};
    });
  }

  stop(): Promise<RelayControlStatus> {return this.#set(true);}
  resume(): Promise<RelayControlStatus> {return this.#set(false);}

  // The update waits for every reservation in progress, which holds the restaurant's row until it commits.
  async #setVenue(venueId: string, stopped: boolean): Promise<RelayVenueStatus> {
    const {rowCount} = await this.#pool.query(`UPDATE venues
      SET relay_stopped_at=CASE WHEN $2 THEN coalesce(relay_stopped_at,clock_timestamp()) END WHERE id=$1`, [venueId, stopped]);
    if (!rowCount) messageError('relay_unavailable');
    return {venueId, stopped};
  }

  stopVenue(venueId: string): Promise<RelayVenueStatus> {return this.#setVenue(venueId, true);}
  resumeVenue(venueId: string): Promise<RelayVenueStatus> {return this.#setVenue(venueId, false);}

  /** Ends the restaurant's pause after returned mail, including one its box may not end. */
  resumePaused(venueId: string, operatorAccountId: string): Promise<RelayPauseStatus> {
    return transaction(this.#pool, async client => {
      await lockPaidMailPause(client, venueId);
      const pause = await readPaidMailPause(client, venueId);
      const {rows: [venue]} = await client.query<{organisation_id: string}>(`SELECT v.organisation_id FROM venues v
        JOIN cloud_accounts a ON a.id=$2 AND a.disabled_at IS NULL WHERE v.id=$1`, [venueId, operatorAccountId]);
      if (!pause || !venue || !await resumePaidMail(client, venueId, pause.pauseId,
        {organisationId: venue.organisation_id, kind: 'platform_account', id: operatorAccountId})) messageError('relay_unavailable');
      return {venueId, paused: false};
    });
  }

  async list(): Promise<RelayStops> {
    const {stopped} = await this.status();
    const {rows} = await this.#pool.query<{id: string; relay_stopped_at: Date}>(
      'SELECT id,relay_stopped_at FROM venues WHERE relay_stopped_at IS NOT NULL ORDER BY relay_stopped_at,id');
    return {stopped, venues: rows.map(row => ({venueId: row.id, stoppedAt: row.relay_stopped_at.toISOString()}))};
  }
}
