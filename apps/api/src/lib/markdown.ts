import GithubSlugger from 'github-slugger';
import hljs from 'highlight.js/lib/common';
import { Marked, type Token, type Tokens } from 'marked';
import sanitizeHtml from 'sanitize-html';
import type { SnapshotHeading } from '@blog/contracts';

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

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function highlightCode(code: string, lang?: string): string {
  const normalized = (lang ?? '').trim().split(/\s+/)[0]?.toLowerCase() ?? '';
  if (normalized && hljs.getLanguage(normalized)) {
    const highlighted = hljs.highlight(code, { language: normalized, ignoreIllegals: true }).value;
    return `<pre class="hljs" tabindex="0"><code class="language-${escapeHtml(normalized)}">${highlighted}</code></pre>\n`;
  }
  const safeCode = escapeHtml(code);
  const langClass = normalized && /^[a-z0-9_-]+$/.test(normalized) ? `language-${normalized}` : 'language-text';
  return `<pre class="hljs" tabindex="0"><code class="${langClass}">${safeCode}</code></pre>\n`;
}

export function renderSafeMarkdown(markdown: string): { html: string; headings: SnapshotHeading[] } {
  const slugger = new GithubSlugger();
  const headings: SnapshotHeading[] = [];

  const parser = new Marked({ gfm: true, async: false });
  parser.use({
    renderer: {
      code(token: Tokens.Code) {
        return highlightCode(token.text, token.lang);
      },
      heading({ tokens, depth }: Tokens.Heading) {
        const inlineHtml = this.parser.parseInline(tokens) as string;
        const text = extractPlainText(tokens);
        const slug = slugger.slug(text || `section-${headings.length + 1}`);
        headings.push({ depth, slug, text });
        return `<h${depth} id="${escapeHtml(slug)}">${inlineHtml}</h${depth}>\n`;
      },
    },
  });

  const rawHtml = parser.parse(markdown) as string;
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
      span: ['class'],
      li: ['class'],
      input: ['type', 'checked', 'disabled'],
    },
    allowedClasses: {
      pre: ['hljs'],
      code: [/^language-[a-z0-9_-]+$/],
      span: [/^hljs-[a-z0-9_-]+$/],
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

// Protect fenced code, inline code and link/image destinations during AI translation.
export function protectMarkdown(fields: Record<string, unknown>, nonce: string) {
  const saved = new Map<string, string>();
  const protect = (value: string) =>
    value.replace(
      /(^[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?^[ \t]*\2[ \t]*$)|(`+)([^`\n]*?)\3|(!?\[[^\]\n]*\]\()([^\s)]+)(?=[\s)])/gm,
      (match, _fence, _marker, _inline, _text, link, url) => {
        const text = link ? url : match;
        const token = `__BLOG_${nonce}_${saved.size}__`;
        saved.set(token, text);
        return link ? link + token : token;
      },
    );

  const prepared: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    prepared[key] =
      typeof value === 'string'
        ? protect(value)
        : Array.isArray(value)
          ? value.map((item) => (typeof item === 'string' ? protect(item) : item))
          : value;
  }

  return {
    prepared,
    restore(result: Record<string, unknown>) {
      const flat = JSON.stringify(result);
      for (const token of saved.keys()) {
        if (flat.split(token).length - 1 !== 1) {
          throw new Error('翻译结果丢失或重复代码/链接标记，请重试');
        }
      }
      const restore = (value: string) => {
        let output = value;
        for (const [token, text] of saved) {
          output = output.replace(token, () => text);
        }
        return output;
      };
      return Object.fromEntries(
        Object.entries(result).map(([key, value]) => [
          key,
          typeof value === 'string'
            ? restore(value)
            : Array.isArray(value)
              ? value.map((item) => (typeof item === 'string' ? restore(item) : item))
              : value,
        ]),
      );
    },
  };
}
