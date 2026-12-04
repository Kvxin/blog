import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { ZodType } from 'zod';

export class HttpError extends Error {
  constructor(
    public readonly status: ContentfulStatusCode,
    message: string,
  ) {
    super(message);
  }
}

export function parseOrThrow<T>(schema: ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    const messages = result.error.issues.map((issue) => issue.message).filter(Boolean);
    throw new HttpError(400, messages.join('; ') || '请求参数无效');
  }
  return result.data;
}

export function isUniqueConstraintError(error: unknown): boolean {
  const visited = new Set<unknown>();
  let current: unknown = error;
  while (current && typeof current === 'object' && !visited.has(current)) {
    visited.add(current);
    const msg = String((current as { message?: unknown }).message ?? '');
    if (msg.includes('UNIQUE constraint failed') || msg.includes('SQLITE_CONSTRAINT_UNIQUE')) {
      return true;
    }
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}
