import { audit, type Check } from './audit.js';
import { compareContent } from './compare.js';
import { createAuditLoader } from './http.js';
import { compareChecks, summarize, type AuditReport, type Baseline } from './report.js';
import { inspectRobots } from './robots.js';

type Options = { compare: boolean; crawlers: string[]; baseline?: Baseline };

function networkFailure(message: string): Check {
  return { id: 'network', status: 'fail', message,
    hint: 'Check connectivity and response sizes, then rerun the audit.' };
}

async function inspectPage(url: URL, load: ReturnType<typeof createAuditLoader>, options: Options): Promise<AuditReport> {
  let loaded;
  try {
    loaded = await load(url);
  } catch (error) {
    const checks = [networkFailure(error instanceof Error ? error.message : 'Page request failed.')];
    return { url: url.href, checks, ...summarize(checks) };
  }
  const { pages, errors } = loaded;
  const checks = audit(pages);
  const content = options.compare ? compareContent(pages.html, pages.markdown) : undefined;
  if (content) checks.push(...content.checks);
  if (pages.robots) checks.push(...inspectRobots(pages.robots, pages.html.url, options.crawlers));
  if (errors.length) checks.push(networkFailure(errors.join(', ')));
  return { url: pages.html.url.href, checks, ...summarize(checks), comparison: content?.comparison };
}

export async function runAudit(urls: URL[], options: Options) {
  const load = createAuditLoader(options.crawlers.length > 0);
  const targets = [...new Map(urls.map(url => [url.href, url])).values()];
  // Keep each origin together for resource reuse, then restore the caller's order.
  const groups = new Map<string, number[]>();
  for (const [index, url] of targets.entries()) {
    if (!groups.has(url.origin)) groups.set(url.origin, []);
    groups.get(url.origin)!.push(index);
  }
  const pages: AuditReport[] = [];
  for (const indices of groups.values()) {
    for (const index of indices) pages[index] = await inspectPage(targets[index], load, options);
  }
  const unique = new Map<string, AuditReport>();
  for (const report of pages) {
    // A failed probe on a redirect alias must still be visible to CI.
    if (unique.has(report.url) && !report.checks.some(check => check.id === 'network')) continue;
    if (options.baseline) report.changes = compareChecks(options.baseline, report);
    unique.set(report.url, report);
  }
  const reports = [...unique.values()];
  return { reports, ...summarize(reports.flatMap(report => report.checks)) };
}
