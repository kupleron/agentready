import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { exampleSite } from '../examples/site.mjs';

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
function run(...args) {
  return new Promise((resolve, reject) => execFile(process.execPath, [cli, ...args], { timeout: 20000 }, (err, stdout, stderr) => {
    if (err && typeof err.code !== 'number') reject(err);
    else resolve({ code: err?.code ?? 0, stdout, stderr });
  }));
}

test('batch compare and crawler selection produce ordered combined JSON', async t => {
  const { server, origin } = await exampleSite();
  t.after(() => server.close());
  const result = await run('audit', origin + '/guide/', origin, origin + '/#duplicate', '--compare', '--crawlers', 'GPTBot,ClaudeBot', '--json');
  assert.equal(result.code, 0, result.stderr);
  const data = JSON.parse(result.stdout);
  assert.deepEqual(data.reports.map(r => r.url), [origin + '/guide/', origin + '/']);
  assert.equal(data.reports.length, 2);
  for (const report of data.reports) {
    assert.equal(typeof report.score, 'number');
    assert.ok(report.comparison);
    assert.ok(report.checks.some(c => c.id === 'content-parity'));
    assert.ok(report.checks.some(c => c.id === 'robots-gptbot'));
    assert.ok(report.checks.some(c => c.id === 'robots-claudebot'));
    assert.equal(report.checks.some(c => c.id === 'robots-oai-searchbot'), false);
  }
  const gpt = data.reports.map(r => r.checks.find(c => c.id === 'robots-gptbot').status);
  assert.deepEqual(gpt, ['warn', 'pass']);
  assert.equal(data.score, 90);
  assert.deepEqual(data.summary, { pass: 19, warn: 5, fail: 0, skip: 8 });
});

test('baseline regression detection and HTML output are written exclusively', async t => {
  const { server, origin } = await exampleSite();
  t.after(() => server.close());
  const directory = await mkdtemp(join(tmpdir(), 'agentready-workflow-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const baseline = join(directory, 'baseline.json');
  const report = join(directory, 'report.html');
  const serveVary = (req, res) => {
    if (req.headers.accept === 'text/markdown') res.setHeader('Vary', 'Accept');
  };
  server.prependListener('request', serveVary);
  const first = await run('audit', origin, '--robots', '--json');
  assert.equal(first.code, 0, first.stderr);
  const data = JSON.parse(first.stdout);
  assert.equal(data.checks.filter(check => check.id.startsWith('robots-')).length, 4);
  await writeFile(baseline, '\uFEFF' + first.stdout, 'utf16le');
  const same = await run('audit', origin, '--robots', '--baseline', baseline, '--json');
  assert.equal(same.code, 0, same.stderr);
  assert.deepEqual(JSON.parse(same.stdout).changes, []);

  server.off('request', serveVary);
  const compared = await run('audit', origin, '--robots', '--baseline', baseline, '--json', '--html', report);
  assert.equal(compared.code, 1, compared.stderr);
  assert.ok(JSON.parse(compared.stdout).changes.some(c => c.id === 'vary' && c.kind === 'regression'));
  const html = await readFile(report, 'utf8');
  assert.match(html, /regression/);
  const overwrite = await run('audit', origin, '--html', report);
  assert.equal(overwrite.code, 2);
  assert.equal(await readFile(report, 'utf8'), html);
});

test('batch preserves successful report when another page has a blocked redirect', async t => {
  const server = createServer((req, res) => {
    if (req.url === '/away') return res.writeHead(302, { location: 'https://example.org/' }).end();
    if (req.url === '/llms.txt' || req.url === '/sitemap.xml' || req.url === '/openapi.json' || req.url === '/.well-known/api-catalog' || req.url === '/robots.txt') return res.writeHead(404).end();
    res.writeHead(200, { 'content-type': 'text/html' }).end('<html lang="en"><head><title>Local</title></head><body><main><h1>Local</h1></main></body></html>');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  const result = await run('audit', origin, origin + '/away', '--json');
  assert.equal(result.code, 2, result.stderr);
  const data = JSON.parse(result.stdout);
  assert.equal(data.reports.length, 2);
  assert.ok(data.reports[0].checks.some(c => c.id === 'html' && c.status === 'pass'));
  assert.ok(data.reports[1].checks.some(c => c.id === 'network'));
});
