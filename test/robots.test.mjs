import assert from 'node:assert/strict';
import test from 'node:test';
import { inspectRobots } from '../dist/robots.js';

const origin = 'https://example.test';
function checks(body, path, crawlers = ['GPTBot'], { status = 200, type = 'text/plain' } = {}) {
  return inspectRobots({
    body, status, url: new URL('/robots.txt', origin), headers: new Headers({ 'Content-Type': type })
  }, new URL(path, origin), crawlers);
}

test('merges exact product token groups and uses wildcard rules only for unlisted crawlers', () => {
  const body = [
    '\uFEFFDisallow: /',
    'User-agent: *',
    'Disallow: /',
    'User-agent: GPTBot',
    'Sitemap: https://example.test/sitemap.xml',
    'User-agent: ClaudeBot # Both agents share the next rule',
    'Disallow: /docs/',
    'User-agent: gptbot',
    'Allow: /docs/start',
    'User-agent: EmptyBot',
    'Disallow:',
    'User-agent: OtherBot',
    'Disallow: /'
  ].join('\r\n');
  const results = checks(body, '/docs/start', ['GPTBot', 'ClaudeBot', 'UnlistedBot', 'EmptyBot', 'OtherBot']);
  assert.deepEqual(results.map(({ id, status }) => [id, status]), [
    ['robots-gptbot', 'pass'], ['robots-claudebot', 'warn'], ['robots-unlistedbot', 'warn'],
    ['robots-emptybot', 'pass'], ['robots-otherbot', 'warn']
  ]);
  assert.match(results[0].message, /Allow: \/docs\/start \(line 9\)/);
  assert.match(results[1].message, /Disallow: \/docs\/ \(line 7\)/);
  assert.match(results[1].hint, /intended crawler policy/);
  assert.equal(checks(body, '/other')[0].status, 'pass');
  assert.equal(checks(body, '/docs/start', ['GPTBot-Other'])[0].status, 'warn');
});

test('matches wildcard rules with path case, query, and end anchoring preserved', () => {
  const body = 'User-agent: *\rDisallow: /a*b*c$\rDisallow: /search?private=*$\rDisallow: /only?$';
  for (const path of ['/abc', '/a/ba/b/c#part', '/abbc', '/search?private=yes', '/only?']) {
    assert.equal(checks(body, path)[0].status, 'warn', path);
  }
  for (const path of ['/ac', '/abca', '/acb', '/Abc', '/aabc?public=true', '/search?public=yes', '/only']) {
    assert.equal(checks(body, path)[0].status, 'pass', path);
  }
});

test('uses the longest matching rule and prefers Allow on ties', () => {
  for (const lines of [
    ['Disallow: /docs', 'Allow: /docs', 'Disallow: /docs/admin'],
    ['Allow: /docs', 'Disallow: /docs/admin', 'Disallow: /docs']
  ]) {
    const body = ['User-agent: GPTBot', ...lines].join('\n');
    assert.equal(checks(body, '/docs')[0].status, 'pass');
    assert.equal(checks(body, '/docs/admin')[0].status, 'warn');
  }
});

test('normalizes unreserved escapes, literal wildcard characters, and UTF-8 octets', () => {
  const body = [
    'User-agent: *',
    'Disallow: /%62log$',
    'Disallow: /café/',
    'Disallow: /a%2Fb$',
    'Disallow: /file-%2a%24$',
    'Disallow: /suffix-*AB$'
  ].join('\n');
  for (const path of ['/blog', '/%62log', '/caf%c3%a9/', '/a%2fb', '/file-*$']) {
    assert.equal(checks(body, path)[0].status, 'warn', path);
  }
  for (const path of ['/blog/', '/a/b', '/file-aaaa$', '/suffix-%AB']) {
    assert.equal(checks(body, path)[0].status, 'pass', path);
  }
});

test('distinguishes a missing file from incomplete, failed, and HTML responses', () => {
  for (const status of [404, 410]) {
    const [result] = checks('', '/', ['GPTBot'], { status });
    assert.equal(result.status, 'pass');
    assert.match(result.message, /No robots.txt was found/);
  }
  for (const status of [0, 206, 302, 401, 403, 429, 503]) {
    const [result] = checks('', '/', ['GPTBot'], { status });
    assert.equal(result.status, 'warn');
    assert.match(result.message, /is unknown/);
  }
  assert.match(checks('<!doctype html><html></html>', '/')[0].message, /returned HTML/);
  assert.match(checks('Fallback', '/', ['GPTBot'], { type: 'text/html; charset=utf-8' })[0].message, /returned HTML/);
  assert.equal(checks('', '/')[0].status, 'pass');
  assert.equal(checks('User-agent: *\nDisallow: /', '/robots.txt')[0].status, 'pass');
});
