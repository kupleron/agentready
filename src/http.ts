import type { Page } from './audit.js';
import { version } from './version.js';

const maxBytes = 2 * 1024 * 1024;
const redirects = new Set([301, 302, 303, 307, 308]);

export function parseUrl(value: string, base?: URL): URL {
  const url = URL.canParse(value, base) ? new URL(value, base) : null;
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Use an HTTP or HTTPS URL without embedded credentials.');
  }
  url.hash = '';
  return url;
}

async function readBody(response: Response): Promise<string> {
  if (!response.body) return '';
  const decoder = new TextDecoder();
  let body = '';
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > maxBytes) throw new Error('Response exceeds 2 MiB.');
    body += decoder.decode(chunk, { stream: true });
  }
  return body + decoder.decode();
}

export async function request(start: URL, accept: string): Promise<Page> {
  const signal = AbortSignal.timeout(10_000);
  let url = start;
  for (let i = 0; i <= 5; i++) {
    const response = await fetch(url, {
      headers: { accept, 'user-agent': 'AgentReady/' + version },
      redirect: 'manual',
      signal
    });
    const { status, headers } = response;
    if (!redirects.has(status)) {
      return { url, status, headers, body: await readBody(response) };
    }
    await response.body?.cancel();
    const location = headers.get('location');
    if (!location) throw new Error('Redirect is missing its Location header.');
    url = parseUrl(location, url);
    if (url.origin !== start.origin) {
      throw new Error('Cross-origin redirect blocked. Supply the final URL directly.');
    }
  }
  throw new Error('Too many redirects.');
}

// The CLI groups pages by origin, so one site's discovery files suffice for a batch.
export function createAuditLoader(includeRobots = false) {
  let cachedOrigin: string | undefined;
  const resources = new Map<string, Promise<Page>>();
  return async function loadAuditPage(url: URL) {
    const html = await request(url, 'text/html');
    const errors: string[] = [];
    if (cachedOrigin !== html.url.origin) {
      cachedOrigin = html.url.origin;
      resources.clear();
    }
    async function probe(path: string, type: string, cache = true): Promise<Page> {
      const target = new URL(path, html.url);
      const response = (cache && resources.get(path)) || request(target, type);
      if (cache) resources.set(path, response);
      try {
        return await response;
      } catch (error) {
        const reason = error instanceof Error ? error.message : 'request failed';
        errors.push(type + ' at ' + target.pathname + ' (' + reason + ')');
        return { url: target, status: 0, headers: new Headers(), body: '' };
      }
    }
    const [markdown, llms, sitemap, openapi, catalog, robots] = await Promise.all([
      probe(html.url.href, 'text/markdown', false),
      probe('/llms.txt', 'text/plain'),
      probe('/sitemap.xml', 'application/xml, text/xml'),
      probe('/openapi.json', 'application/json'),
      probe('/.well-known/api-catalog', 'application/linkset+json'),
      includeRobots ? probe('/robots.txt', 'text/plain') : undefined
    ]);
    return { pages: { html, markdown, llms, sitemap, openapi, catalog, ...(robots ? { robots } : {}) }, errors };
  };
}

export function loadAudit(url: URL) {
  return createAuditLoader()(url);
}

export async function loadHtml(url: URL) {
  const page = await request(url, 'text/html');
  if (page.status !== 200 || !/^text\/html\s*(?:;|$)/i.test(page.headers.get('content-type') ?? '') || !page.body.trim()) {
    throw new Error('Expected a nonempty HTML page at ' + url.pathname + ' (HTTP ' + page.status + ').');
  }
  return { html: page.body, url: page.url };
}
