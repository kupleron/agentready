import { parse, type DefaultTreeAdapterTypes } from 'parse5';
import { SaxesParser } from 'saxes';

export type Page = { url: URL; status: number; headers: Headers; body: string };
export type Check = {
  id: string;
  status: 'pass' | 'warn' | 'fail' | 'skip';
  message: string;
  hint?: string;
};
type AuditInput = { html: Page; markdown: Page; llms: Page; sitemap: Page; openapi: Page; catalog: Page };
type Element = DefaultTreeAdapterTypes.Element;
type Node = DefaultTreeAdapterTypes.Node;
type JsonObject = Record<string, unknown>;

const sitemapNamespace = 'http://www.sitemaps.org/schemas/sitemap/0.9';
const success = (page: Page) => page.status >= 200 && page.status < 300;
const mime = (page: Page) => page.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? '';
const htmlMime = (page: Page) => ['text/html', 'application/xhtml+xml'].includes(mime(page));
const htmlBody = (page: Page) => /^\s*(?:<!doctype\s+html\b|<html\b|<head\b|<body\b)/i.test(page.body);
const missing = (page: Page) => [404, 410].includes(page.status);
const attr = (element: Element, name: string) => element.attrs.find((item) => item.name === name)?.value;
const hasRel = (element: Element, rel: string) => attr(element, 'rel')?.toLowerCase().split(/\s+/).includes(rel);
const object = (value: unknown): value is JsonObject => value !== null && typeof value === 'object' && !Array.isArray(value);

function check(id: string, status: Check['status'], message: string, hint?: string): Check {
  return { id, status, message, ...(hint ? { hint } : {}) };
}

function httpUrl(value: string | undefined, base?: URL): URL | undefined {
  if (!value?.trim()) return undefined;
  try {
    const url = new URL(value, base);
    if ((url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password) return url;
  } catch {
    return undefined;
  }
}

function readJson(text: string): unknown {
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return undefined;
  }
}

function elements(document: Node): Element[] {
  const found: Element[] = [];
  const stack = [document];
  while (stack.length) {
    const node = stack.pop()!;
    if ('tagName' in node && node.namespaceURI === 'http://www.w3.org/1999/xhtml') found.push(node);
    if ('childNodes' in node) {
      for (let i = node.childNodes.length - 1; i >= 0; i--) stack.push(node.childNodes[i]!);
    }
  }
  return found;
}

function documentUrl(url: URL): string {
  const normalized = new URL(url);
  normalized.hash = '';
  return normalized.href;
}

