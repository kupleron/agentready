import { Marked } from 'marked';
import { defaultTreeAdapter as tree, parseFragment, type DefaultTreeAdapterTypes as Tree } from 'parse5';
import type { Check, Page } from './audit.js';
import { renderMarkdown } from './generate.js';

export type Comparison = {
  htmlTokens: number;
  markdownTokens: number;
  savingsPercent: number;
  contentCoverage: number | null;
  headingCoverage: number | null;
  linkCoverage: number | null;
  missingHeadings: string[];
  missingLinks: string[];
};

type DocumentContent = {
  words: Map<string, number>;
  headings: Map<string, string>;
  links: Set<string>;
};

const maximumLength = 256 * 1024;
const maximumExamples = 5;
const segmenter = new Intl.Segmenter('und', { granularity: 'word' });
const omittedTags = new Set([
  'button', 'canvas', 'form', 'iframe', 'input', 'nav', 'noscript', 'script',
  'select', 'style', 'svg', 'template', 'textarea',
]);
const blockTags = new Set([
  'article', 'aside', 'blockquote', 'br', 'dd', 'details', 'div', 'dl', 'dt',
  'figcaption', 'figure', 'footer', 'header', 'hr', 'li', 'main', 'ol', 'p',
  'pre', 'section', 'summary', 'table', 'td', 'th', 'tr', 'ul',
]);
const headingTag = /^h[1-6]$/;
const markdownParser = new Marked({
  tokenizer: {
    // We only need the text and links in cells. Parsing sparse tables can create
    // a rectangular array much larger than the source.
    table() { return undefined; },
  },
});
const exporterParser = new Marked({
  tokenizer: {
    table() { return undefined; },
    // A URL that appeared as plain text in HTML should stay plain text here.
    url() { return undefined; },
  },
});

function usable(page: Page, types: string[]): boolean {
  const type = page.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
  return page.status >= 200 && page.status < 300 && page.status !== 204 &&
    !!type && types.includes(type) && !!page.body.trim();
}

function tokens(text: string): number {
  let characters = 0;
  for (const _ of text) characters++;
  return Math.ceil(characters / 4);
}

function normalized(text: string): string {
  return text.normalize('NFKC').toLowerCase();
}

function linkTarget(href: string | undefined, base: URL): string | undefined {
  if (!href?.trim() || !URL.canParse(href, base)) return undefined;
  const url = new URL(href, base);
  if (!['http:', 'https:', 'mailto:', 'tel:'].includes(url.protocol) || url.username || url.password) return undefined;
  return url.href.replace(/%[a-f\d]{2}/gi, (escape) => {
    const character = String.fromCharCode(parseInt(escape.slice(1), 16));
    return /^[a-z\d._~-]$/i.test(character) ? character : escape.toUpperCase();
  });
}

function extract(source: string, base: URL, parser: Marked): DocumentContent {
  // The rendered HTML stays in memory. parse5 interprets markup without
  // running scripts, applying CSS, or requesting resources.
  const document = parseFragment(parser.parser(parser.lexer(source)));
  const headings = new Map<string, string>();
  const links = new Set<string>();
  const parts: string[] = [];
  const pending: (Tree.Node | { headingStart: number } | null)[] = [document];
  while (pending.length > 0) {
    const node = pending.pop();
    if (!node) {
      parts.push(' ');
    } else if ('headingStart' in node) {
      const text = parts.slice(node.headingStart).join('').replace(/\s+/gu, ' ').trim();
      if (text) headings.set(normalized(text), text);
    } else if (tree.isTextNode(node)) {
      parts.push(node.value);
    } else if (tree.isElementNode(node)) {
      const attribute = (name: string) => node.attrs.find((entry) => entry.name === name)?.value;
      if (omittedTags.has(node.tagName) || attribute('hidden') !== undefined ||
        attribute('aria-hidden')?.trim().toLowerCase() === 'true') continue;
      const isHeading = headingTag.test(node.tagName);
      if (isHeading || blockTags.has(node.tagName)) {
        parts.push(' ');
        pending.push(null);
      }
      if (isHeading) pending.push({ headingStart: parts.length });
      if (node.tagName === 'a') {
        const target = linkTarget(attribute('href'), base);
        if (target) links.add(target);
      } else if (node.tagName === 'img') {
        parts.push(attribute('alt') ?? '');
      }
      for (let i = node.childNodes.length - 1; i >= 0; i--) pending.push(node.childNodes[i]);
    } else if ('childNodes' in node) {
      for (let i = node.childNodes.length - 1; i >= 0; i--) pending.push(node.childNodes[i]);
    }
  }
  const words = new Map<string, number>();
  for (const part of segmenter.segment(normalized(parts.join('')))) {
    if (part.isWordLike) words.set(part.segment, (words.get(part.segment) ?? 0) + 1);
  }
  return { words, headings, links };
}

