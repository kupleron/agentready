import test from 'node:test';
import assert from 'node:assert/strict';
import { createAuditLoader } from '../dist/http.js';

function fakeFetch(failPath) {
  const calls = [];
  globalThis.fetch = async (url, options) => {
    const parsed = new URL(url);
    calls.push([parsed.pathname, options.headers.accept]);
    if (parsed.pathname === failPath) throw new Error('offline');
    const body = options.headers.accept === 'text/html' ? '<main>Hi</main>' : '';
    return new Response(body, { status: 200, headers: { 'content-type': 'text/html' } });
  };
  return calls;
}

test('loader caches site probes for same origin but requests each page', async () => {
  const calls = fakeFetch();
  const loader = createAuditLoader();
  const first = await loader(new URL('https://example.test/a'));
  const second = await loader(new URL('https://example.test/b'));
  assert.equal(calls.filter(([, accept]) => accept === 'text/html').length, 2);
  assert.equal(calls.filter(([path]) => path === '/llms.txt').length, 1);
  assert.equal(calls.some(([path]) => path === '/robots.txt'), false);
  assert.equal('robots' in first.pages, false);
  assert.equal('robots' in second.pages, false);
});

test('robots is fetched only when enabled', async () => {
  const calls = fakeFetch();
  const result = await createAuditLoader(true)(new URL('https://example.test/'));
  assert.equal(calls.filter(([path]) => path === '/robots.txt').length, 1);
  assert.equal(result.pages.robots.status, 200);
});

test('cached probe errors are reported for each page', async () => {
  fakeFetch('/llms.txt');
  const loader = createAuditLoader();
  const first = await loader(new URL('https://example.test/a'));
  const second = await loader(new URL('https://example.test/b'));
  assert.match(first.errors.join(' '), /offline/);
  assert.match(second.errors.join(' '), /offline/);
});