function inspectHtml(page: Page): { checks: Check[]; canonical?: URL } {
  const checks: Check[] = [];
  const nodes = success(page) && htmlMime(page) && page.body.trim() && page.status !== 204
    ? elements(parse(page.body, { sourceCodeLocationInfo: true }))
    : [];
  if (!nodes.some((node) => node.sourceCodeLocation)) {
    checks.push(check('html', 'fail', 'The page did not return a nonempty HTML response.', 'Check the page URL and its HTTP status and Content-Type.'));
    for (const id of ['canonical', 'json-ld', 'language', 'hreflang']) {
      checks.push(check(id, 'skip', 'No HTML response to inspect.'));
    }
    return { checks };
  }
  checks.push(check('html', 'pass', 'The page returned HTML.'));
  const headLinks = nodes.filter((node) => node.tagName === 'link' &&
    node.parentNode && 'tagName' in node.parentNode && node.parentNode.tagName === 'head');
  const base = httpUrl(attrFromHead(nodes, 'base', 'href'), page.url) ?? page.url;
  const canonicals = headLinks.filter((node) => hasRel(node, 'canonical'));
  const canonicalHref = canonicals[0] && attr(canonicals[0], 'href');
  const canonical = httpUrl(canonicalHref, base);
  if (!canonicals.length) {
    checks.push(check('canonical', 'warn', 'No canonical URL was declared.', 'Add a canonical link to the HTML head.'));
  } else if (canonicals.length > 1 || !canonical || canonical.hash) {
    checks.push(check('canonical', 'fail', 'The canonical declaration is invalid or ambiguous.', 'Use one canonical HTTP(S) URL without a fragment.'));
  } else if (!httpUrl(canonicalHref)) {
    checks.push(check('canonical', 'warn', 'The canonical URL is relative.', 'Prefer an absolute URL in the canonical link.'));
  } else {
    checks.push(check('canonical', 'pass', `Canonical URL is ${canonical.href}.`));
  }

  const scripts = nodes.filter((node) => node.tagName === 'script' &&
    attr(node, 'type')?.trim().toLowerCase() === 'application/ld+json');
  if (!scripts.length) {
    checks.push(check('json-ld', 'warn', 'No JSON-LD was found.', 'Add structured data where it describes the page accurately.'));
  } else {
    const bad = scripts.findIndex((script) => {
      const body = script.childNodes.map((node) => 'value' in node ? node.value : '').join('');
      const data = readJson(body);
      const entries = Array.isArray(data) ? data : [data];
      return !entries.length || entries.some((entry) => !object(entry) || !Object.keys(entry).length);
    });
    checks.push(bad < 0
      ? check('json-ld', 'pass', `Parsed ${scripts.length} JSON-LD block(s).`)
      : check('json-ld', 'fail', `JSON-LD block ${bad + 1} has invalid JSON or an invalid top-level value.`, 'Use a nonempty object or an array of nonempty objects.'));
  }

  const root = nodes.find((node) => node.tagName === 'html');
  const language = root && attr(root, 'lang');
  const languageCode = normalizeLanguage(language);
  if (!language?.trim()) {
    checks.push(check('language', 'warn', 'The document language is missing.', 'Set the lang attribute on the html element.'));
  } else if (!languageCode) {
    checks.push(check('language', 'fail', 'The document language is not a recognized tag.', 'Use a language tag such as en, fr-CA, or ar.'));
  } else {
    checks.push(check('language', 'pass', `Document language is ${languageCode}.`));
  }

  const alternates = headLinks.filter((node) => hasRel(node, 'alternate') && attr(node, 'hreflang') !== undefined);
  const entries = alternates.map((node) => {
    const tag = attr(node, 'hreflang')?.toLowerCase();
    return { tag: tag === 'x-default' ? tag : normalizeLanguage(tag), url: httpUrl(attr(node, 'href'), base) };
  });
  const matching = (entry: (typeof entries)[number]) =>
    entry.tag !== 'x-default' && [canonical?.href, documentUrl(page.url)].includes(entry.url?.href);
  if (!alternates.length) {
    checks.push(check('hreflang', 'skip', 'No HTML language alternates were declared.'));
  } else if (entries.some((entry) => !entry.tag || !entry.url || entry.url.hash) ||
    new Set(entries.map((entry) => entry.tag)).size !== entries.length) {
    checks.push(check('hreflang', 'fail', 'Language alternates contain an invalid URL, invalid language tag, or duplicate language.', 'Use one HTTP(S) URL per hreflang value.'));
  } else if (!entries.some(matching)) {
    checks.push(check('hreflang', 'warn', 'Language alternates do not include the current page.', 'Add a self-referencing alternate for the document language.'));
  } else {
    checks.push(check('hreflang', 'pass', `Found ${entries.length} language alternate(s).`));
  }
  return { checks, canonical: canonicals.length === 1 && !canonical?.hash ? canonical : undefined };
}

function attrFromHead(nodes: Element[], tag: string, attribute: string): string | undefined {
  const element = nodes.find((node) => node.tagName === tag && attr(node, attribute) !== undefined &&
    node.parentNode && 'tagName' in node.parentNode && node.parentNode.tagName === 'head');
  return element && attr(element, attribute);
}

function normalizeLanguage(value: string | undefined): string | undefined {
  if (!value?.trim()) return undefined;
  try {
    return Intl.getCanonicalLocales(value)[0];
  } catch {
    // Intl accepts Unicode locale identifiers. HTML lang can also use BCP 47 private-use tags.
    if (/^x(?:-[a-z\d]{1,8})+$/i.test(value)) return value.toLowerCase();
    return undefined;
  }
}

function inspectMarkdown(html: Page, markdown: Page): Check[] {
  if (!success(markdown)) {
    return [
      check('markdown', 'warn', markdown.status ? `The Markdown request returned HTTP ${markdown.status}.` : 'The Markdown request could not be completed.',
        'Check how the server handles Accept: text/markdown.'),
      check('vary', 'skip', 'No successful Markdown response to check.')
    ];
  }
  if (mime(markdown) !== 'text/markdown') {
    const result = htmlMime(markdown)
      ? check('markdown', 'warn', 'The server returned HTML when asked for Markdown.', 'Serve a Markdown representation for Accept: text/markdown if you offer one.')
      : check('markdown', 'warn', 'The Markdown request did not return text/markdown.', 'Set Content-Type to text/markdown on the Markdown response.');
    return [result, check('vary', 'skip', 'No Markdown representation to compare.')];
  }
  const representation = !markdown.body.trim() || htmlBody(markdown)
    ? check('markdown', 'fail', 'The Markdown response is empty or contains an HTML document.', 'Return a nonempty Markdown document.')
    : check('markdown', 'pass', 'The server returned text/markdown when requested.');
  const varies = (page: Page) => page.headers.get('vary')?.split(',').some((value) => ['accept', '*'].includes(value.trim().toLowerCase()));
  const vary = !success(html) || !htmlMime(html)
    ? check('vary', 'skip', 'No successful HTML response to compare.')
    : varies(html) && varies(markdown)
      ? check('vary', 'pass', 'Both representations declare Vary for the Accept header or every request header.')
      : check('vary', 'warn', 'Vary is missing Accept on at least one representation.', 'Set Vary: Accept on the HTML and Markdown responses so caches can keep them separate.');
  return [representation, vary];
}

