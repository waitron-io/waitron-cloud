interface SentReportKey {
 installationId: string;
 reportId: string;
}

export type OperatorReportSummary = SentReportKey & {reportedAt: string; version: string};

export type SentReportSummary = SentReportKey & {
 reportedAt: string;
} & ({kind: 'feature-request'} | {kind: 'automatic'; version: string} | {
 kind?: never;
 version: string;
 bugStatus: 'open'|'in_progress'|'fixed'|null;
 fixedVersion: string|null;
});

export interface SentReportsPage {
 venueId: string;
 reports: SentReportSummary[];
 nextCursor: string|null;
}

export type SentReportDetail = SentReportKey & {
 venueId: string;
 reportBody: string;
} & ({kind: 'feature-request'|'automatic'} | {kind?: never; descriptionBody: string|null});

const uuid = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(value);
const timestamp = (value: unknown) => typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const version = (value: unknown) => typeof value === 'string' && /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(value);
export const validReportVersion = (value: unknown) => typeof value === 'string' && version(value)
 && value.split('.').every(part => Number(part) <= 2147483647);
const encoder = new TextEncoder();
const body = (value: unknown) => typeof value === 'string' && value.length > 0 && encoder.encode(value).byteLength <= 16_384;

function fields(value: unknown, keys: string[]): value is Record<string, unknown> {
 return !!value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

export function validOperatorReports(value: unknown): value is {reports: OperatorReportSummary[]} {
 return fields(value, ['reports']) && Array.isArray(value.reports) && value.reports.length <= 10
  && value.reports.every(report => fields(report, ['installationId', 'reportId', 'reportedAt', 'version'])
   && uuid(report.installationId) && uuid(report.reportId) && timestamp(report.reportedAt) && version(report.version));
}

export function sentFeatureText(value: string) {
 let parsed: unknown;
 try { parsed = JSON.parse(value); } catch { return null; }
 if (!fields(parsed, ['title', 'description']) || typeof parsed.title !== 'string' || typeof parsed.description !== 'string') return null;
 return {title: parsed.title, description: parsed.description};
}

function validSummary(value: unknown): value is SentReportSummary {
 if (fields(value, ['installationId', 'reportId', 'reportedAt', 'kind'])) {
  return value.kind === 'feature-request' && uuid(value.installationId) && uuid(value.reportId) && timestamp(value.reportedAt);
 }
 if (fields(value, ['installationId', 'reportId', 'reportedAt', 'kind', 'version'])) {
  return value.kind === 'automatic' && uuid(value.installationId) && uuid(value.reportId)
   && timestamp(value.reportedAt) && version(value.version);
 }
 return fields(value, ['installationId', 'reportId', 'reportedAt', 'version', 'bugStatus', 'fixedVersion'])
  && uuid(value.installationId) && uuid(value.reportId) && timestamp(value.reportedAt)
  && version(value.version)
  && (value.bugStatus === 'fixed' ? validReportVersion(value.fixedVersion)
   : (value.bugStatus === null || value.bugStatus === 'open' || value.bugStatus === 'in_progress') && value.fixedVersion === null);
}

export function validSentReportsPage(value: unknown): value is SentReportsPage {
 return fields(value, ['venueId', 'reports', 'nextCursor']) && uuid(value.venueId)
  && (value.nextCursor === null || typeof value.nextCursor === 'string' && /^[A-Za-z0-9_-]{1,256}$/.test(value.nextCursor))
  && Array.isArray(value.reports) && value.reports.length <= 50 && value.reports.every(validSummary)
  && new Set(value.reports.map(r => `${r.installationId}/${r.reportId}`)).size === value.reports.length;
}

export function validSentReportDetail(value: unknown): value is SentReportDetail {
 if (fields(value, ['venueId', 'installationId', 'reportId', 'reportBody', 'kind'])) {
  return uuid(value.venueId) && uuid(value.installationId) && uuid(value.reportId)
   && typeof value.reportBody === 'string' && body(value.reportBody)
   && (value.kind === 'automatic' || value.kind === 'feature-request' && sentFeatureText(value.reportBody) !== null);
 }
 return fields(value, ['venueId', 'installationId', 'reportId', 'reportBody', 'descriptionBody'])
  && uuid(value.venueId) && uuid(value.installationId) && uuid(value.reportId)
  && body(value.reportBody) && (value.descriptionBody === null || body(value.descriptionBody));
}
