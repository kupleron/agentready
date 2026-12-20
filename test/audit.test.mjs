import assert from 'node:assert/strict';
import test from 'node:test';
import { audit } from '../dist/audit.js';

const origin = 'https://example.test';
const urlset = (locations, prefix = '') => {
  const name = (local) => prefix ? `${prefix}:${local}` : local;
  const namespace = prefix ? `xmlns:${prefix}` : 'xmlns';
  return `<${name('urlset')} ${namespace}="http://www.sitemaps.org/schemas/sitemap/0.9">${locations.map((location) =>
    `<${name('url')}><${name('loc')}>${location}</${name('loc')}></${name('url')}>`).join('')}</${name('urlset')}>`;
};
const page = (path, body, type, extra = {}) => {
  const { status = 200, headers = {} } = extra;
  return { url: new URL(path, origin), status, body, headers: new Headers({ 'Content-Type': type, ...headers }) };
};

function fixture() {
  const html = page('/fr/', `<!doctype html><html lang="fr"><head>
    <title>Exemple</title>
    <link rel="canonical" href="${origin}/fr/">
    <link rel="alternate" hreflang="en" href="${origin}/">
    <link rel="alternate" hreflang="fr" href="${origin}/fr/">
    <link rel="alternate" hreflang="x-default" href="${origin}/">
    <script type="application/ld+json">{"@context":"https://schema.org","@type":"WebPage"}</script>
    </head><body><h1>Exemple</h1></body></html>`, 'text/html; charset=utf-8', {
    headers: {
      Vary: 'Accept-Encoding, ACCEPT',
      Link: '</.well-known/api-catalog>; rel="api-catalog"; title="API, version 1", </openapi.json>; rel=service-desc'
    }
  });
  return {
    html,
    markdown: page('/fr/', '# Exemple', 'text/markdown; charset=utf-8', { headers: { Vary: 'Accept' } }),
    llms: page('/llms.txt', '# Example\n\n> A site summary.\n', 'text/plain'),
    sitemap: page('/sitemap.xml', urlset([origin + '/fr/']), 'application/xml'),
    openapi: page('/openapi.json', '{"openapi":"3.1.0","info":{"title":"Example","version":"1.0.0"},"paths":{}}', 'application/json'),
    catalog: page('/.well-known/api-catalog', JSON.stringify({
      linkset: [{ anchor: origin, 'service-desc': [{ href: origin + '/openapi.json' }] }]
    }), 'application/linkset+json; charset=utf-8')
  };
}

function results(input) {
  return Object.fromEntries(audit(input).map((item) => [item.id, item]));
}

test('independently verifies an HTML page, Markdown, and site discovery', () => {
  const checks = audit(fixture());
  assert.deepEqual(checks.map((item) => item.status), Array(checks.length).fill('pass'));
  assert.match(checks.find((item) => item.id === 'api-links').message, /api-catalog, service-desc/);
});

test('checks canonical membership when the audited URL is a local preview', () => {
  const input = fixture();
  input.html.url = new URL('http://localhost:4173/fr/');
  input.markdown.url = input.html.url;
  assert.equal(results(input)['sitemap-membership'].status, 'pass');
  assert.equal(results(input).hreflang.status, 'pass');
});

test('recognizes a sitemap index, reports malformed XML, and reads a prefixed sitemap', () => {
  const input = fixture();
  input.sitemap.body = `<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
    <sitemap><loc>${origin}/child.xml</loc></sitemap>
    </sitemapindex>`;
  assert.equal(results(input).sitemap.status, 'pass');
  assert.equal(results(input)['sitemap-membership'].status, 'skip');
  input.sitemap.body = '<urlset><url><loc>https://example.test/fr/</url></urlset>';
  assert.equal(results(input).sitemap.status, 'fail');
  input.sitemap.body = '<urlset><url><loc>https://example.test/fr/</loc></url><url/></urlset>';
  assert.equal(results(input).sitemap.status, 'fail');
  input.sitemap.body = urlset([origin + '/fr/'], 's');
  assert.equal(results(input)['sitemap-membership'].status, 'pass');
  input.sitemap.body = urlset([origin + '/different']);
  assert.equal(results(input)['sitemap-membership'].status, 'warn');
});

test('handles HTML fallback for paths where discovery files are expected', () => {
  const input = fixture();
  for (const key of ['markdown', 'llms', 'sitemap', 'openapi', 'catalog']) {
    input[key] = { ...input[key], headers: input.html.headers, body: input.html.body };
  }
  const byId = results(input);
  for (const id of ['markdown', 'llms-txt', 'sitemap', 'openapi', 'api-catalog']) {
    assert.equal(byId[id].status, 'warn', id);
  }
  assert.equal(byId.vary.status, 'skip');
});

test('identifies incorrect page signals and unsuitable Vary behavior', () => {
  const input = fixture();
  input.html.body = input.html.body
    .replace('lang="fr"', 'lang="a!"')
    .replace('/fr/">', '/fr/#fragment">')
    .replace('hreflang="x-default"', 'hreflang="en"')
    .replace('{"@context":"https://schema.org","@type":"WebPage"}', '{"unterminated"');
  input.markdown.headers.delete('Vary');
  const byId = results(input);
  for (const id of ['canonical', 'json-ld', 'language', 'hreflang']) assert.equal(byId[id].status, 'fail', id);
  assert.equal(byId.vary.status, 'warn');
  input.html.body = 'A plain-text error sent as text/html';
  assert.equal(results(input).html.status, 'fail');
});

test('distinguishes absent optional files from broken advertised files', () => {
  const input = fixture();
  input.html.headers.set('Link', '</.well-known/api-catalog>; rel="api-catalog", </irrelevant>; title="rel=service-desc"');
  input.catalog.status = 404;
  input.openapi.status = 404;
  const byId = results(input);
  assert.equal(byId['api-catalog'].status, 'warn');
  assert.equal(byId.openapi.status, 'skip');
  assert.match(byId['api-links'].message, /api-catalog\.$/);
});

test('checks discovery document shape and the advertised target scheme', () => {
  const input = fixture();
  input.html.headers.set('Link', '<file:///private>; rel="service-desc api-catalog"');
  input.openapi.body = '{"openapi":"3.1.0","info":{}}';
  input.catalog.body = '{"linkset":[{"anchor":"https://example.test"}]}';
  const byId = results(input);
  assert.equal(byId['api-links'].status, 'fail');
  assert.equal(byId.openapi.status, 'fail');
  assert.equal(byId['api-catalog'].status, 'fail');
});

test('recognizes a linkset without an anchor and checks the catalog media type', () => {
  const input = fixture();
  input.catalog.body = '{"linkset":[{"item":[{"href":""}],"service-desc":[{"href":"/openapi.json"}]}]}';
  assert.equal(results(input)['api-catalog'].status, 'pass');
  input.catalog.headers.set('Content-Type', 'application/json');
  assert.equal(results(input)['api-catalog'].status, 'warn');
});