function resourceIssue(id: string, label: string, page: Page, optional = false): Check | undefined {
  if (missing(page)) return check(id, optional ? 'skip' : 'warn', `${label} was not found.`, optional ? undefined : `Publish ${label} if it applies to this site.`);
  if (!success(page)) {
    const outcome = page.status ? `returned HTTP ${page.status}` : 'could not be fetched';
    return check(id, 'warn', `${label} ${outcome}.`, 'Check the URL and the server response.');
  }
  if (htmlMime(page) || htmlBody(page)) {
    return check(id, 'warn', `${label} returned an HTML page.`, 'Serve the file at its expected path and exclude that path from HTML fallback rules.');
  }
}

function inspectLlms(page: Page): Check {
  const id = 'llms-txt';
  const issue = resourceIssue(id, 'llms.txt', page);
  if (issue) return issue;
  const heading = page.body.trimStart().split(/\r?\n/, 1)[0];
  if (!heading || !/^#\s+\S/.test(heading)) {
    return check(id, 'warn', 'llms.txt does not start with a site name heading.', 'Start the file with a Markdown H1 and summarize the site.');
  }
  if (mime(page) !== 'text/plain') {
    return check(id, 'warn', 'llms.txt is available with a Content-Type other than text/plain.', 'Serve llms.txt as text/plain.');
  }
  return check(id, 'pass', 'llms.txt returned plain text with a site heading.');
}

function sitemapLocations(xml: string): { kind: 'sitemapindex' | 'urlset'; locations: string[] } | undefined {
  const parser = new SaxesParser({ xmlns: true });
  const locations: string[] = [];
  const path: string[] = [];
  let root: string | undefined;
  let namespace: string | undefined;
  let value: string | undefined;
  let entryLocations = 0;
  let valid = true;

  parser.on('error', () => { valid = false; });
  parser.on('doctype', () => { valid = false; });
  parser.on('opentag', (tag) => {
    if (!path.length) {
      root = tag.local;
      namespace = tag.uri;
    }
    path.push(tag.uri === namespace ? tag.local : '');
    const entry = root === 'sitemapindex' ? 'sitemap' : 'url';
    if (path.length === 2 && path[1] === entry) entryLocations = 0;
    if (path.length === 3 && path[1] === entry && path[2] === 'loc') {
      value = '';
      entryLocations++;
    } else if (value !== undefined) valid = false;
  });
  const append = (content: string) => { if (value !== undefined) value += content; };
  parser.on('text', append);
  parser.on('cdata', append);
  parser.on('closetag', () => {
    if (value !== undefined && path.length === 3) {
      locations.push(value.trim());
      value = undefined;
    }
    if (path.length === 2 && path[1] === (root === 'sitemapindex' ? 'sitemap' : 'url') && entryLocations !== 1) {
      valid = false;
    }
    path.pop();
  });
  parser.write(xml).close();
  if (valid && (root === 'urlset' || root === 'sitemapindex') &&
    (namespace === '' || namespace === sitemapNamespace)) {
    return { kind: root, locations };
  }
}

function inspectSitemap(page: Page, auditedUrl: URL, canonical?: URL): Check[] {
  const issue = resourceIssue('sitemap', 'sitemap.xml', page);
  if (issue) return [issue, check('sitemap-membership', 'skip', 'No sitemap to check for page membership.')];
  const data = sitemapLocations(page.body);
  const urls = data?.locations.map((value) => httpUrl(value));
  if (!data || !urls?.length || urls.some((url) => !url || url.hash)) {
    return [
      check('sitemap', 'fail', 'sitemap.xml is invalid or contains no usable locations.', 'Use a sitemap or sitemap index with absolute HTTP(S) loc elements.'),
      check('sitemap-membership', 'skip', 'No valid sitemap to check for page membership.')
    ];
  }
  if (data.kind === 'sitemapindex') {
    return [
      check('sitemap', 'pass', `Sitemap index lists ${urls.length} child sitemap(s).`),
      check('sitemap-membership', 'skip', 'Page membership is not checked for sitemap indexes.')
    ];
  }
  const expectedUrl = canonical ?? auditedUrl;
  const found = urls.some((url) => url?.href === documentUrl(expectedUrl));
  const membership = found
    ? check('sitemap-membership', 'pass', 'The page URL is listed in the sitemap.')
    : check('sitemap-membership', 'warn', 'The page URL is missing from the sitemap.', 'If this page should be indexed, add its canonical URL to the sitemap.');
  return [check('sitemap', 'pass', `Sitemap lists ${urls.length} page location(s).`), membership];
}

