import { readFileSync } from 'node:fs';
import type { Loader } from 'astro/loaders';
import GithubSlugger from 'github-slugger';
import { Marked, type Token, type Tokens } from 'marked';
import sanitizeHtml from 'sanitize-html';
import { codeToHtml } from 'shiki';

export type SnapshotHeading = {
  depth: number;
  slug: string;
  text: string;
};

type CodeTokenWithHtml = Tokens.Code & { __shikiHtml?: string };

function extractPlainText(tokens: Token[] | undefined): string {
  if (!tokens?.length) return '';
  return tokens
    .map((token) => {
      if ('tokens' in token && Array.isArray(token.tokens) && token.tokens.length > 0) {
        return extractPlainText(token.tokens);
      }
      if ('text' in token && typeof token.text === 'string') {
        return token.text;
      }
      return '';
    })
    .join('')
    .trim();
}

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

async function highlightFence(code: string, lang?: string): Promise<string> {
  const normalized = (lang ?? '').trim().split(/\s+/)[0]?.toLowerCase() || 'text';
  try {
    return await codeToHtml(code, { lang: normalized, theme: 'github-dark' });
  } catch {
    return await codeToHtml(code, { lang: 'text', theme: 'github-dark' });
  }
}

export async function renderSafeMarkdown(markdown: string): Promise<{ html: string; headings: SnapshotHeading[] }> {
  const slugger = new GithubSlugger();
  const headings: SnapshotHeading[] = [];

  const parser = new Marked({ gfm: true, async: true });
  parser.use({
    async: true,
    async walkTokens(token) {
      if (token.type === 'code') {
        const codeToken = token as CodeTokenWithHtml;
        codeToken.__shikiHtml = await highlightFence(codeToken.text, codeToken.lang);
      }
    },
    renderer: {
      code(token) {
        return (token as CodeTokenWithHtml).__shikiHtml ?? '';
      },
      heading({ tokens, depth }) {
        const inlineHtml = this.parser.parseInline(tokens);
        const text = extractPlainText(tokens);
        const slug = slugger.slug(text || `section-${headings.length + 1}`);
        headings.push({ depth, slug, text });
        return `<h${depth} id="${escapeAttr(slug)}">${inlineHtml}</h${depth}>\n`;
      },
    },
  });

  const rawHtml = await parser.parse(markdown);
  const html = sanitizeHtml(rawHtml, {
    allowedTags: [...sanitizeHtml.defaults.allowedTags, 'img', 'del', 'input', 'span'],
    allowedAttributes: {
      ...sanitizeHtml.defaults.allowedAttributes,
      h1: ['id'],
      h2: ['id'],
      h3: ['id'],
      h4: ['id'],
      h5: ['id'],
      h6: ['id'],
      img: ['src', 'alt', 'title', 'loading', 'decoding'],
      code: ['class'],
      pre: ['class', 'tabindex'],
      span: ['class', 'style'],
      li: ['class'],
      input: ['type', 'checked', 'disabled'],
    },
    allowedStyles: {
      span: {
        color: [/^#[0-9a-fA-F]{3,8}$/],
        'font-style': [/^(italic|normal)$/],
        'font-weight': [/^(bold|[1-9]00)$/],
      },
    },
    transformTags: {
      input: (_tagName, attribs) => {
        if (attribs.type === 'checkbox') {
          return {
            tagName: 'input',
            attribs: {
              type: 'checkbox',
              disabled: 'disabled',
              ...(attribs.checked !== undefined ? { checked: 'checked' } : {}),
            },
          };
        }
        return { tagName: 'span', attribs: {} };
      },
    },
    allowedSchemes: ['http', 'https', 'mailto'],
    allowedSchemesByTag: { img: ['http', 'https'] },
    allowProtocolRelative: false,
  });

  return { html, headings };
}

export function snapshotLoader(collection: 'blog' | 'moments'): Loader {
  return {
    name: `database-snapshot-${collection}`,
    async load({ store, parseData }) {
      const snapshot = JSON.parse(readFileSync(process.env.BLOG_CONTENT_SNAPSHOT!, 'utf8'));
      store.clear();
      for (const entry of snapshot[collection]) {
        const data = await parseData({ id: entry.id, data: entry.data });
        // CMS content is Markdown data. Never execute MDX, imports or raw HTML.
        const { html, headings } = await renderSafeMarkdown(entry.body);
        store.set({ id: entry.id, data, body: entry.body, rendered: { html, metadata: { headings } } });
      }
    },
  };
}
