import type { Check } from './audit.js';
import type { Comparison } from './compare.js';
import { parseUrl } from './http.js';

type Status = Check['status'];
export type Change = {
  id: string;
  before: Status | null;
  after: Status | null;
  kind: 'regression' | 'improvement' | 'added' | 'removed' | 'changed';
};
export type AuditReport = {
  url: string;
  summary: Record<Status, number>;
  score: number | null;
  checks: Check[];
  comparison?: Comparison;
  changes?: Change[];
};

export function summarize(checks: Check[]) {
  const summary = { pass: 0, warn: 0, fail: 0, skip: 0 };
  for (const check of checks) summary[check.status]++;
  const completed = checks.length - summary.skip;
  const score = completed ? Math.round(100 * (summary.pass + summary.warn / 2) / completed) : null;
  return { summary, score };
}

type Snapshot = Map<string, Status>;
export type Baseline = Map<string, Snapshot>;

// Only compare the stable fields. Older JSON reports have no score or comparison data.
export function parseBaseline(text: string): Baseline {
  let input;
  try {
    input = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('Invalid baseline JSON. Save an audit with --json first.');
  }
  if (input?.reports !== undefined && (!Array.isArray(input.reports) || input.url !== undefined || input.checks !== undefined)) {
    throw new Error('A batch baseline must contain a reports array without single-page fields.');
  }
  const reports = input?.reports ?? [input];
  if (!reports.length) throw new Error('The baseline contains no reports.');
  const baseline: Baseline = new Map();
  for (const report of reports) {
    if (typeof report?.url !== 'string' || !Array.isArray(report.checks) || !report.checks.length) {
      throw new Error('Each baseline report needs a URL and a nonempty checks array.');
    }
    const url = parseUrl(report.url).href;
    if (baseline.has(url)) throw new Error('Duplicate page URL in baseline.');
    const statuses: Snapshot = new Map();
    for (const check of report.checks) {
      if (typeof check?.id !== 'string' || !check.id.trim() || statuses.has(check.id) ||
        !['pass', 'warn', 'fail', 'skip'].includes(check.status)) {
        throw new Error('Invalid or duplicate check in baseline.');
      }
      statuses.set(check.id, check.status);
    }
    baseline.set(url, statuses);
  }
  return baseline;
}

function classify(before: Status | null, after: Status | null): Change['kind'] {
  if (!before) return 'added';
  if (!after) return 'removed';
  if (after === 'skip' || (before === 'skip' && after === 'pass')) return 'changed';
  if (after === 'fail' || (after === 'warn' && before !== 'fail')) return 'regression';
  return 'improvement';
}

export function compareChecks(baseline: Baseline, report: AuditReport): Change[] {
  const previous = baseline.get(report.url);
  if (!previous) throw new Error('No baseline for ' + report.url + '. Use the same final URLs for both audits.');
  const current = new Map(report.checks.map(({ id, status }) => [id, status]));
  const changes: Change[] = [];
  for (const id of new Set([...previous.keys(), ...current.keys()])) {
    const before = previous.get(id) ?? null;
    const after = current.get(id) ?? null;
    if (before !== after) changes.push({ id, before, after, kind: classify(before, after) });
  }
  return changes;
}
