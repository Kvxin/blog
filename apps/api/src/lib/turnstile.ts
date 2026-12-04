import type { ApiBindings } from '../env.js';
import { HttpError } from './errors.js';

export const DUMMY_TURNSTILE_SITE_KEY = '1x00000000000000000000AA';
export const DUMMY_TURNSTILE_SECRET_KEY = '1x0000000000000000000000000000000AA';

export type TurnstileConfig = {
  enabled: boolean;
  siteKey: string | null;
  secretKey: string | null;
};

export function getTurnstileConfig(env: ApiBindings): TurnstileConfig {
  const siteKey = env.TURNSTILE_SITE_KEY?.trim() || '';
  const secretKey = env.TURNSTILE_SECRET_KEY?.trim() || '';
  if (siteKey && secretKey) {
    return { enabled: true, siteKey, secretKey };
  }
  if (env.SESSION_SECURE === 'false') {
    return { enabled: true, siteKey: DUMMY_TURNSTILE_SITE_KEY, secretKey: DUMMY_TURNSTILE_SECRET_KEY };
  }
  return { enabled: false, siteKey: null, secretKey: null };
}

export async function verifyTurnstileToken(
  token: string | undefined,
  remoteIp: string | undefined,
  env: ApiBindings,
): Promise<void> {
  const config = getTurnstileConfig(env);
  if (!config.enabled || !config.secretKey) return;

  const trimmed = token?.trim() ?? '';
  if (!trimmed) {
    throw new HttpError(400, '请先完成人机验证');
  }

  // Official Cloudflare test secret key supports offline local/unit testing without external calls.
  if (config.secretKey === DUMMY_TURNSTILE_SECRET_KEY) {
    if (trimmed === 'FAIL_TURNSTILE_TEST') {
      throw new HttpError(403, '人机验证未通过，请重试');
    }
    return;
  }

  const body = new URLSearchParams({
    secret: config.secretKey,
    response: trimmed,
    ...(remoteIp ? { remoteip: remoteIp } : {}),
  });

  let response: Response;
  try {
    response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new HttpError(502, 'Turnstile 验证服务暂不可达，请稍后重试');
  }

  if (!response.ok) {
    throw new HttpError(502, 'Turnstile 验证服务异常，请稍后重试');
  }

  const data = (await response.json().catch(() => null)) as { success?: boolean } | null;
  if (!data?.success) {
    throw new HttpError(403, '人机验证未通过，请刷新验证后重试');
  }
}
