import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderSafeMarkdown } from '../src/lib/snapshot-loader.ts';

test('renders fenced code blocks with Shiki syntax highlighting and falls back on unknown languages', async () => {
  const md = [
    '```ts',
    'const answer: number = 42;',
    '```',
    '',
    '```unknown-lang-xyz',
    'plain fallback block',
    '```',
  ].join('\n');

  const { html } = await renderSafeMarkdown(md);
  assert.match(html, /<pre class="shiki\b/);
  assert.match(html, /<span style="color:#[0-9a-fA-F]{3,8}"/);
  assert.match(html, /const/);
  assert.match(html, /plain fallback block/);
});

test('generates deterministic heading IDs and metadata for English, duplicate, and Chinese headings', async () => {
  const md = [
    '## Getting Started',
    '### `Config` Options',
    '## Getting Started',
    '## 中文标题测试',
  ].join('\n\n');

  const { html, headings } = await renderSafeMarkdown(md);
  assert.deepEqual(headings, [
    { depth: 2, slug: 'getting-started', text: 'Getting Started' },
    { depth: 3, slug: 'config-options', text: 'Config Options' },
    { depth: 2, slug: 'getting-started-1', text: 'Getting Started' },
    { depth: 2, slug: '中文标题测试', text: '中文标题测试' },
  ]);
  assert.match(html, /<h2 id="getting-started">Getting Started<\/h2>/);
  assert.match(html, /<h3 id="config-options"><code>Config<\/code> Options<\/h3>/);
  assert.match(html, /<h2 id="getting-started-1">Getting Started<\/h2>/);
  assert.match(html, /<h2 id="中文标题测试">中文标题测试<\/h2>/);
});

test('keeps disabled GFM task checkboxes while stripping non-checkbox inputs', async () => {
  const md = [
    '- [x] Done item',
    '- [ ] Todo item',
    '',
    '<input type="text" value="hacked" />',
  ].join('\n');

  const { html } = await renderSafeMarkdown(md);
  assert.match(html, /<input type="checkbox" disabled="disabled" checked="checked" ?\/>/);
  assert.match(html, /<input type="checkbox" disabled="disabled" ?\/>/);
  assert.doesNotMatch(html, /type="text"/);
});

test('strips XSS scripts, event handlers, dangerous URLs, and arbitrary inline styles', async () => {
  const md = [
    '<script>alert("xss")</script>',
    '<img src="https://cdn.kvxin.top/blog/ok.png" onerror="alert(1)" />',
    '<img src="//evil.example/track.png" alt="bad" />',
    '[click](javascript:alert(1))',
    '<span style="position:fixed;inset:0;color:#123456">styled</span>',
  ].join('\n\n');

  const { html } = await renderSafeMarkdown(md);
  assert.doesNotMatch(html, /<script/i);
  assert.doesNotMatch(html, /onerror/i);
  assert.doesNotMatch(html, /javascript:/i);
  assert.doesNotMatch(html, /evil\.example/);
  assert.doesNotMatch(html, /position:\s*fixed/i);
  assert.match(html, /https:\/\/cdn\.kvxin\.top\/blog\/ok\.png/);
  assert.match(html, /color:#123456/);
});
