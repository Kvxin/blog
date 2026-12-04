import assert from 'node:assert/strict';
import test from 'node:test';
import { apiApp } from '../src/index.js';
import {
  TEST_ADMIN_EMAIL,
  TEST_ADMIN_PASSWORD,
  TEST_ORIGIN,
  createTestEnv,
} from './helpers/mock-cf.js';

function makePng(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0, 0, 0, 0, 0, 0, 0, 0,
    8, 6, 0, 0, 0,
    0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44,
    0xae, 0x42, 0x60, 0x82,
  ]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  return bytes;
}

function makeJpeg(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array([
    0xff, 0xd8,
    0xff, 0xc0, 0x00, 0x0b, 8, 0, 0, 0, 0, 1, 1, 0x11, 0,
    0xff, 0xda, 0x00, 0x08, 1, 1, 0, 0, 0x3f, 0,
    0x00,
    0xff, 0xd9,
  ]);
  const view = new DataView(bytes.buffer);
  view.setUint16(7, height, false);
  view.setUint16(9, width, false);
  return bytes;
}

function makeGif(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(14);
  bytes.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61], 0); // GIF89a
  const view = new DataView(bytes.buffer);
  view.setUint16(6, width, true);
  view.setUint16(8, height, true);
  bytes[13] = 0x3b;
  return bytes;
}

function makeWebpLossless(width: number, height: number): Uint8Array {
  // RIFF(4)+size(4)+WEBP(4)+VP8L(4)+chunkSize(4)+data(5)+pad(1) = 26... wait min length 30 in parser!
  // Let's add a 4-byte VP8X/dummy trailing chunk or extra padding? Parser checks bytes.length >= 30, so add ANMF? No, unknown FOURCC skipped cleanly!
  // RIFF (12) + VP8L (8 + 5 + 1 pad = 14) + JUNK (8 + 0 = 8) = 34 bytes (>= 30!)
  const bytes = new Uint8Array(34);
  bytes.set(new TextEncoder().encode('RIFF'), 0);
  const view = new DataView(bytes.buffer);
  view.setUint32(4, 26, true); // 34 - 8
  bytes.set(new TextEncoder().encode('WEBP'), 8);
  bytes.set(new TextEncoder().encode('VP8L'), 12);
  view.setUint32(16, 5, true);
  bytes[20] = 0x2f;
  const packed = ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14);
  view.setUint32(21, packed, true);
  bytes.set(new TextEncoder().encode('JUNK'), 26);
  view.setUint32(30, 0, true);
  return bytes;
}

function bmffBox(type: string, payload: Uint8Array, fullBoxHeader = false): Uint8Array {
  const extra = fullBoxHeader ? 4 : 0;
  const out = new Uint8Array(8 + extra + payload.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, out.length, false);
  out.set(new TextEncoder().encode(type), 4);
  out.set(payload, 8 + extra);
  return out;
}

