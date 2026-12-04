import type { Context, Next } from 'hono';
import { drizzle } from 'drizzle-orm/d1';
import * as schema from '../db/schema.js';
import type { ApiBindings, AppEnv, SessionRecord } from '../env.js';
import { constantTimeEqual, sha256Hex } from '../lib/crypto.js';
import { HttpError } from '../lib/errors.js';

export const SESSION_COOKIE = 'blog_session';
export const SESSION_SECONDS = 7 * 24 * 60 * 60;

export function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        result[key] = decodeURIComponent(val);
      } catch {
        result[key] = val;
      }
    }
  }
  return result;
}

export function buildSessionCookie(value: string, maxAge: number, secure: boolean): string {
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(value)}`,
    'HttpOnly',
    'SameSite=Strict',
    'Path=/api',
    `Max-Age=${maxAge}`,
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

export function isSecureCookie(env: ApiBindings, requestUrl: string): boolean {
  if (env.SESSION_SECURE === 'false') return false;
  if (env.SESSION_SECURE === 'true') return true;
  return requestUrl.startsWith('https://');
}

function getAllowedOrigins(env: ApiBindings, requestUrl: string): Set<string> {
  const allowed = new Set<string>();
  if (env.ADMIN_ORIGIN) allowed.add(env.ADMIN_ORIGIN.replace(/\/+$/, ''));
  if (env.BLOG_SITE_URL) {
    try {
      allowed.add(new URL(env.BLOG_SITE_URL).origin);
    } catch {}
  }
  if (env.SESSION_SECURE === 'false') {
    allowed.add('http://127.0.0.1:5174');
    allowed.add('http://localhost:5174');
    allowed.add('http://127.0.0.1:8788');
    allowed.add('http://localhost:8788');
    allowed.add('http://127.0.0.1:8789');
    allowed.add('http://localhost:8789');
    allowed.add(new URL(requestUrl).origin);
  }
  return allowed;
}

export async function loadSession(kv: KVNamespace, cookieHeader: string | undefined): Promise<SessionRecord | null> {
  const token = parseCookieHeader(cookieHeader)[SESSION_COOKIE];
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  const tokenHash = await sha256Hex(token);
  const stored = await kv.get(`session:${tokenHash}`, 'json');
  if (!stored || typeof stored !== 'object') return null;
  const session = stored as SessionRecord;
  if (!session.expiresAt || session.expiresAt <= Date.now()) {
    await kv.delete(`session:${tokenHash}`);
    return null;
  }
  return session;
}

const PUBLIC_API_ROUTES = new Set([
  'GET:/api/health',
  'GET:/api/auth/config',
  'POST:/api/auth/login',
]);

export async function attachDbMiddleware(c: Context<AppEnv>, next: Next) {
  c.set('db', drizzle(c.env.DB, { schema }));
  await next();
}

export async function apiSecurityMiddleware(c: Context<AppEnv>, next: Next) {
  c.header('Cache-Control', 'no-store');
  c.header('X-Content-Type-Options', 'nosniff');

  const method = c.req.method.toUpperCase();
  const path = c.req.path;
  const unsafe = !['GET', 'HEAD', 'OPTIONS'].includes(method);
  const isMultipartUpload = method === 'POST' && path === '/api/media/upload';

  if (unsafe) {
    const origin = c.req.header('origin') ?? '';
    const allowedOrigins = getAllowedOrigins(c.env, c.req.url);
    if (!origin || !allowedOrigins.has(origin)) {
      throw new HttpError(403, '请求来源不被允许');
    }
    const contentType = (c.req.header('content-type') ?? '').toLowerCase();
    if (isMultipartUpload) {
      if (!contentType.startsWith('multipart/form-data')) {
        throw new HttpError(403, '请使用文件表单请求');
      }
    } else if (!contentType.startsWith('application/json')) {
      throw new HttpError(403, '请使用 JSON 请求');
    }
  }

  const routeKey = `${method}:${path}`;
  if (PUBLIC_API_ROUTES.has(routeKey)) {
    await next();
    return;
  }

  const session = await loadSession(c.env.KV, c.req.header('cookie'));
  if (!session) {
    throw new HttpError(401, '请先登录');
  }
  if (unsafe) {
    const csrf = c.req.header('x-csrf-token') ?? '';
    if (!/^[a-f0-9]{64}$/.test(csrf) || !constantTimeEqual(csrf, session.csrfToken)) {
      throw new HttpError(403, 'CSRF 校验失败');
    }
  }

  c.set('session', session);
  await next();
}
