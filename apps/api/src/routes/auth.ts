import { loginSchema } from '@blog/contracts';
import { eq, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { users } from '../db/schema.js';
import type { AppEnv, SessionRecord } from '../env.js';
import { hashPassword, randomHex, randomId, sha256Hex, verifyPasswordConstantTime } from '../lib/crypto.js';
import { HttpError, parseOrThrow } from '../lib/errors.js';
import { getTurnstileConfig, verifyTurnstileToken } from '../lib/turnstile.js';
import {
  SESSION_COOKIE,
  SESSION_SECONDS,
  buildSessionCookie,
  isSecureCookie,
  parseCookieHeader,
} from '../middleware/security.js';

export const authRoutes = new Hono<AppEnv>();

function getClientIp(c: { req: { header: (name: string) => string | undefined } }): string {
  return c.req.header('cf-connecting-ip') || c.req.header('x-forwarded-for')?.split(',')[0]?.trim() || '127.0.0.1';
}

authRoutes.get('/auth/config', async (c) => {
  const db = c.get('db');
  const countRow = await db.select({ count: sql<number>`count(*)` }).from(users).get();
  const turnstile = getTurnstileConfig(c.env);
  return c.json({
    turnstileSiteKey: turnstile.siteKey,
    turnstileEnabled: turnstile.enabled,
    needsInitialSetup: Number(countRow?.count ?? 0) === 0,
  });
});

authRoutes.post('/auth/login', async (c) => {
  const db = c.get('db');
  const body = await c.req.json().catch(() => null);
  const input = parseOrThrow(loginSchema, body);
  const ip = getClientIp(c);
  const rateKey = `ratelimit:login:${ip}`;

  const rawAttempts = await c.env.KV.get(rateKey);
  const attempts = rawAttempts ? Number.parseInt(rawAttempts, 10) || 0 : 0;
  if (attempts >= 10) {
    throw new HttpError(429, '登录尝试过多，请稍后再试');
  }
  await c.env.KV.put(rateKey, String(attempts + 1), { expirationTtl: 900 });

  await verifyTurnstileToken(input.turnstileToken, ip, c.env);

  let user = await db.select().from(users).where(eq(users.email, input.email)).get();

  if (!user) {
    const countRow = await db.select({ count: sql<number>`count(*)` }).from(users).get();
    const userCount = Number(countRow?.count ?? 0);
    const seedEmail = c.env.ADMIN_EMAIL?.trim().toLowerCase();
    const seedPassword = c.env.ADMIN_PASSWORD;

    if (
      userCount === 0 &&
      seedEmail &&
      seedPassword &&
      seedPassword.length >= 12 &&
      input.email === seedEmail &&
      input.password === seedPassword
    ) {
      const now = new Date().toISOString();
      const newUser = {
        id: randomId(),
        email: seedEmail,
        passwordHash: await hashPassword(seedPassword),
        displayName: c.env.ADMIN_NAME?.trim() || '管理员',
        createdAt: now,
        updatedAt: now,
      };
      await db.insert(users).values(newUser);
      user = newUser;
    }
  }

  const valid = await verifyPasswordConstantTime(input.password, user?.passwordHash);
  if (!user || !valid) {
    throw new HttpError(401, '邮箱或密码错误');
  }

  await c.env.KV.delete(rateKey);

  const token = randomHex(32);
  const csrfToken = randomHex(32);
  const tokenHash = await sha256Hex(token);
  const session: SessionRecord = {
    tokenHash,
    csrfToken,
    user: { id: user.id, email: user.email, displayName: user.displayName },
    expiresAt: Date.now() + SESSION_SECONDS * 1000,
  };

  await c.env.KV.put(`session:${tokenHash}`, JSON.stringify(session), {
    expirationTtl: SESSION_SECONDS,
  });

  c.header('Set-Cookie', buildSessionCookie(token, SESSION_SECONDS, isSecureCookie(c.env, c.req.url)));
  return c.json({ user: session.user, csrfToken }, 201);
});

authRoutes.get('/auth/me', (c) => {
  const session = c.get('session')!;
  return c.json({ user: session.user, csrfToken: session.csrfToken });
});

authRoutes.post('/auth/logout', async (c) => {
  const token = parseCookieHeader(c.req.header('cookie'))[SESSION_COOKIE];
  if (token && /^[a-f0-9]{64}$/.test(token)) {
    const tokenHash = await sha256Hex(token);
    await c.env.KV.delete(`session:${tokenHash}`);
  }
  c.header('Set-Cookie', buildSessionCookie('', 0, isSecureCookie(c.env, c.req.url)));
  return c.json({ ok: true }, 201);
});
