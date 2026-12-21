import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { exampleSite } from '../examples/site.mjs';
import packageJson from '../package.json' with { type: 'json' };

function run(...args) {
  const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
  return new Promise((resolve, reject) => {
    execFile(process.execPath, [cli, ...args], { timeout: 15000 }, (err, stdout, stderr) => {
      if (err && typeof err.code !== 'number') reject(err);
      else resolve({ code: err?.code ?? 0, stdout, stderr });
    });
  });
}

test('version flags match package metadata', async () => {
  for (const flag of ['--version', '-v']) {
    const result = await run(flag);
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.stdout, packageJson.version + '\n');
    assert.equal(result.stderr, '');
  }
});

test('audit prints actionable warnings and strict JSON has a nonzero exit', async t => {
  const { server, origin } = await exampleSite();
  t.after(() => server.close());
  const normal = await run('audit', origin);
  assert.equal(normal.code, 0, normal.stderr);
  assert.match(normal.stdout, /WARN\s+vary/i);
  assert.match(normal.stdout, /Vary: Accept/);
  const strict = await run('audit', origin + '/guide/#part', '--strict', '--json');
  assert.equal(strict.code, 1, strict.stderr);
  const { url, summary, checks } = JSON.parse(strict.stdout);
  assert.equal(url, origin + '/guide/');
  assert.equal(summary.warn, 1);
  assert.equal(summary.fail, 0);
  assert.equal(checks.length, Object.values(summary).reduce((a, b) => a + b));
  const missing = await run('audit', origin + '/missing', '--json');
  assert.equal(missing.code, 1);
  assert.ok(JSON.parse(missing.stdout).summary.fail > 0);
});

test('export prints Markdown and never overwrites an existing file', async t => {
  const { server, origin } = await exampleSite();
  t.after(() => server.close());
  const directory = await mkdtemp(join(tmpdir(), 'agentready-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const target = join(directory, 'llms.txt');
  const doc = await run('markdown', origin);
  assert.equal(doc.code, 0, doc.stderr);
  assert.ok(doc.stdout.includes('[Read the guide](' + origin + '/guide/)'));
  const create = await run('llms', origin, origin + '/guide/', '--out', target);
  assert.equal(create.code, 0, create.stderr);
  assert.equal(create.stdout, '');
  const content = await readFile(target, 'utf8');
  assert.match(content, /^# Field Notes/);
  assert.ok(content.includes('[Getting started](' + origin + '/guide/)'));
  const overwrite = await run('markdown', origin, '--out', target);
  assert.equal(overwrite.code, 2);
  assert.equal(await readFile(target, 'utf8'), content);
});

test('HTTP requests send the full package version in the User-Agent', async t => {
  let userAgent;
  const server = createServer((req, res) => {
    userAgent = req.headers['user-agent'];
    res.writeHead(200, { 'content-type': 'text/html' }).end('<main><h1>Local example</h1></main>');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const result = await run('markdown', 'http://127.0.0.1:' + server.address().port);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(userAgent, 'AgentReady/' + packageJson.version);
});

test('invalid inputs stop before sending a request', async () => {
  for (const args of [
    ['llms', 'file:///example'],
    ['audit', 'https://user:secret@example.org/'],
    ['markdown', 'https://example.org/', '--strict'],
    ['audit', 'https://example.org/', '--out', 'example'],
    ['audit', ...Array(26).fill('http://localhost/')],
    ['audit', 'https://example.org/', '--crawlers', 'GPTBot,,ClaudeBot'],
    ['audit', 'https://example.org/', 'not-a-url', '--compare'],
    ['llms', 'https://example.org/', '--robots'],
    ['markdown', 'https://example.org/', '--html', 'example'],
    ['llms', ...Array(26).fill('http://localhost/')]
  ]) {
    const result = await run(...args);
    assert.equal(result.code, 2);
    assert.equal(result.stdout, '');
    assert.doesNotMatch(result.stderr, /secret/);
  }
});

test('a broken discovery request keeps the other results and exits 2', async t => {
  const server = createServer((req, res) => {
    if (req.url === '/llms.txt') return res.writeHead(302, { location: 'https://example.org/' }).end();
    if (req.url !== '/') return res.writeHead(404).end();
    res.writeHead(200, { 'content-type': 'text/html' }).end('<main><h1>Local example</h1></main>');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const result = await run('audit', 'http://127.0.0.1:' + server.address().port, '--json');
  assert.equal(result.code, 2, result.stderr);
  const { checks } = JSON.parse(result.stdout);
  assert.equal(checks.find(check => check.id === 'html').status, 'pass');
  assert.match(checks.find(check => check.id === 'network').message, /Cross-origin/);
});

test('local redirects use the final URL, cross-origin and oversized responses stop', async t => {
  const server = createServer((req, res) => {
    if (req.url === '/start') return res.writeHead(302, { location: '/end/' }).end();
    if (req.url === '/away') return res.writeHead(302, { location: 'https://example.org' }).end();
    if (req.url === '/loop') return res.writeHead(302, { location: '/loop' }).end();
    if (req.url === '/large') return res.writeHead(200).end('x'.repeat(2 ** 21 + 1));
    res.writeHead(200, { 'content-type': 'text/html' }).end('<a href="next">Next</a>');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  const local = await run('markdown', origin + '/start');
  assert.equal(local.code, 0, local.stderr);
  assert.ok(local.stdout.includes(origin + '/end/next'));
  for (const [path, reason] of [['/away', /Cross-origin/], ['/loop', /Too many redirects/], ['/large', /2 MiB/]]) {
    const result = await run('markdown', origin + path);
    assert.equal(result.code, 2);
    assert.match(result.stderr, reason);
  }
});
