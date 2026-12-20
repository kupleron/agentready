#!/usr/bin/env node
import { writeFile } from 'node:fs/promises';
import { parseArgs, stripVTControlCharacters } from 'node:util';
import { audit, type Check } from './audit.js';
import { renderLlms, renderMarkdown } from './generate.js';
import { loadAudit, loadHtml, parseUrl } from './http.js';

const help = `AgentReady • Inspect a web page or export its content

  agentready audit <url> [--json] [--strict]
  agentready markdown <url> [--out <file>]
  agentready llms <url> [url ...] [--out <file>]

  --json      Print a machine-readable audit report
  --strict    Exit 1 on warnings as well as failures
  --out       Create a new file instead of writing to stdout
  --help, -h  Show this help

Use the final HTTP(S) URL. The llms command accepts up to 25 pages.`;

function printable(value: string) {
  return stripVTControlCharacters(value).replace(/[\x00-\x1f\x7f-\x9f]/g, ' ');
}

async function report(url: URL, json: boolean, strict: boolean) {
  const { pages, errors } = await loadAudit(url);
  const checks: Check[] = audit(pages);
  if (errors.length) {
    checks.push({ id: 'network', status: 'fail', message: errors.join(', '),
      hint: 'Check connectivity and response sizes, then rerun the audit.' });
  }
  const summary = { pass: 0, warn: 0, fail: 0, skip: 0 };
  for (const check of checks) summary[check.status]++;
  if (json) {
    console.log(JSON.stringify({ url: pages.html.url.href, summary, checks }, null, 2));
  } else {
    console.log('AgentReady  ' + printable(pages.html.url.href) + '\n');
    for (const check of checks) {
      console.log(check.status.toUpperCase().padEnd(6) + check.id + '  ' + printable(check.message));
      if (check.hint) console.log('      → ' + printable(check.hint));
    }
    console.log('\n' + Object.entries(summary).map(([key, n]) => n + ' ' + key).join('  ·  '));
  }
  if (errors.length) return 2;
  return summary.fail || (strict && summary.warn) ? 1 : 0;
}

async function main() {
  const { values, positionals } = parseArgs({
    options: {
      help: { type: 'boolean', short: 'h' },
      json: { type: 'boolean' },
      strict: { type: 'boolean' },
      out: { type: 'string' }
    },
    allowPositionals: true
  });
  const [command, ...args] = positionals;
  if (values.help || process.argv.length === 2) {
    console.log(help);
    return 0;
  }
  if (!['audit', 'markdown', 'llms'].includes(command)) throw new Error('Expected audit, markdown or llms.');
  if (!args.length || args.length > (command === 'llms' ? 25 : 1)) {
    throw new Error(command === 'llms' ? 'Supply 1 to 25 URLs.' : 'Supply exactly one URL.');
  }
  const urls = args.map(arg => parseUrl(arg));
  if (command === 'audit') {
    if (values.out !== undefined) throw new Error('--out only applies to markdown and llms.');
    return report(urls[0], !!values.json, !!values.strict);
  }
  if (values.json || values.strict) throw new Error('--json and --strict only apply to audit.');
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
