import { defaultTreeAdapter as tree, parse, type DefaultTreeAdapterTypes as Tree } from 'parse5';

type Page = { html: string; url: URL };
type BlockLink = { label: Tree.Element; url: URL };

const omittedTags = new Set([
  'button', 'canvas', 'form', 'iframe', 'input', 'nav', 'noscript', 'script',
  'select', 'style', 'svg', 'template', 'textarea',
]);
const containerTags = new Set([
  'address', 'article', 'aside', 'body', 'dd', 'details', 'dialog', 'div', 'dl',
  'dt', 'figcaption', 'figure', 'footer', 'header', 'hgroup', 'li', 'main',
  'section', 'summary', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr',
]);
const blockTags = new Set([...containerTags, 'blockquote', 'hr', 'ol', 'p', 'pre', 'ul']);
const listTags = new Set(['ul', 'ol']);
const emphasisMarkers: Record<string, string> = {
  b: '**', strong: '**', em: '*', i: '*', s: '~~', del: '~~',
};
const heading = /^h([1-6])$/;
const spaces = /[\t\n\f\r ]+/g;
const maximumDepth = 256;

function children(node: Tree.Node): Tree.ChildNode[] {
  return 'childNodes' in node ? node.childNodes : [];
}

function attribute(node: Tree.Element, name: string): string | undefined {
  return node.attrs.find((entry) => entry.name === name)?.value;
}

function isOmitted(node: Tree.Element): boolean {
  return omittedTags.has(node.tagName) || attribute(node, 'hidden') !== undefined
    || attribute(node, 'aria-hidden')?.trim().toLowerCase() === 'true';
}

function* visibleElements(root: Tree.Node): Iterable<Tree.Element> {
  const pending = [root];
  while (pending.length > 0) {
    const node = pending.pop()!;
    if (tree.isElementNode(node)) {
      if (isOmitted(node)) continue;
      yield node;
    }
    for (const child of children(node).slice().reverse()) pending.push(child);
  }
}

function plainText(root: Tree.Node): string {
  const parts: string[] = [];
  const pending = [root];
  while (pending.length > 0) {
    const node = pending.pop()!;
    if (tree.isTextNode(node)) {
      parts.push(node.value);
    } else if (!tree.isElementNode(node) || !isOmitted(node)) {
      if (tree.isElementNode(node) && node.tagName === 'br') {
        parts.push('\n');
      } else {
        for (const child of children(node).slice().reverse()) pending.push(child);
      }
    }
  }
  return parts.join('');
}

function oneLine(text: string): string {
  return text.replace(spaces, ' ').trim();
}