function concatBytes(...chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

function makeAvif(width: number, height: number): Uint8Array {
  const ftyp = bmffBox('ftyp', new TextEncoder().encode('avif\x00\x00\x00\x00avifmif1'));
  const ispePayload = new Uint8Array(12);
  const view = new DataView(ispePayload.buffer);
  view.setUint32(4, width, false);
  view.setUint32(8, height, false);
  const ispe = bmffBox('ispe', ispePayload);
  const ipco = bmffBox('ipco', ispe);
  const iprp = bmffBox('iprp', ipco);
  const meta = bmffBox('meta', iprp, true);
  const mdat = bmffBox('mdat', new Uint8Array([1, 2, 3, 4]));
  return concatBytes(ftyp, meta, mdat);
}

function makeIcoWithPng(dirW: number, dirH: number, pngW: number, pngH: number): Uint8Array {
  const png = makePng(pngW, pngH);
  const out = new Uint8Array(22 + png.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x00010000, true);
  view.setUint16(4, 1, true); // 1 icon
  out[6] = dirW === 256 ? 0 : dirW;
  out[7] = dirH === 256 ? 0 : dirH;
  view.setUint16(10, 1, true); // planes
  view.setUint16(12, 32, true); // bpp
  view.setUint32(14, png.length, true);
  view.setUint32(18, 22, true);
  out.set(png, 22);
  return out;
}

async function req(
  bindings: ReturnType<typeof createTestEnv>['bindings'],
  path: string,
  init: RequestInit & { json?: unknown } = {},
) {
  const headers = new Headers(init.headers);
  let body = init.body;
  if (init.json !== undefined) {
    headers.set('Content-Type', 'application/json');
    body = JSON.stringify(init.json);
  }
  return apiApp.fetch(new Request(`${TEST_ORIGIN}${path}`, { ...init, headers, body }), bindings);
}

async function loginAdmin(bindings: ReturnType<typeof createTestEnv>['bindings'], ip = '203.0.113.10') {
  const res = await req(bindings, '/api/auth/login', {
    method: 'POST',
    headers: { Origin: TEST_ORIGIN, 'CF-Connecting-IP': ip },
    json: { email: TEST_ADMIN_EMAIL, password: TEST_ADMIN_PASSWORD },
  });
  assert.equal(res.status, 201);
  const setCookie = res.headers.get('set-cookie') || '';
  const match = setCookie.match(/blog_session=([^;]+)/);
  assert.ok(match?.[1], 'expected blog_session cookie');
  const body = (await res.json()) as { csrfToken: string; user: { email: string } };
  return {
    cookie: `blog_session=${match[1]}`,
    csrfToken: body.csrfToken,
    user: body.user,
  };
}

test('health endpoint reports D1, KV, R2, and Workers AI availability', async () => {
  const { bindings } = createTestEnv();
  const res = await req(bindings, '/api/health');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const data = (await res.json()) as Record<string, unknown>;
  assert.equal(data.status, 'ok');
  assert.equal(data.database, 'up');
  assert.equal(data.kv, 'up');
  assert.equal(data.r2, 'up');
  assert.equal(data.workersAi, true);
});

test('auth bootstrap, Turnstile verification, rate limit, Origin/CSRF guard, and logout', async () => {
  const { bindings, d1 } = createTestEnv({
    TURNSTILE_SITE_KEY: '0x4AAAAAAATestSiteKey',
    TURNSTILE_SECRET_KEY: '0x4AAAAAAATestSecretKey',
  });

  // D1 mock enforces no SQL transactions allowed
  await assert.rejects(() => d1.prepare('BEGIN').run(), /D1 does not support/);

  const cfgRes = await req(bindings, '/api/auth/config');
  assert.equal(cfgRes.status, 200);
  assert.deepEqual(await cfgRes.json(), {
    turnstileSiteKey: '0x4AAAAAAATestSiteKey',
    turnstileEnabled: true,
    needsInitialSetup: true,
  });

  // Missing turnstileToken -> 400
  const missingTokenRes = await req(bindings, '/api/auth/login', {
    method: 'POST',
    headers: { Origin: TEST_ORIGIN, 'CF-Connecting-IP': '198.51.100.1' },
    json: { email: TEST_ADMIN_EMAIL, password: TEST_ADMIN_PASSWORD },
  });
  assert.equal(missingTokenRes.status, 400);

  // Mock Turnstile siteverify calls
  const originalFetch = globalThis.fetch;
  let siteverifySuccess = false;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url === 'https://challenges.cloudflare.com/turnstile/v0/siteverify') {
      return new Response(JSON.stringify({ success: siteverifySuccess }), { status: 200 });
    }
    return originalFetch(input, init);
  }) as typeof fetch;

  try {
    // Failing Turnstile token -> 403
    const badTurnstileRes = await req(bindings, '/api/auth/login', {
      method: 'POST',
      headers: { Origin: TEST_ORIGIN, 'CF-Connecting-IP': '198.51.100.2' },
      json: { email: TEST_ADMIN_EMAIL, password: TEST_ADMIN_PASSWORD, turnstileToken: 'bad-token' },
    });
    assert.equal(badTurnstileRes.status, 403);

    // Passing Turnstile creates bootstrap user
    siteverifySuccess = true;
    const loginRes = await req(bindings, '/api/auth/login', {
      method: 'POST',
      headers: { Origin: TEST_ORIGIN, 'CF-Connecting-IP': '198.51.100.2' },
      json: { email: TEST_ADMIN_EMAIL, password: TEST_ADMIN_PASSWORD, turnstileToken: 'good-token' },
    });
    assert.equal(loginRes.status, 201);
    const cookie = (loginRes.headers.get('set-cookie') || '').match(/blog_session=([^;]+)/)![1]!;
    const { csrfToken } = (await loginRes.json()) as { csrfToken: string };

    // needsInitialSetup is now false
    const cfgAfter = (await (await req(bindings, '/api/auth/config')).json()) as { needsInitialSetup: boolean };
    assert.equal(cfgAfter.needsInitialSetup, false);

    // Security middleware blocks missing Origin, wrong Origin, missing CSRF, invalid CSRF
    const unauthRes = await req(bindings, '/api/categories');
    assert.equal(unauthRes.status, 401);

    const noOriginRes = await req(bindings, '/api/categories', {
      method: 'POST',
      headers: { Cookie: `blog_session=${cookie}`, 'X-CSRF-Token': csrfToken },
      json: { name: 'Tech', slug: 'tech' },
    });
    assert.equal(noOriginRes.status, 403);

    const wrongOriginRes = await req(bindings, '/api/categories', {
      method: 'POST',
      headers: { Origin: 'https://evil.example', Cookie: `blog_session=${cookie}`, 'X-CSRF-Token': csrfToken },
      json: { name: 'Tech', slug: 'tech' },
    });
    assert.equal(wrongOriginRes.status, 403);

    const badCsrfRes = await req(bindings, '/api/categories', {
      method: 'POST',
      headers: { Origin: TEST_ORIGIN, Cookie: `blog_session=${cookie}`, 'X-CSRF-Token': 'wrong' },
      json: { name: 'Tech', slug: 'tech' },
    });
    assert.equal(badCsrfRes.status, 403);

    // Valid logout invalidates session
    const logoutRes = await req(bindings, '/api/auth/logout', {
      method: 'POST',
      headers: { Origin: TEST_ORIGIN, Cookie: `blog_session=${cookie}`, 'X-CSRF-Token': csrfToken },
      json: {},
    });
    assert.equal(logoutRes.status, 201);
    const afterLogout = await req(bindings, '/api/auth/me', {
      headers: { Cookie: `blog_session=${cookie}` },
    });
    assert.equal(afterLogout.status, 401);

    // KV login rate limiter blocks after 10 attempts from the same IP
    for (let i = 0; i < 10; i++) {
      const failRes = await req(bindings, '/api/auth/login', {
        method: 'POST',
        headers: { Origin: TEST_ORIGIN, 'CF-Connecting-IP': '198.51.100.99' },
        json: { email: TEST_ADMIN_EMAIL, password: 'WrongPassword123', turnstileToken: 'good-token' },
      });
      assert.equal(failRes.status, 401);
    }
    const rateLimited = await req(bindings, '/api/auth/login', {
      method: 'POST',
      headers: { Origin: TEST_ORIGIN, 'CF-Connecting-IP': '198.51.100.99' },
      json: { email: TEST_ADMIN_EMAIL, password: TEST_ADMIN_PASSWORD, turnstileToken: 'good-token' },
    });
    assert.equal(rateLimited.status, 429);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('taxonomy, posts (highlight.js, XSS stripping, 409 lock), and moments CRUD', async () => {
  const { bindings, d1 } = createTestEnv();
  const { cookie, csrfToken } = await loginAdmin(bindings);
  const authHeaders = { Origin: TEST_ORIGIN, Cookie: cookie, 'X-CSRF-Token': csrfToken };

  const catRes = await req(bindings, '/api/categories', {
    method: 'POST',
    headers: authHeaders,
    json: { name: 'Engineering', slug: 'engineering' },
  });
  assert.equal(catRes.status, 201);
  const cat = (await catRes.json()) as { id: string };

  const tagRes = await req(bindings, '/api/tags', {
    method: 'POST',
    headers: authHeaders,
    json: { name: 'Cloudflare', slug: 'cloudflare' },
  });
  assert.equal(tagRes.status, 201);
  const tag = (await tagRes.json()) as { id: string };

  const postRes = await req(bindings, '/api/posts', {
    method: 'POST',
    headers: authHeaders,
    json: {
      translationKey: 'cf-workers-guide',
      status: 'PUBLISHED',
      publishedAt: '2026-01-01T00:00:00.000Z',
      categoryId: cat.id,
      tagIds: [tag.id],
      translations: [
        {
          locale: 'zh-cn',
          title: 'Workers 全栈指南',
          description: '从零迁移到 Cloudflare',
          content:
            '# 架构介绍\n\n```ts\nconst answer: number = 42;\n```\n\n<script>alert(1)</script><img src="https://kvxin.top/a.png" onerror="alert(2)">',
          coverUrl: '/cdn/blog/2026/01/cover.png',
        },
      ],
    },
  });
  assert.equal(postRes.status, 201);
  const post = (await postRes.json()) as { id: string; updatedAt: string; translations: { locale: string }[] };

  // Verify pre-rendered HTML stored in D1 has hljs tokens, heading id, and strips XSS
  const trRow = d1.sqlite
    .prepare('SELECT rendered_html, headings_json FROM post_translations WHERE post_id = ?')
    .get(post.id) as { rendered_html: string; headings_json: string };
  assert.match(trRow.rendered_html, /hljs-/);
  assert.match(trRow.rendered_html, /<h1 id=/);
  assert.ok(!trRow.rendered_html.includes('<script'));
  assert.ok(!trRow.rendered_html.includes('onerror'));
  const headings = JSON.parse(trRow.headings_json) as { depth: number; slug: string; text: string }[];
  assert.equal(headings[0]?.depth, 1);

  // Optimistic lock mismatch returns 409
  const conflictRes = await req(bindings, `/api/posts/${post.id}`, {
    method: 'PUT',
    headers: authHeaders,
    json: {
      expectedUpdatedAt: '1999-01-01T00:00:00.000Z',
      translationKey: 'cf-workers-guide',
      status: 'PUBLISHED',
      publishedAt: '2026-01-01T00:00:00.000Z',
      categoryId: cat.id,
      tagIds: [tag.id],
      translations: [
        { locale: 'zh-cn', title: 'Updated', description: '', content: 'Hello', coverUrl: null },
      ],
    },
  });
  assert.equal(conflictRes.status, 409);

  // Create moment
  const momentRes = await req(bindings, '/api/moments', {
    method: 'POST',
    headers: authHeaders,
    json: {
      locale: 'zh-cn',
      content: '今天完成了全部后端无服务器化。',
      location: 'Shanghai',
      images: [{ src: '/cdn/blog/2026/01/pic.png', alt: 'Pic' }],
      status: 'PUBLISHED',
      publishedAt: '2026-01-02T00:00:00.000Z',
    },
  });
  assert.equal(momentRes.status, 201);
});

test('pure-TS binary image upload validation & R2 /cdn/* serving with 304 ETag', async () => {
  const { bindings } = createTestEnv();
  const { cookie, csrfToken } = await loginAdmin(bindings);

  const upload = async (bytes: Uint8Array, name: string, mime = 'image/png') => {
    const form = new FormData();
    form.append('file', new File([bytes], name, { type: mime }));
    return req(bindings, '/api/media/upload', {
      method: 'POST',
      headers: { Origin: TEST_ORIGIN, Cookie: cookie, 'X-CSRF-Token': csrfToken },
      body: form,
    });
  };

  // Valid formats across all 6 MIME types
  const pngRes = await upload(makePng(16, 12), 'test.png', 'image/png');
  assert.equal(pngRes.status, 201);
  const pngRecord = (await pngRes.json()) as { storageKey: string; url: string; width: number; height: number; mimeType: string };
  assert.equal(pngRecord.width, 16);
  assert.equal(pngRecord.height, 12);
  assert.equal(pngRecord.mimeType, 'image/png');
  assert.ok(pngRecord.url.startsWith('/cdn/blog/'));

  assert.equal((await upload(makeJpeg(320, 240), 'a.jpg', 'image/jpeg')).status, 201);
  assert.equal((await upload(makeGif(32, 32), 'a.gif', 'image/gif')).status, 201);
  assert.equal((await upload(makeWebpLossless(64, 64), 'a.webp', 'image/webp')).status, 201);
  assert.equal((await upload(makeAvif(128, 96), 'a.avif', 'image/avif')).status, 201);
  assert.equal((await upload(makeIcoWithPng(16, 16, 16, 16), 'favicon.ico', 'image/x-icon')).status, 201);

  // Reject invalid/malicious uploads
  assert.equal((await upload(new TextEncoder().encode('<html>xss</html>'), 'evil.png')).status, 400);
  assert.equal((await upload(new TextEncoder().encode('<svg><script>1</script></svg>'), 'vec.svg', 'image/svg+xml')).status, 400);
  assert.equal((await upload(makePng(1, 1).subarray(0, 20), 'truncated.png')).status, 400);
  assert.equal((await upload(makePng(10000, 5000), 'huge.png')).status, 400); // 50MP > 40MP limit
  assert.equal((await upload(makeIcoWithPng(32, 32, 16, 16), 'forged.ico', 'image/x-icon')).status, 400);

  // Serve from /cdn/* and handle 304 ETag
  const cdnRes = await req(bindings, pngRecord.url);
  assert.equal(cdnRes.status, 200);
  assert.equal(cdnRes.headers.get('content-type'), 'image/png');
  assert.equal(cdnRes.headers.get('cache-control'), 'public, max-age=31536000, immutable');
  const etag = cdnRes.headers.get('etag');
  assert.ok(etag);

  const notModRes = await req(bindings, pngRecord.url, {
    headers: { 'If-None-Match': etag! },
  });
  assert.equal(notModRes.status, 304);

  // Outside prefix or traversal -> 404
  const outsideRes = await req(bindings, '/cdn/releases/secret.json');
  assert.equal(outsideRes.status, 404);
});

test('Workers AI free translation & summarization, plus OpenAI AES-GCM encrypted key storage & SSRF block', async () => {
  const { bindings, d1 } = createTestEnv();
  const { cookie, csrfToken } = await loginAdmin(bindings);
  const authHeaders = { Origin: TEST_ORIGIN, Cookie: cookie, 'X-CSRF-Token': csrfToken };

  const cfgRes = await req(bindings, '/api/ai/config', { headers: { Cookie: cookie } });
  assert.equal(cfgRes.status, 200);
  const cfg = (await cfgRes.json()) as { provider: string; workersAiAvailable: boolean; hasApiKey: boolean };
  assert.equal(cfg.provider, 'workers-ai');
  assert.equal(cfg.workersAiAvailable, true);
  assert.equal(cfg.hasApiKey, false);

  // Workers AI connection test + translate preserving code blocks/links + summarize
  const testRes = await req(bindings, '/api/ai/test', { method: 'POST', headers: authHeaders, json: {} });
  assert.equal(testRes.status, 200);

  const markdownInput = '你好世界 `const x = 1` 请看 [文档](https://developers.cloudflare.com/d1)\n\n```ts\nconsole.log("hi");\n```';
  const transRes = await req(bindings, '/api/ai/translate', {
    method: 'POST',
    headers: authHeaders,
    json: {
      kind: 'post',
      sourceLocale: 'zh-cn',
      title: '测试标题',
      description: '测试摘要',
      content: markdownInput,
    },
  });
  assert.equal(transRes.status, 200);
  const trans = (await transRes.json()) as { title: string; content: string };
  assert.ok(trans.content.includes('`const x = 1`'));
  assert.ok(trans.content.includes('](https://developers.cloudflare.com/d1)'));
  assert.ok(trans.content.includes('```ts\nconsole.log("hi");\n```'));

  const sumRes = await req(bindings, '/api/ai/summarize', {
    method: 'POST',
    headers: authHeaders,
    json: { locale: 'en', title: 'Workers AI', content: markdownInput },
  });
  assert.equal(sumRes.status, 200);
  const sum = (await sumRes.json()) as { summary: string };
  assert.ok(sum.summary.length > 0);

  // SSRF rejects localhost / http:// URLs for OpenAI custom baseUrl
  const ssrfRes = await req(bindings, '/api/ai/config', {
    method: 'PUT',
    headers: authHeaders,
    json: {
      expectedUpdatedAt: null,
      provider: 'openai',
      workersAiModel: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
      name: 'Local',
      baseUrl: 'https://127.0.0.1:8080/v1',
      model: 'gpt-4o-mini',
      prompt: 'Translate cleanly.',
    },
  });
  assert.equal(ssrfRes.status, 400);

  // OpenAI API key encrypted with AES-GCM in D1
  const secretKey = 'sk-super-secret-plaintext-12345';
  const putOpenAi = await req(bindings, '/api/ai/config', {
    method: 'PUT',
    headers: authHeaders,
    json: {
      expectedUpdatedAt: null,
      provider: 'openai',
      workersAiModel: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
      name: 'OpenAI',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: secretKey,
      model: 'gpt-4o-mini',
      prompt: 'Translate cleanly.',
    },
  });
  assert.equal(putOpenAi.status, 200);
  const aiRow = d1.sqlite.prepare("SELECT value_json FROM settings WHERE key = 'ai.config'").get() as { value_json: string };
  assert.ok(!aiRow.value_json.includes(secretKey), 'plaintext API key must never be stored in D1');
  assert.ok(JSON.parse(aiRow.value_json).encryptedKey, 'encryptedKey must exist');
});

test('site settings, KV+R2 atomic publishing, release pruning, and instant rollback', async () => {
  const { bindings, kv, r2 } = createTestEnv({ PUBLISH_KEEP_RELEASES: '2' });
  const { cookie, csrfToken } = await loginAdmin(bindings);
  const authHeaders = { Origin: TEST_ORIGIN, Cookie: cookie, 'X-CSRF-Token': csrfToken };

  // Site settings creation + KV immediate sync
  const getSet = (await (await req(bindings, '/api/settings', { headers: { Cookie: cookie } })).json()) as {
    updatedAt: string | null;
    siteTitle: string;
  };
  assert.equal(getSet.updatedAt, null);

  const putSet = await req(bindings, '/api/settings', {
    method: 'PUT',
    headers: authHeaders,
    json: {
      expectedUpdatedAt: null,
      siteTitle: 'KVXIN EDGE',
      siteDescriptionEn: 'Edge Notes',
      siteDescriptionZh: '边缘笔记',
      heroStatementEn: 'Edge Native.',
      heroStatementZh: '全栈边缘化。',
      githubUrl: 'https://github.com/Kvxin',
      bilibiliUrl: 'https://space.bilibili.com/36729870',
      enableThemeToggle: true,
      cfWebAnalyticsToken: '0123456789abcdef0123456789abcdef',
    },
  });
  assert.equal(putSet.status, 200);
  const kvAfterSettings = (await kv.get('blog:snapshot:current', 'json')) as { settings: { siteTitle: string; enableThemeToggle: boolean } };
  assert.equal(kvAfterSettings.settings.siteTitle, 'KVXIN EDGE');
  assert.equal(kvAfterSettings.settings.enableThemeToggle, true);

  // Create 1 published post, 1 draft post, 1 future-scheduled post
  assert.equal(
    (
      await req(bindings, '/api/posts', {
        method: 'POST',
        headers: authHeaders,
        json: {
          translationKey: 'live-post',
          status: 'PUBLISHED',
          publishedAt: '2025-01-01T00:00:00.000Z',
          translations: [{ locale: 'en', title: 'Live Post', description: 'Ready', content: 'Hello **CF**', coverUrl: null }],
        },
      })
    ).status,
    201,
  );
  assert.equal(
    (
      await req(bindings, '/api/posts', {
        method: 'POST',
        headers: authHeaders,
        json: {
          translationKey: 'draft-post',
          status: 'DRAFT',
          publishedAt: null,
          translations: [{ locale: 'en', title: 'Draft', description: '', content: 'Hidden', coverUrl: null }],
        },
      })
    ).status,
    201,
  );
  assert.equal(
    (
      await req(bindings, '/api/posts', {
        method: 'POST',
        headers: authHeaders,
        json: {
          translationKey: 'future-post',
          status: 'PUBLISHED',
          publishedAt: '2099-01-01T00:00:00.000Z',
          translations: [{ locale: 'en', title: 'Future', description: '', content: 'Scheduled', coverUrl: null }],
        },
      })
    ).status,
    201,
  );

  // Publish release #1
  const pub1Res = await req(bindings, '/api/publishing/jobs', {
    method: 'POST',
    headers: authHeaders,
    json: { remark: 'release 1' },
  });
  assert.equal(pub1Res.status, 201);
  const pub1 = (await pub1Res.json()) as { releaseId: string; postCount: number };
  assert.equal(pub1.postCount, 1);

  const liveSnap1 = (await kv.get('blog:snapshot:current', 'json')) as { releaseId: string; posts: { translationKey: string }[] };
  assert.equal(liveSnap1.releaseId, pub1.releaseId);
  assert.deepEqual(liveSnap1.posts.map((p) => p.translationKey), ['live-post']);

  // Small delay ensures distinct timestamp/key sorting during pruning
  await new Promise((r) => setTimeout(r, 15));

  // Add second published post and publish release #2
  assert.equal(
    (
      await req(bindings, '/api/posts', {
        method: 'POST',
        headers: authHeaders,
        json: {
          translationKey: 'second-post',
          status: 'PUBLISHED',
          publishedAt: '2025-02-01T00:00:00.000Z',
          translations: [{ locale: 'en', title: 'Second Post', description: 'V2', content: 'Two', coverUrl: null }],
        },
      })
    ).status,
    201,
  );
  const pub2 = (await (await req(bindings, '/api/publishing/jobs', {
    method: 'POST',
    headers: authHeaders,
    json: { remark: 'release 2' },
  })).json()) as { releaseId: string; postCount: number };
  assert.equal(pub2.postCount, 2);

  // Instant rollback back to release #1 (Wait: verify before release #3 prunes it!)
  const rollbackConflict = await req(bindings, '/api/publishing/rollback', {
    method: 'POST',
    headers: authHeaders,
    json: { releaseId: pub2.releaseId },
  });
  assert.equal(rollbackConflict.status, 409);

  const rollbackOk = await req(bindings, '/api/publishing/rollback', {
    method: 'POST',
    headers: authHeaders,
    json: { releaseId: pub1.releaseId, remark: 'revert to v1' },
  });
  assert.equal(rollbackOk.status, 201);
  const rolledSnap = (await kv.get('blog:snapshot:current', 'json')) as { releaseId: string; postCount: number };
  assert.equal(rolledSnap.releaseId, pub1.releaseId);
  assert.equal(rolledSnap.postCount, 1);

  // Publish release #3 so oldest R2 releases get pruned to keep=2
  await new Promise((r) => setTimeout(r, 15));
  const pub3 = (await (await req(bindings, '/api/publishing/jobs', {
    method: 'POST',
    headers: authHeaders,
    json: { remark: 'release 3' },
  })).json()) as { releaseId: string };
  assert.ok(pub3.releaseId);

  const r2Releases = await r2.list({ prefix: 'releases/' });
  assert.ok(r2Releases.objects.length <= 2, `expected <= 2 retained releases, got ${r2Releases.objects.length}`);
});
