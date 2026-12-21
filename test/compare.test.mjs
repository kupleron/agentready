import assert from 'node:assert/strict';
import test from 'node:test';
import { compareContent } from '../dist/compare.js';

const page = (body, type, path = '/docs/start/', status = 200) => ({
  url: new URL(path, 'https://example.test'),
  status,
  headers: new Headers({ 'Content-Type': type }),
  body,
});

const html = (body, path) => page(body, 'text/html; charset=utf-8', path);
const markdown = (body, path) => page(body, 'text/markdown; charset=utf-8', path);

test('compares the main content across formatting, link styles, and repeated link destinations', () => {
  const source = html(`<nav>Navigation</nav><main><h1>Get started</h1>
    <p>Open the <strong>quick</strong> start <a href="../../guide/">guide</a> or <a href="/guide/">guide</a>.</p>
    <p>Visit https://example.test later.</p><p hidden>Private note</p></main>`);
  const served = markdown(`Get started
===========

Open the *quick* start [guide][docs] or <a href="../../guide/">guide</a>.

Visit \`https://example.test\` later.

[docs]: /guide/
`);
  const { checks, comparison } = compareContent(source, served);
  assert.equal(checks[0].status, 'pass');
  assert.equal(comparison.contentCoverage, 100);
  assert.equal(comparison.headingCoverage, 100);
  assert.equal(comparison.linkCoverage, 100);
  assert.deepEqual(comparison.missingLinks, []);
});

test('uses word frequencies and reports missing headings and resolved URLs', () => {
  const { checks, comparison } = compareContent(
    html('<main><h1>Start</h1><p>Run run run.</p><h2>Pricing</h2><p><a href="/pricing/">Plans</a></p></main>'),
    markdown('# Start\n\nRun. [Plans](/somewhere-else/)\n\nPricing'),
  );
  assert.equal(checks[0].status, 'warn');
  assert.equal(comparison.contentCoverage, 66.7);
  assert.equal(comparison.headingCoverage, 50);
  assert.equal(comparison.linkCoverage, 0);
  assert.deepEqual(comparison.missingHeadings, ['Pricing']);
  assert.deepEqual(comparison.missingLinks, ['https://example.test/pricing/']);
});

test('warns when a price changes even if word coverage stays above the threshold', () => {
  const text = 'The family plan includes a monthly pass for all of your devices at $24.99.';
  const result = compareContent(html('<main><p>' + text + '</p></main>'), markdown(text.replace('24.99', '19.99')));
  assert.ok(result.comparison.contentCoverage > 90);
  assert.equal(result.checks[0].status, 'warn');
  assert.match(result.checks[0].message, /24\.99/);
});

test('counts non-Latin words and estimates raw tokens by Unicode code points', () => {
  const source = html('<main><h1>日本語</h1><p>私は寿司が好きです 😀</p></main>');
  const served = markdown('# 日本語\n\n私は寿司が好きです 😀');
  const { comparison } = compareContent(source, served);
  assert.equal(comparison.contentCoverage, 100);
  assert.equal(comparison.headingCoverage, 100);
  assert.equal(comparison.linkCoverage, null);
  assert.equal(comparison.htmlTokens, Math.ceil([...source.body].length / 4));
  assert.equal(comparison.markdownTokens, Math.ceil([...served.body].length / 4));
  assert.ok(comparison.savingsPercent > 0);

  const partial = compareContent(source, markdown('# 日本語\n\n私は好きです'));
  assert.ok(partial.comparison.contentCoverage < 100);
});

test('treats fenced code as text and uses each representation’s final URL for relative links', () => {
  const source = html('<main><h1>Example</h1><pre><code># No heading\n[a](/absent)\n</code></pre>' +
    '<p><a href="next">Next</a></p></main>', '/docs/start/');
  const served = markdown('# Example\n\n~~~\n# No heading\n[a](/absent)\n~~~\n\n[Next](next)', '/docs/read/');
  const { comparison } = compareContent(source, served);
  assert.equal(comparison.contentCoverage, 100);
  assert.equal(comparison.headingCoverage, 100);
  assert.equal(comparison.linkCoverage, 0);
  assert.deepEqual(comparison.missingHeadings, []);
  assert.deepEqual(comparison.missingLinks, ['https://example.test/docs/start/next']);
});

test('skips unavailable and HTML fallback Markdown responses', () => {
  const source = html('<main><h1>Start</h1></main>');
  for (const served of [
    markdown(''),
    page('Unavailable', 'text/markdown', '/docs/', 503),
    page('# Start', 'text/html'),
    markdown('<!doctype html><html><h1>Start</h1></html>'),
  ]) {
    const result = compareContent(source, served);
    assert.equal(result.checks[0].status, 'skip');
    assert.equal(result.comparison, undefined);
  }
});

test('token estimates survive a comparison size limit and support negative savings', () => {
  const result = compareContent(html('<main><p>Hello</p></main>'), markdown('Long '.repeat(60_000)));
  assert.equal(result.checks[0].status, 'skip');
  assert.equal(result.comparison.contentCoverage, null);
  assert.ok(result.comparison.savingsPercent < 0);
  const heavyTemplate = html('<nav>' + 'x'.repeat(300_000) + '</nav><main><p>Hello</p></main>');
  assert.equal(compareContent(heavyTemplate, markdown('Hello')).checks[0].status, 'pass');
});

test('limits missing examples while keeping coverage based on all distinct headings and links', () => {
  const sections = Array.from({ length: 8 }, (_, i) =>
    `<h2>${i}${'long'.repeat(45)}</h2><a href="/${i}">Section</a>`).join('');
  const result = compareContent(html('<main><h1>Start</h1>' + sections + '</main>'), markdown('# Start'));
  assert.equal(result.comparison.headingCoverage, 11.1);
  assert.equal(result.comparison.linkCoverage, 0);
  assert.equal(result.comparison.missingHeadings.length, 5);
  assert.match(result.comparison.missingHeadings[0], /…$/);
  assert.equal(result.comparison.missingLinks.length, 5);
  assert.match(result.checks[0].message, /8 missing heading/);
});
