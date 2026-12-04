import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const persistDir = resolve(root, '.wrangler-smoke');
const builtWranglerConfig = resolve(root, 'apps/web/dist/server/wrangler.json');
const port = 8789;
const baseUrl = `http://127.0.0.1:${port}`;

if (!existsSync(builtWranglerConfig)) {
  throw new Error(`Missing built worker config at ${builtWranglerConfig}. Run "pnpm build" first.`);
}

// Minimal valid 1x1 PNG (67 bytes)
const VALID_1X1_PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
  0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89, 0x00, 0x00, 0x00,
  0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49,
  0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
]);

rmSync(persistDir, { recursive: true, force: true });

console.log('Applying local D1 migrations for smoke test...');
execFileSync(
  'pnpm',
  [
    'exec',
    'wrangler',
    'd1',
    'migrations',
    'apply',
    'blog-db',
    '--config',
    'apps/web/dist/server/wrangler.json',
    '--local',
    '--persist-to',
    '.wrangler-smoke',
  ],
  {
    cwd: root,
    input: 'y\n',
    stdio: ['pipe', 'inherit', 'inherit'],
  },
);

const logs = [];
const child = spawn(
  'pnpm',
  [
    'exec',
    'wrangler',
    'dev',
    '--config',
    'apps/web/dist/server/wrangler.json',
    '--local',
    '--persist-to',
    '.wrangler-smoke',
    '--ip',
    '127.0.0.1',
    '--port',
    String(port),
    '--show-interactive-dev-session=false',
    '--var',
    'ADMIN_EMAIL:admin@example.com',
    '--var',
    'ADMIN_PASSWORD:SmokePassword!12345',
    '--var',
    'ADMIN_NAME:Smoke Admin',
    '--var',
    'SESSION_SECURE:false',
    '--var',
    `ADMIN_ORIGIN:${baseUrl}`,
    '--var',
    `BLOG_SITE_URL:${baseUrl}`,
    '--var',
    'TURNSTILE_SITE_KEY:1x00000000000000000000AA',
    '--var',
    'TURNSTILE_SECRET_KEY:1x0000000000000000000000000000000AA',
    '--var',
    'AI_ENCRYPTION_KEY:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
  ],
  { cwd: root, detached: true, stdio: ['ignore', 'pipe', 'pipe'] },
);

child.stdout.on('data', (chunk) => logs.push(chunk.toString()));
child.stderr.on('data', (chunk) => logs.push(chunk.toString()));

