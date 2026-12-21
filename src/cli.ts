#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises';
import { parseArgs, stripVTControlCharacters } from 'node:util';
import { renderLlms, renderMarkdown } from './generate.js';
import { renderHtml } from './html.js';
import { loadHtml, parseUrl } from './http.js';
import { parseBaseline, type AuditReport } from './report.js';
import { runAudit } from './run.js';
import { version } from './version.js';

const defaultCrawlers = ['GPTBot', 'OAI-SearchBot', 'ClaudeBot', 'Claude-SearchBot'];
const help = `AgentReady • Inspect web pages or export content

  agentready audit <url> [url ...] [options]
  agentready markdown <url> [--out <file>]
  agentready llms <url> [url ...] [--out <file>]

Audit options
  --compare          Compare HTML and Markdown content and estimate token savings
  --robots           Check robots.txt for ${defaultCrawlers.join(', ')}
  --crawlers <list>  Check robots.txt for comma-separated crawler names instead
  --baseline <file>  Compare check results with a saved JSON audit
  --html <file>      Create a standalone HTML report
  --json             Print JSON instead of the text report
  --strict           Exit 1 on warnings as well as failures and regressions

  --out <file>       Create a new Markdown or llms.txt file
  --help, -h         Show this help
  --version, -v      Show the version

Use final HTTP(S) URLs. The audit and llms commands accept up to 25 pages.`;

function printable(value: string) {
  return stripVTControlCharacters(value).replace(/[\x00-\x1f\x7f-\x9f]/g, ' ');
}

function totals({ summary, score }: Pick<AuditReport, 'summary' | 'score'>) {
  return 'Readiness ' + (score === null ? 'n/a' : score + '/100') + '  ·  ' +
    Object.entries(summary).map(([key, n]) => n + ' ' + key).join('  ·  ');
}

function printReport(report: AuditReport) {
  console.log('AgentReady  ' + printable(report.url) + '\n');
  for (const check of report.checks) {
    console.log(check.status.toUpperCase().padEnd(6) + check.id + '  ' + printable(check.message));
    if (check.hint) console.log('      → ' + printable(check.hint));
  }
  const c = report.comparison;
  if (c) {
    const percent = (value: number | null) => value === null ? 'n/a' : value + '%';
    console.log('\nEstimated tokens  HTML ' + c.htmlTokens + '  ·  Markdown ' + c.markdownTokens +
      '  ·  Savings ' + percent(c.savingsPercent));
    console.log('Coverage  Words ' + percent(c.contentCoverage) + '  ·  Headings ' +
      percent(c.headingCoverage) + '  ·  Links ' + percent(c.linkCoverage));
    for (const heading of c.missingHeadings) console.log('  Missing heading  ' + printable(heading));
    for (const link of c.missingLinks) console.log('  Missing link  ' + printable(link));
  }
  if (report.changes) {
    console.log(report.changes.length ? '\nChanges since baseline' : '\nNo check status changes since baseline.');
    for (const { id, kind, before, after } of report.changes) {
      console.log('  ' + kind.toUpperCase() + '  ' + printable(id) + '  ' + (before ?? '—') + ' → ' + (after ?? '—'));
    }
  }
  console.log('\n' + totals(report) + '\n');
}

function selectCrawlers(robots?: boolean, list?: string) {
  if (list === undefined) return robots ? defaultCrawlers : [];
  const names = list.split(',').map(name => name.trim());
  if (names.length > 25 || names.some(name => !/^[a-z0-9_-]{1,64}$/i.test(name))) {
    throw new Error('Use 1 to 25 comma-separated crawler names with letters, digits, underscores or hyphens.');
  }
  return [...new Map(names.map(name => [name.toLowerCase(), name])).values()];
}

async function readBaseline(path: string) {
  const file = await readFile(path);
  // Windows PowerShell may redirect stdout as UTF-16LE with a BOM.
  return parseBaseline(file.toString(file[0] === 0xff && file[1] === 0xfe ? 'utf16le' : 'utf8'));
}

async function main() {
  const { values, positionals } = parseArgs({
    options: {
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
      json: { type: 'boolean' },
      strict: { type: 'boolean' },
      compare: { type: 'boolean' },
      robots: { type: 'boolean' },
      crawlers: { type: 'string' },
      baseline: { type: 'string' },
      html: { type: 'string' },
      out: { type: 'string' }
    },
    allowPositionals: true
  });
  const [command, ...args] = positionals;
  if (values.version) {
    console.log(version);
    return 0;
  }
  if (values.help || process.argv.length === 2) {
    console.log(help);
    return 0;
  }
  if (!['audit', 'markdown', 'llms'].includes(command)) throw new Error('Expected audit, markdown or llms.');
  if (!args.length || args.length > (command === 'markdown' ? 1 : 25)) {
    throw new Error(command === 'markdown' ? 'Supply exactly one URL.' : 'Supply 1 to 25 URLs.');
  }
  const urls = args.map(arg => parseUrl(arg));
  if (command === 'audit') {
    if (values.out !== undefined) throw new Error('--out only applies to markdown and llms.');
    if (values.html === '' || values.baseline === '') throw new Error('Supply a nonempty file path.');
    const result = await runAudit(urls, {
      compare: !!values.compare,
      crawlers: selectCrawlers(values.robots, values.crawlers),
      baseline: values.baseline ? await readBaseline(values.baseline) : undefined
    });
    const { reports, summary } = result;
    if (values.html) await writeFile(values.html, renderHtml(reports), { flag: 'wx' });
    if (values.json) console.log(JSON.stringify(urls.length === 1 ? reports[0] : result, null, 2));
    else {
      for (const report of reports) printReport(report);
      if (urls.length > 1) console.log(reports.length + ' unique page(s)  ·  ' + totals(result));
    }
    if (reports.some(report => report.checks.some(check => check.id === 'network'))) return 2;
    const regressed = reports.some(report => report.changes?.some(change => change.kind === 'regression'));
    return summary.fail || regressed || (values.strict && summary.warn) ? 1 : 0;
  }
  if (Object.keys(values).some(key => key !== 'out')) throw new Error('Only --out applies to markdown and llms.');
  const pages = [];
  for (const url of urls) pages.push(await loadHtml(url));
  const content = command === 'llms' ? renderLlms(pages) : renderMarkdown(pages[0].html, pages[0].url);
  if (!content.trim()) throw new Error('No readable content found in the source HTML.');
  if (values.out !== undefined) await writeFile(values.out, content, { flag: 'wx' });
  else process.stdout.write(process.stdout.isTTY ? stripVTControlCharacters(content) : content);
  return 0;
}

try {
  process.exitCode = await main();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error('AgentReady: ' + printable(message));
  process.exitCode = 2;
}
