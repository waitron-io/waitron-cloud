import type {SecurityAuditEvent, SecurityAuditPage} from '@waitron-cloud/registration';
import {validReportVersion} from './sent-reports-types.ts';

export type StaffHistoryEvent = Omit<SecurityAuditEvent, 'type' | 'actorKind' | 'subjectKind'> & {
 type: string;
 actorKind: string;
 subjectKind: string;
};
export type StaffHistoryPage = Omit<SecurityAuditPage, 'events'> & {events: StaffHistoryEvent[]};
export const staffHistoryLimit = 50;

const uuid = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(value);
const code = (value: unknown) => typeof value === 'string' && /^[a-z][a-z0-9_.]{0,79}$/.test(value);
const timestamp = (value: unknown) => typeof value === 'string' && Number.isFinite(Date.parse(value))
 && new Date(value).toISOString() === value;

function validEvent(value: unknown, organisationId: unknown): value is StaffHistoryEvent {
 if (!value || typeof value !== 'object') return false;
 const {bugStatusChange, ...event} = value as Record<string, unknown>;
 if (Object.keys(event).sort().join(',') !== 'actorId,actorKind,id,isYou,occurredAt,organisationId,subjectId,subjectKind,type,venueId,venueName') return false;
 if (Object.hasOwn(value, 'bugStatusChange')) {
  if (event.type !== 'installation.bug_status_changed' || !bugStatusChange || typeof bugStatusChange !== 'object'
   || Object.keys(bugStatusChange).sort().join(',') !== 'fixedVersion,reportVersion,status') return false;
  const {reportVersion, status, fixedVersion} = bugStatusChange as Record<string, unknown>;
  if (!validReportVersion(reportVersion) || !(status === 'fixed' ? validReportVersion(fixedVersion)
   : (status === 'open' || status === 'in_progress') && fixedVersion === null)) return false;
 }
 return event.organisationId === organisationId && uuid(event.organisationId) && uuid(event.id)
  && timestamp(event.occurredAt) && (event.venueId === null || uuid(event.venueId))
  && (event.venueName === null || (event.venueId !== null && typeof event.venueName === 'string' && [...event.venueName].length <= 120))
  && typeof event.isYou === 'boolean' && (!event.isYou || event.actorKind === 'account')
  && code(event.type) && code(event.actorKind) && uuid(event.actorId) && code(event.subjectKind) && uuid(event.subjectId);
}

export function validStaffHistoryPage(value: unknown, organisationId: unknown): value is StaffHistoryPage {
 if (!value || typeof value !== 'object' || Object.keys(value).sort().join(',') !== 'events,nextCursor,version') return false;
 const {version, events, nextCursor} = value as Record<string, unknown>;
 return version === 1 && Array.isArray(events) && events.length <= staffHistoryLimit
  && events.every(event => validEvent(event, organisationId))
  && (nextCursor === null || typeof nextCursor === 'string' && /^[A-Za-z0-9_-]{1,256}$/.test(nextCursor));
}
