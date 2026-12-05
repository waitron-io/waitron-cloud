import type {SecurityAuditEvent, SecurityAuditPage} from '@waitron-cloud/registration';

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
 if (!value || typeof value !== 'object' || Object.keys(value).sort().join(',') !==
  'actorId,actorKind,id,occurredAt,organisationId,subjectId,subjectKind,type,venueId') return false;
 const event = value as Record<string, unknown>;
 return event.organisationId === organisationId && uuid(event.organisationId) && uuid(event.id)
  && timestamp(event.occurredAt) && (event.venueId === null || uuid(event.venueId))
  && code(event.type) && code(event.actorKind) && uuid(event.actorId) && code(event.subjectKind) && uuid(event.subjectId);
}

export function validStaffHistoryPage(value: unknown, organisationId: unknown): value is StaffHistoryPage {
 if (!value || typeof value !== 'object' || Object.keys(value).sort().join(',') !== 'events,nextCursor,version') return false;
 const {version, events, nextCursor} = value as Record<string, unknown>;
 return version === 1 && Array.isArray(events) && events.length <= staffHistoryLimit
  && events.every(event => validEvent(event, organisationId))
  && (nextCursor === null || typeof nextCursor === 'string' && /^[A-Za-z0-9_-]{1,256}$/.test(nextCursor));
}
