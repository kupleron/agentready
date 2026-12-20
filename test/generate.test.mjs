import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderLlms, renderMarkdown } from '../dist/generate.js';

const url = new URL('https://example.test/docs/intro');

test('extracts visible main content and converts nested lists, inline markup, and code', () => {
  const html = [
    '<title>Starter Docs</title>',
    '<nav>Navigation</nav>',
    '<main>',
    '<h1>Getting started</h1>',
    '<p>Hello, <strong>world</strong>. Read <a href="./setup">the setup guide</a>.</p>',
    '<ol start="3"><li>Install<ul><li>Use your package manager</li></ul></li><li>Run <code>npm test</code></li></ol>',
    '<pre><code class="language-js">console.log(1)\n  console.log(2)</code></pre>',
    '<div hidden>Hidden heading</div>',
    '<div aria-hidden="true">Decorative label</div>',
    '<script>alert(1)</script>',
    '</main>',
    '<footer>Copyright</footer>',
  ].join('\n');
  assert.equal(renderMarkdown(html, url), [
    '# Getting started',
    '',
    'Hello, **world**. Read [the setup guide](https://example.test/docs/setup).',
    '',
    '3. Install',
    '',
    '   - Use your package manager',
    '4. Run \x60npm test\x60',
    '',
    '\x60\x60\x60js',
    'console.log(1)',
    '  console.log(2)',
    '\x60\x60\x60',
    '',
  ].join('\n'));
});

test('resolves links with the HTML base and retains only safe destinations', () => {
  const html = [
    '<base href="/assets/">',
    '<title>Short intro</title>',
    '<article>',
    '<p><a href="guide(v1)">Guide</a> <a href="#details">Details</a></p>',
    '<p><a href="javascript&#58;alert(1)">Text only</a> <a href="data:text/html,hi">Also text</a></p>',
    '<p><a href="mailto:owner@example.test">Email</a> <img src="cover.png" alt="Cover"></p>',
    '</article>',
    '<footer>Copyright</footer>',
  ].join('\n');
  assert.equal(renderMarkdown(html, url), [
    '# Short intro',
    '',
    '[Guide](https://example.test/assets/guide%28v1%29) [Details](https://example.test/assets/#details)',
    '',
    'Text only Also text',
    '',
    '[Email](mailto:owner@example.test) ![Cover](https://example.test/assets/cover.png)',
    '',
  ].join('\n'));
});

test('falls back to the body, preserves multilingual text and escapes Markdown in plain text', () => {
  const html = '<p>مرحبا <a href="./info" title="info"> العالم </a>!</p>'
    + '<p>Note [1] &lt;em&gt; &amp;lt; #1</p><p>1. A literal sentence</p>';
  assert.equal(renderMarkdown(html, url), [
    'مرحبا  [العالم](https://example.test/docs/info) !',
    '',
    'Note \\[1\\] \\<em\\> &amp;lt; \\#1',
    '',
    '1\\. A literal sentence',
    '',
  ].join('\n'));
});

test('preserves headings and descriptions in linked cards', () => {
  const html = '<main><a href="/docs"><div><h2>Docs</h2><p>Guide</p></div></a>'
    + '<a href="/support"><p>Contact support</p></a>'
    + '<a href="javascript:alert(1)"><h2>Updates</h2><p>Coming soon</p></a></main>';
  assert.equal(renderMarkdown(html, url), [
    '## [Docs](https://example.test/docs)',
    '',
    'Guide',
    '',
    '[Contact support](https://example.test/support)',
    '',
    '## Updates',
    '',
    'Coming soon',
    '',
  ].join('\n'));
});

test('builds a deduplicated llms.txt index with titles, descriptions and absolute links', () => {
  const docs = new URL('https://example.test/docs/');
  const result = renderLlms([
    { url, html: '<title>Example [Docs]</title><meta name="DESCRIPTION" content="Helpful&#10;reference.">' },
    { url: docs, html: '<main><h1>Guides</h1></main>' },
    { url, html: '<title>Duplicate title</title>' },
  ]);
  assert.equal(result, [
    '# Example \\[Docs\\]',
    '',
    '> Helpful reference.',
    '',
    '## Pages',
    '',
    '- [Example \\[Docs\\]](https://example.test/docs/intro): Helpful reference.',
    '- [Guides](https://example.test/docs/)',
    '',
  ].join('\n'));
  assert.throws(() => renderLlms([]), /at least one/i);
  assert.throws(() => renderLlms([{ url: new URL('javascript:alert(1)'), html: '' }]), /HTTP/);
});