function percent(portion: number, total: number): number {
  return Math.round(1000 * portion / total) / 10 || 0;
}

function missingCoverage<T>(
  expected: Map<string, T> | Set<string>, actual: Map<string, T> | Set<string>, label: (key: string) => string,
) {
  const examples: string[] = [];
  let missing = 0;
  for (const key of expected.keys()) {
    if (actual.has(key)) continue;
    missing++;
    if (examples.length < maximumExamples) {
      const text = label(key);
      const excerpt = /^.{0,160}/su.exec(text)![0];
      examples.push(excerpt.length < text.length ? excerpt + '…' : excerpt);
    }
  }
  return { missing, examples, coverage: expected.size ? percent(expected.size - missing, expected.size) : null };
}

function skip(message: string, comparison?: Comparison): { checks: Check[]; comparison?: Comparison } {
  return { checks: [{ id: 'content-parity', status: 'skip', message }], ...(comparison ? { comparison } : {}) };
}

export function compareContent(html: Page, markdown: Page): { checks: Check[]; comparison?: Comparison } {
  if (!usable(html, ['text/html', 'application/xhtml+xml']) || !usable(markdown, ['text/markdown']) ||
    /^\s*(?:<!doctype\s+html\b|<html\b|<head\b|<body\b)/i.test(markdown.body)) {
    return skip('Comparable HTML and Markdown responses are unavailable.');
  }

  const htmlTokens = tokens(html.body);
  const markdownTokens = tokens(markdown.body);
  const comparison: Comparison = {
    htmlTokens,
    markdownTokens,
    savingsPercent: percent(htmlTokens - markdownTokens, htmlTokens),
    contentCoverage: null,
    headingCoverage: null,
    linkCoverage: null,
    missingHeadings: [],
    missingLinks: [],
  };
  const tooLarge = 'Content parity was skipped because one document exceeds 256 Ki UTF-16 code units.';
  if (markdown.body.length > maximumLength) return skip(tooLarge, comparison);

  let expected: DocumentContent;
  let actual: DocumentContent;
  try {
    const exported = renderMarkdown(html.body, html.url);
    if (exported.length > maximumLength) return skip(tooLarge, comparison);
    expected = extract(exported, html.url, exporterParser);
    actual = extract(markdown.body, markdown.url, markdownParser);
  } catch {
    return skip('Content parity could not be calculated for these documents.', comparison);
  }
  if (!expected.words.size && !expected.headings.size && !expected.links.size) {
    return skip('The HTML page has no readable content to compare.', comparison);
  }

  let matchingWords = 0;
  let expectedWords = 0;
  // A changed price or version can be significant even on a page with high word coverage.
  const missingNumbers: string[] = [];
  for (const [word, count] of expected.words) {
    expectedWords += count;
    matchingWords += Math.min(count, actual.words.get(word) ?? 0);
    if (missingNumbers.length < maximumExamples && word.length <= 40 &&
      /\p{Nd}/u.test(word) && !actual.words.has(word)) missingNumbers.push(word);
  }
  const headings = missingCoverage(expected.headings, actual.headings, (key) => expected.headings.get(key)!);
  const links = missingCoverage(expected.links, actual.links, (key) => key);
  comparison.contentCoverage = expectedWords ? percent(matchingWords, expectedWords) : null;
  comparison.headingCoverage = headings.coverage;
  comparison.linkCoverage = links.coverage;
  comparison.missingHeadings = headings.examples;
  comparison.missingLinks = links.examples;

  const findings: string[] = [];
  if (expectedWords && matchingWords / expectedWords < 0.9) findings.push(`${comparison.contentCoverage}% word coverage`);
  if (headings.missing) findings.push(`${headings.missing} missing heading${headings.missing === 1 ? '' : 's'}`);
  if (links.missing) findings.push(`${links.missing} missing link${links.missing === 1 ? '' : 's'}`);
  if (missingNumbers.length) findings.push('missing values such as ' + missingNumbers.join(', '));
  const check: Check = findings.length
    ? {
      id: 'content-parity',
      status: 'warn',
      message: `Markdown has ${findings.join(', ')} compared with the extracted HTML content.`,
      hint: 'Review the served Markdown and restore any important content it leaves out.',
    }
    : { id: 'content-parity', status: 'pass', message: 'Markdown meets the word, heading, and link coverage checks.' };
  return { checks: [check], comparison };
}