function discoveryLinks(page: Page): Map<string, (URL | undefined)[]> {
  const links = new Map<string, (URL | undefined)[]>();
  const header = page.headers.get('link') ?? '';
  const fields = header.matchAll(/(?:^|,)\s*<([^>]*)>((?:\s*;\s*[^=;,\s]+(?:\s*=\s*(?:"(?:[^"\\]|\\.)*"|[^;,\s]+))?)*)/g);
  for (const [, href, parameters] of fields) {
    for (const [, name, quoted, token] of parameters!.matchAll(/;\s*([^=;,\s]+)(?:\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;,\s]+)))?/g)) {
      if (name?.toLowerCase() !== 'rel') continue;
      for (const rel of (quoted ?? token ?? '').toLowerCase().split(/\s+/)) {
        if (['api-catalog', 'service-desc', 'service-doc'].includes(rel)) {
          const targets = links.get(rel) ?? [];
          targets.push(httpUrl(href, page.url));
          links.set(rel, targets);
        }
      }
      break;
    }
  }
  return links;
}

function inspectApiDocument(
  id: string, label: string, page: Page, validate: (value: unknown) => boolean, advertised: boolean,
  expectedMedia: RegExp
): Check {
  const issue = resourceIssue(id, label, page, !advertised);
  if (issue) return issue;
  if (!validate(readJson(page.body))) {
    return check(id, 'fail', `${label} failed basic JSON structure checks.`, 'Check the JSON syntax and required document fields.');
  }
  if (!expectedMedia.test(mime(page))) {
    return check(id, 'warn', `${label} contains JSON but uses an unexpected Content-Type.`, 'Serve the document with its corresponding JSON media type.');
  }
  return check(id, 'pass', `${label} passed basic JSON structure checks.`);
}

function openapiDocument(data: unknown): boolean {
  if (!object(data) || !object(data.info) ||
    typeof data.info.title !== 'string' || !data.info.title.trim() ||
    typeof data.info.version !== 'string' || !data.info.version.trim()) return false;
  if (data.swagger === '2.0') return object(data.paths);
  if (typeof data.openapi !== 'string' || !/^3\.\d+\.\d+(?:[-+][\w.+-]+)?$/.test(data.openapi)) return false;
  return data.openapi.startsWith('3.0.')
    ? object(data.paths)
    : [data.paths, data.components, data.webhooks].some(object);
}

function catalogDocument(data: unknown, base: URL): boolean {
  if (!object(data) || !Array.isArray(data.linkset) || !data.linkset.length) return false;
  const uriReference = (value: unknown) => typeof value === 'string' && !/[\s<>]/u.test(value) && URL.canParse(value, base);
  return data.linkset.every((link) => {
    if (!object(link) || (link.anchor !== undefined && !uriReference(link.anchor))) return false;
    const relations = Object.entries(link).filter(([name]) => name !== 'anchor');
    return relations.length > 0 && relations.every(([, values]) => Array.isArray(values) &&
      values.length > 0 && values.every((value) => object(value) && uriReference(value.href)));
  });
}

function inspectApi(html: Page, openapi: Page, catalog: Page): Check[] {
  const links = discoveryLinks(html);
  const linkCheck = !links.size
    ? check('api-links', 'skip', 'No API discovery relations were advertised in the HTTP Link header.')
    : [...links.values()].some((urls) => urls.includes(undefined))
      ? check('api-links', 'fail', 'An API discovery Link relation has an invalid target.', 'Use a relative or absolute HTTP(S) document URL.')
      : check('api-links', 'pass', `Found API discovery relations ${[...links.keys()].join(', ')}.`);
  const advertised = (rel: string, path: string) => !!links.get(rel)?.some((url) =>
    url?.origin === html.url.origin && url.pathname === path);
  return [
    linkCheck,
    inspectApiDocument('openapi', 'OpenAPI document', openapi, openapiDocument,
      advertised('service-desc', '/openapi.json'), /^application\/(?:json|[\w.+-]+\+json)$/),
    inspectApiDocument('api-catalog', 'API catalog', catalog, (data) => catalogDocument(data, catalog.url),
      advertised('api-catalog', '/.well-known/api-catalog'), /^application\/linkset\+json$/)
  ];
}

export function audit(input: AuditInput): Check[] {
  const { checks, canonical } = inspectHtml(input.html);
  return [
    ...checks,
    ...inspectMarkdown(input.html, input.markdown),
    inspectLlms(input.llms),
    ...inspectSitemap(input.sitemap, input.html.url, canonical),
    ...inspectApi(input.html, input.openapi, input.catalog)
  ];
}
