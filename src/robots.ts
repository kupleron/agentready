import type { Check, Page } from './audit.js';

type Rule = { allow: boolean; value: string; line: number; specificity: number };

const unreserved = /^[a-z0-9._~-]$/i;
const agentToken = /^(?:[a-z0-9_-]+|\*)$/i;
const percentEscape = /%[\da-f]{2}/gi;
const denialHint = 'Verify that this robots.txt rule matches your intended crawler policy.';

// Keep escaped octets distinct from literal ASCII and from the wildcard syntax.
// One character per octet keeps wildcard matches from splitting a percent escape.
function normalizePath(value: string, pattern = false): string {
  const octet = (byte: number) => String.fromCharCode(0xe000 + byte);
  return value.replace(/%[\da-fA-F]{2}|[^!-~]|[*$]/gu, (part, offset: number) => {
    if (part.startsWith('%')) {
      const byte = Number.parseInt(part.slice(1), 16);
      const character = String.fromCharCode(byte);
      return unreserved.test(character) ? character : octet(byte);
    }
    if (part === '*' || part === '$') {
      return pattern && (part === '*' || offset === value.length - 1)
        ? part
        : octet(part.charCodeAt(0));
    }
    return encodeURIComponent(part.replace(/[\ud800-\udfff]/u, '\ufffd')).replace(percentEscape,
      (encoded) => octet(Number.parseInt(encoded.slice(1), 16)));
  });
}

function matches(path: string, pattern: string): boolean {
  const endAnchored = pattern.endsWith('$');
  if (endAnchored) pattern = pattern.slice(0, -1);
  if (!pattern.includes('*')) return endAnchored ? path === pattern : path.startsWith(pattern);

  const parts = pattern.split('*');
  const prefix = parts[0];
  const suffix = endAnchored ? parts.pop()! : '';
  if (!path.startsWith(prefix) || !path.endsWith(suffix)) return false;

  // Match each literal at its earliest available position. A later match can
  // only leave fewer positions for subsequent literals and the anchored suffix.
  let offset = prefix.length;
  const end = path.length - suffix.length;
  for (let i = 1; i < parts.length; i++) {
    if (!parts[i]) continue;
    const next = path.indexOf(parts[i], offset);
    if (next < 0) return false;
    offset = next + parts[i].length;
    if (offset > end) return false;
  }
  return offset <= end;
}

function preferRule(best: Rule | undefined, candidate: Rule): Rule {
  return !best || candidate.specificity > best.specificity ||
    (candidate.specificity === best.specificity && candidate.allow && !best.allow)
    ? candidate : best;
}

function matchingRules(body: string, path: string, targets: Set<string>): Map<string, Rule | undefined> {
  const rules = new Map<string, Rule | undefined>();
  const agents = new Set<string>();
  let hasRules = false;
  let best: Rule | undefined;

  function endGroup() {
    for (const agent of agents) {
      const previous = rules.get(agent);
      rules.set(agent, best ? preferRule(previous, best) : previous);
    }
    agents.clear();
    hasRules = false;
    best = undefined;
  }

  for (const [index, raw] of body.split(/\r\n|[\r\n]/).entries()) {
    const line = raw.split('#', 1)[0];
    const separator = line.indexOf(':');
    if (separator < 0) continue;
    const directive = line.slice(0, separator).trim().toLowerCase();
    const value = line.slice(separator + 1).trim();
    if (directive === 'user-agent') {
      if (!agentToken.test(value)) continue;
      if (hasRules) endGroup();
      const agent = value.toLowerCase();
      if (targets.has(agent)) agents.add(agent);
    } else if (directive === 'allow' || directive === 'disallow') {
      if (value && (!value.startsWith('/') || /[\x00-\x20\x7f]/.test(value))) continue;
      hasRules = true;
      if (!value || !agents.size) continue;
      const pattern = normalizePath(value, true);
      // Use the normalized pattern's byte length in its percent-encoded form.
      const specificity = pattern.length + 2 * (pattern.match(/[\ue000-\ue0ff]/g)?.length ?? 0);
      if (best && specificity < best.specificity) continue;
      if (matches(path, pattern)) best = preferRule(best, { allow: directive === 'allow', value, line: index + 1, specificity });
    }
  }
  endGroup();
  return rules;
}

function evidence(rule: Rule): string {
  const value = rule.value.slice(0, 160).replace(/[\ud800-\udbff]$/u, '');
  return `${rule.allow ? 'Allow' : 'Disallow'}: ${value}${rule.value.length > 160 ? '…' : ''} (line ${rule.line})`;
}

export function inspectRobots(page: Page, url: URL, crawlers: string[]): Check[] {
  const crawlerIds = crawlers.map((crawler) => crawler.toLowerCase());
  const checks = (status: Check['status'], message: (crawler: string) => string, hint?: string): Check[] =>
    crawlers.map((crawler, index) => ({ id: 'robots-' + crawlerIds[index], status, message: message(crawler), ...(hint ? { hint } : {}) }));
  const query = url.search || (url.href.split('#', 1)[0].endsWith('?') ? '?' : '');
  const path = normalizePath(url.pathname + query);

  if (path === '/robots.txt') return checks('pass', (crawler) => `${crawler} is implicitly allowed to access /robots.txt.`);
  if (page.status === 404 || page.status === 410) {
    return checks('pass', (crawler) => `No robots.txt was found (HTTP ${page.status}). No rules were found for ${crawler}.`);
  }
  if (page.status < 200 || page.status >= 300 || page.status === 206) {
    const reason = page.status ? `returned HTTP ${page.status}` : 'could not be fetched';
    return checks('warn', (crawler) => `Crawler access for ${crawler} is unknown because robots.txt ${reason}.`,
      'Check that /robots.txt returns its complete contents or a 404 if you have no file.');
  }
  const mime = page.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
  if (mime === 'text/html' || mime === 'application/xhtml+xml' || /^\s*<[!/?a-z]/i.test(page.body)) {
    return checks('warn', (crawler) => `Crawler access for ${crawler} is unknown because robots.txt returned HTML.`,
      'Serve the file at /robots.txt and exclude the path from HTML fallback rules.');
  }

  const rules = matchingRules(page.body, path, new Set([...crawlerIds, '*']));
  return crawlers.map((crawler, index) => {
    const agent = crawlerIds[index];
    const id = 'robots-' + agent;
    const rule = rules.has(agent) ? rules.get(agent) : rules.get('*');
    if (!rule) return { id, status: 'pass', message: `No robots.txt rule disallows the audited URL for ${crawler}.` };
    if (rule.allow) return { id, status: 'pass', message: `robots.txt allows ${crawler} on the audited URL via ${evidence(rule)}.` };
    return { id, status: 'warn', message: `robots.txt disallows ${crawler} on the audited URL via ${evidence(rule)}.`, hint: denialHint };
  });
}