async function waitForReady() {
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`wrangler dev exited early (${child.exitCode}):\n${logs.join('')}`);
    }
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) {
        const body = await res.json();
        if (body.status === 'ok') return body;
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Timed out waiting for wrangler dev:\n${logs.join('')}`);
}

let exitCode = 0;
try {
  const health = await waitForReady();
  assert.equal(health.database, 'up');
  assert.equal(health.kv, 'up');
  assert.equal(health.r2, 'up');
  console.log('1. /api/health OK');

  // Verify Admin SPA & fallback + X-Robots-Tag
  const adminIndex = await fetch(`${baseUrl}/admin/`);
  assert.equal(adminIndex.status, 200);
  assert.match(await adminIndex.text(), /<div id="root">/);
  assert.match(adminIndex.headers.get('x-robots-tag') || '', /noindex/);

  const adminSpa = await fetch(`${baseUrl}/admin/posts`);
  assert.equal(adminSpa.status, 200);
  assert.match(await adminSpa.text(), /<div id="root">/);
  assert.match(adminSpa.headers.get('x-robots-tag') || '', /noindex/);
  console.log('2. /admin/ & SPA fallback OK');

  // Auth config + Turnstile login
  const authCfg = await (await fetch(`${baseUrl}/api/auth/config`)).json();
  assert.equal(authCfg.turnstileEnabled, true);
  assert.equal(authCfg.needsInitialSetup, true);

  const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { Origin: baseUrl, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'admin@example.com',
      password: 'SmokePassword!12345',
      turnstileToken: 'XXXX.DUMMY.TOKEN.XXXX',
    }),
  });
  assert.equal(loginRes.status, 201);
  const cookie = (loginRes.headers.get('set-cookie') || '').match(/blog_session=([^;]+)/)?.[1];
  assert.ok(cookie, 'session cookie returned');
  const { csrfToken } = await loginRes.json();
  const authHeaders = {
    Origin: baseUrl,
    Cookie: `blog_session=${cookie}`,
    'X-CSRF-Token': csrfToken,
  };
  console.log('3. Login + D1 bootstrap + CSRF token OK');

  // CSRF validation rejects missing token
  const csrfFail = await fetch(`${baseUrl}/api/categories`, {
    method: 'POST',
    headers: { Origin: baseUrl, Cookie: `blog_session=${cookie}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Bad', slug: 'bad' }),
  });
  assert.equal(csrfFail.status, 403);

  // Upload PNG to R2 & check /cdn/ 200 + 304
  const form = new FormData();
  form.append('file', new File([VALID_1X1_PNG], 'smoke.png', { type: 'image/png' }));
  const uploadRes = await fetch(`${baseUrl}/api/media/upload`, {
    method: 'POST',
    headers: authHeaders,
    body: form,
  });
  assert.equal(uploadRes.status, 201);
  const uploaded = await uploadRes.json();
  assert.ok(uploaded.url.startsWith('/cdn/blog/'));

  const cdnRes = await fetch(`${baseUrl}${uploaded.url}`);
  assert.equal(cdnRes.status, 200);
  assert.equal(cdnRes.headers.get('content-type'), 'image/png');
  const etag = cdnRes.headers.get('etag');
  assert.ok(etag);
  const cdn304 = await fetch(`${baseUrl}${uploaded.url}`, { headers: { 'If-None-Match': etag } });
  assert.equal(cdn304.status, 304);
  console.log('4. R2 upload + /cdn/* immutable + 304 ETag OK');

  // Update Site Settings
  const setRes = await fetch(`${baseUrl}/api/settings`, {
    method: 'PUT',
    headers: { ...authHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      expectedUpdatedAt: null,
      siteTitle: 'KVXIN SMOKE',
      siteDescriptionEn: 'Smoke Description',
      siteDescriptionZh: '冒烟测试简介',
      heroStatementEn: 'Smoke English Hero',
      heroStatementZh: '冒烟测试首页标语',
      githubUrl: 'https://github.com/Kvxin',
      bilibiliUrl: 'https://space.bilibili.com/36729870',
      enableThemeToggle: true,
      cfWebAnalyticsToken: '',
    }),
  });
  assert.equal(setRes.status, 200);

  // Create category, tag, post, and moment
  const cat = await (
    await fetch(`${baseUrl}/api/categories`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Engineering', slug: 'engineering' }),
    })
  ).json();

  const tag = await (
    await fetch(`${baseUrl}/api/tags`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Cloudflare', slug: 'cloudflare' }),
    })
  ).json();

  const post1Res = await fetch(`${baseUrl}/api/posts`, {
    method: 'POST',
    headers: { ...authHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      translationKey: 'smoke-post',
      status: 'PUBLISHED',
      publishedAt: '2026-01-01T00:00:00.000Z',
      categoryId: cat.id,
      tagIds: [tag.id],
      translations: [
        {
          locale: 'en',
          title: 'Edge Smoke Title',
          description: 'End to end on CF Workers',
          content: '# Architecture\n\n```ts\nconst edge: boolean = true;\n```',
          coverUrl: uploaded.url,
        },
        {
          locale: 'zh-cn',
          title: '边缘全栈冒烟文章',
          description: 'Cloudflare Workers 端到端验证',
          content: '# 架构\n\n```ts\nconst edge: boolean = true;\n```',
          coverUrl: uploaded.url,
        },
      ],
    }),
  });
  assert.equal(post1Res.status, 201);

  const momentRes = await fetch(`${baseUrl}/api/moments`, {
    method: 'POST',
    headers: { ...authHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      locale: 'zh-cn',
      content: 'Workers 运行良好！',
      location: 'Edge',
      images: [{ src: uploaded.url, alt: 'Smoke pic' }],
      status: 'PUBLISHED',
      publishedAt: '2026-01-02T00:00:00.000Z',
    }),
  });
  assert.equal(momentRes.status, 201);

  // Publish release #1
  const pub1 = await (
    await fetch(`${baseUrl}/api/publishing/jobs`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ remark: 'smoke release 1' }),
    })
  ).json();
  assert.equal(pub1.status, 'SUCCEEDED');
  assert.equal(pub1.postCount, 1);
  console.log('5. Publishing to KV + R2 OK');

  // Verify SSR rendered pages
  const checks = [
    ['/', 'Edge Smoke Title'],
    ['/zh-cn/', '冒烟测试首页标语'],
    ['/blog/smoke-post/', 'hljs-'],
    ['/zh-cn/blog/smoke-post/', '边缘全栈冒烟文章'],
    ['/blog/category/engineering/', 'Edge Smoke Title'],
    ['/blog/tag/cloudflare/', 'Edge Smoke Title'],
    ['/zh-cn/moments/', 'Workers 运行良好'],
    ['/rss.xml', '<rss'],
    ['/zh-cn/rss.xml', '<rss'],
    ['/sitemap.xml', '/blog/smoke-post/'],
  ];

  for (const [path, expected] of checks) {
    const res = await fetch(`${baseUrl}${path}`);
    assert.equal(res.status, 200, `Expected 200 for ${path}, got ${res.status}`);
    const body = await res.text();
    assert.ok(body.includes(expected), `Expected ${path} body to include "${expected}"`);
  }
  assert.equal((await fetch(`${baseUrl}/blog/missing-post/`)).status, 404);
  console.log('6. Astro SSR routes (home, posts, hljs, taxonomy, moments, rss, sitemap, 404) OK');

  // Publish v2 and rollback to v1
  await fetch(`${baseUrl}/api/posts`, {
    method: 'POST',
    headers: { ...authHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      translationKey: 'smoke-v2',
      status: 'PUBLISHED',
      publishedAt: '2026-02-01T00:00:00.000Z',
      translations: [{ locale: 'en', title: 'V2 Post', description: 'v2', content: 'Hello v2', coverUrl: null }],
    }),
  });
  const pub2 = await (
    await fetch(`${baseUrl}/api/publishing/jobs`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ remark: 'smoke release 2' }),
    })
  ).json();
  assert.equal(pub2.postCount, 2);
  assert.equal((await fetch(`${baseUrl}/blog/smoke-v2/`)).status, 200);

  const rollback = await fetch(`${baseUrl}/api/publishing/rollback`, {
    method: 'POST',
    headers: { ...authHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({ releaseId: pub1.releaseId, remark: 'rollback smoke' }),
  });
  assert.equal(rollback.status, 201);

  const overviewAfter = await (await fetch(`${baseUrl}/api/publishing/overview`, { headers: { Cookie: `blog_session=${cookie}` } })).json();
  assert.equal(overviewAfter.currentRelease, pub1.releaseId);
  assert.equal((await fetch(`${baseUrl}/blog/smoke-v2/`)).status, 404);
  console.log('7. Snapshot rollback OK — Full Cloudflare Smoke Suite Passed!');
} catch (error) {
  exitCode = 1;
  console.error(error);
} finally {
  child.stdout?.destroy();
  child.stderr?.destroy();
  if (child.pid) {
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {}
  }
  await new Promise((r) => setTimeout(r, 300));
  if (child.pid) {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {}
  }
  rmSync(persistDir, { recursive: true, force: true });
}
process.exit(exitCode);