function escapeMarkdown(text: string): string {
  return text.replace(/&(?=(?:#[\da-fx]+|\w+);)/gi, '&amp;')
    .replace(/[\\\x60*_[\]<>#~]/g, '\\$&');
}

function safeUrl(value: string | undefined, base: URL): URL | undefined {
  if (!value?.trim()) return undefined;
  const url = URL.canParse(value, base) ? new URL(value, base) : null;
  if (!url || !['http:', 'https:', 'mailto:', 'tel:'].includes(url.protocol)) return undefined;
  if (url.username || url.password) return undefined;
  return url;
}

function destination(url: URL): string {
  return url.href.replace(/[()<>\s\\]/gu, (char) => {
    if (char === '(') return '%28';
    if (char === ')') return '%29';
    return encodeURIComponent(char);
  });
}

function getPage(html: string) {
  const elements = [...visibleElements(parse(html))];
  const head = elements.find((node) => node.tagName === 'head');
  const metadata = head ? [...visibleElements(head)] : [];
  const title = metadata.find((node) => node.tagName === 'title');
  const description = metadata.find((node) => node.tagName === 'meta'
    && attribute(node, 'name')?.trim().toLowerCase() === 'description');
  const base = metadata.find((node) => node.tagName === 'base' && attribute(node, 'href') !== undefined);
  const content = elements.find((node) => node.tagName === 'main')
    ?? elements.find((node) => node.tagName === 'article')
    ?? elements.find((node) => node.tagName === 'body');
  const contentElements = content ? [...visibleElements(content)] : [];
  const firstHeading = contentElements.find((node) => node.tagName === 'h1');
  return {
    title: (title && oneLine(plainText(title))) || (firstHeading && oneLine(plainText(firstHeading))),
    description: oneLine((description && attribute(description, 'content')) ?? ''),
    base: base && attribute(base, 'href'),
    content,
    hasHeading: contentElements.some((node) => heading.test(node.tagName)),
  };
}

function backticks(text: string, minimum = 1): string {
  let length = minimum;
  for (const run of text.matchAll(/\x60+/g)) length = Math.max(length, run[0].length + 1);
  return '\x60'.repeat(length);
}

function checkDepth(depth: number): void {
  if (depth > maximumDepth) throw new Error('HTML exceeds the supported nesting depth of 256 elements.');
}

function renderContent(root: Tree.Element, base: URL): string {
  function linkLabel(label: string, url: URL): string {
    return '[' + label + '](' + destination(url) + ')';
  }

  function inline(node: Tree.Node, depth: number): string {
    checkDepth(depth);
    if (tree.isTextNode(node)) return escapeMarkdown(node.value.replace(spaces, ' '));
    if (!tree.isElementNode(node) || isOmitted(node)) return '';
    const tag = node.tagName;

    if (tag === 'br') return '  \n';
    if (tag === 'code') {
      const code = plainText(node).replace(/\n/g, ' ');
      if (!code) return '';
      const fence = backticks(code);
      const padding = /^(?: |\x60)|(?: |\x60)$/.test(code) && code.trim() ? ' ' : '';
      return fence + padding + code + padding + fence;
    }
    if (tag === 'img') {
      const label = escapeMarkdown(oneLine(attribute(node, 'alt') ?? ''));
      const url = safeUrl(attribute(node, 'src'), base);
      return label && url ? '![' + label + '](' + destination(url) + ')' : label;
    }
    const content = node.childNodes.map((child) => inline(child, depth + 1)).join('');
    if (!content.trim()) return content;
    if (Object.hasOwn(emphasisMarkers, tag)) {
      const marker = emphasisMarkers[tag];
      return content.replace(/^(\s*)([\s\S]*?\S)(\s*)$/, '$1' + marker + '$2' + marker + '$3');
    }
    if (tag === 'a') {
      const url = safeUrl(attribute(node, 'href'), base);
      return url ? content.replace(/^(\s*)([\s\S]*?\S)(\s*)$/, (_, before, label, after) =>
        before + linkLabel(oneLine(label), url) + after) : content;
    }
    return content;
  }

  function blocks(nodes: Tree.ChildNode[], depth: number, blockLink?: BlockLink): string {
    checkDepth(depth);
    const parts: string[] = [];
    let paragraph = '';
    function flush(): void {
      const text = paragraph.trim();
      if (text) {
        const escaped = text.replace(/^([#+>=-])(?=\s|$)/gm, '\\$1')
          .replace(/^(\d{1,9})([.)])(?=\s|$)/gm, '$1\\$2')
          .replace(/^(-{3,}|={3,})$/gm, '\\$1');
        parts.push(escaped);
      }
      paragraph = '';
    }
    for (const node of nodes) {
      if (tree.isElementNode(node) && isOmitted(node)) continue;
      if (tree.isElementNode(node) && (blockTags.has(node.tagName) || heading.test(node.tagName))) {
        flush();
        const rendered = block(node, depth, blockLink);
        if (rendered) parts.push(rendered);
        continue;
      }
      if (tree.isElementNode(node) && node.tagName === 'a') {
        const descendants = [...visibleElements(node)];
        const label = descendants.find((child) => heading.test(child.tagName))
          ?? descendants.find((child) => child.tagName === 'p');
        if (label) {
          flush();
          const url = safeUrl(attribute(node, 'href'), base);
          const rendered = blocks(node.childNodes, depth + 1, url ? { label, url } : undefined);
          if (rendered) parts.push(rendered);
          continue;
        }
      }
      paragraph += inline(node, depth);
    }
    flush();
    return parts.join('\n\n');
  }

  function list(node: Tree.Element, depth: number, blockLink?: BlockLink): string {
    const items = node.childNodes.filter((child): child is Tree.Element =>
      tree.isElementNode(child) && child.tagName === 'li' && !isOmitted(child));
    const start = attribute(node, 'start');
    const numbered = node.tagName === 'ol';
    let ordinal = start && /^\d{1,9}$/.test(start) ? Number(start) : 1;
    return items.map((item) => {
      const marker = numbered ? (ordinal++) + '. ' : '- ';
      const indentation = ' '.repeat(marker.length);
      const output = blocks(item.childNodes, depth + 1, blockLink);
      if (!output) return '';
      const nestedFirst = item.childNodes.find((child) => tree.isElementNode(child)
        || (tree.isTextNode(child) && child.value.trim()));
      const startsWithList = nestedFirst && tree.isElementNode(nestedFirst) && listTags.has(nestedFirst.tagName);
      return (startsWithList ? marker.trimEnd() + '\n' + indentation : marker) + output
        .replace(/\n([^\n])/g, '\n' + indentation + '$1');
    }).filter(Boolean).join('\n');
  }

  function block(node: Tree.Element, depth: number, blockLink?: BlockLink): string {
    const tag = node.tagName;
    const headingLevel = heading.exec(tag)?.[1];
    if (headingLevel) {
      let title = oneLine(inline(node, depth));
      if (title && blockLink?.label === node) title = linkLabel(title, blockLink.url);
      return title ? '#'.repeat(Number(headingLevel)) + ' ' + title : '';
    }
    if (tag === 'hr') return '---';
    if (tag === 'pre') {
      const text = plainText(node);
      const fence = backticks(text, 3);
      const code = node.childNodes.find((child): child is Tree.Element =>
        tree.isElementNode(child) && child.tagName === 'code');
      const language = code && attribute(code, 'class')?.match(/(?:^|\s)language-([\w+#.-]+)/)?.[1];
      return fence + (language ?? '') + '\n' + text + (text.endsWith('\n') ? '' : '\n') + fence;
    }
    if (listTags.has(tag)) return list(node, depth, blockLink);
    const content = blocks(node.childNodes, depth + 1, blockLink);
    if (content && blockLink?.label === node) return linkLabel(oneLine(content), blockLink.url);
    if (tag === 'blockquote' && content) {
      return content.split('\n').map((line) => line ? '> ' + line : '>').join('\n');
    }
    return content;
  }

  return blocks(root.childNodes, 0);
}

export function renderMarkdown(html: string, url: URL): string {
  const { title, base, content, hasHeading } = getPage(html);
  const resolvedBase = safeUrl(base, url);
  const linkBase = resolvedBase && ['http:', 'https:'].includes(resolvedBase.protocol) ? resolvedBase : url;
  const body = content ? renderContent(content, linkBase) : '';
  const titleHeading = !hasHeading && title ? '# ' + escapeMarkdown(title) : '';
  const output = [titleHeading, body].filter(Boolean).join('\n\n');
  return output ? output + '\n' : '';
}

export function renderLlms(pages: Page[]): string {
  if (pages.length === 0) throw new Error('At least one HTML page is required to generate llms.txt.');
  const uniquePages = new Map<string, Page>();
  for (const page of pages) {
    if (!['http:', 'https:'].includes(page.url.protocol) || page.url.username || page.url.password) {
      throw new Error('llms.txt entries require HTTP or HTTPS page URLs without credentials.');
    }
    if (!uniquePages.has(page.url.href)) uniquePages.set(page.url.href, page);
  }
  const metadata = [...uniquePages.values()].map(({ html, url }) => {
    const { title, description } = getPage(html);
    return { title, description, url };
  });
  const first = metadata[0];
  const sections = ['# ' + escapeMarkdown(first.title || first.url.hostname)];
  if (first.description) sections.push('> ' + escapeMarkdown(first.description));
  sections.push('## Pages', metadata.map(({ title, description, url }) => {
    const link = '[' + escapeMarkdown(title || url.pathname) + '](' + destination(url) + ')';
    return '- ' + link + (description ? ': ' + escapeMarkdown(description) : '');
  }).join('\n'));
  return sections.join('\n\n') + '\n';
}
