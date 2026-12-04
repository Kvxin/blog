import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { ApiBindings } from '../../src/env.js';

const INIT_SQL = readFileSync(new URL('../../drizzle/0000_init.sql', import.meta.url), 'utf8');

function toSqlValue(value: unknown): SQLInputValue {
  if (value === undefined || value === null) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'bigint' || value instanceof Uint8Array) {
    return value;
  }
  return String(value);
}

class MockD1PreparedStatement {
  constructor(
    private readonly sqlite: DatabaseSync,
    readonly sql: string,
    readonly params: SQLInputValue[] = [],
  ) {}

  bind(...values: unknown[]): D1PreparedStatement {
    return new MockD1PreparedStatement(
      this.sqlite,
      this.sql,
      values.map(toSqlValue),
    ) as unknown as D1PreparedStatement;
  }

  private assertNotTransaction(): void {
    if (/^\s*(begin|commit|rollback|savepoint|release)\b/i.test(this.sql)) {
      throw new Error('D1 does not support SQL transaction statements (BEGIN/COMMIT/ROLLBACK/SAVEPOINT)');
    }
  }

  executeSync(): { results: Record<string, unknown>[]; rowsArray: unknown[][]; changes: number; lastRowId: number } {
    this.assertNotTransaction();
    const stmt = this.sqlite.prepare(this.sql);
    const cols = stmt.columns();
    if (cols.length === 0) {
      const info = stmt.run(...this.params);
      return {
        results: [],
        rowsArray: [],
        changes: Number(info.changes ?? 0),
        lastRowId: Number(info.lastInsertRowid ?? 0),
      };
    }
    const rawRows = stmt.all(...this.params) as Record<string, unknown>[];
    const results = rawRows.map((row) => ({ ...row }));
    const rowsArray = results.map((row) => cols.map((col) => row[col.name]));
    return {
      results,
      rowsArray,
      changes: 0,
      lastRowId: 0,
    };
  }

  async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
    const { results } = this.executeSync();
    const row = results[0];
    if (!row) return null;
    if (colName !== undefined) {
      return (row[colName] ?? null) as T | null;
    }
    return row as T;
  }

  async run<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    const { results, changes, lastRowId } = this.executeSync();
    return {
      results: results as T[],
      success: true,
      meta: {
        duration: 0,
        size_after: 0,
        rows_read: results.length,
        rows_written: changes,
        last_row_id: lastRowId,
        changed_db: changes > 0,
        changes,
      },
    };
  }

  async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    const { results, changes, lastRowId } = this.executeSync();
    return {
      results: results as T[],
      success: true,
      meta: {
        duration: 0,
        size_after: 0,
        rows_read: results.length,
        rows_written: changes,
        last_row_id: lastRowId,
        changed_db: changes > 0,
        changes,
      },
    };
  }

  async raw<T = unknown[]>(options?: { columnNames?: boolean }): Promise<T[]> {
    this.assertNotTransaction();
    const stmt = this.sqlite.prepare(this.sql);
    const cols = stmt.columns();
    if (cols.length === 0) {
      stmt.run(...this.params);
      return [];
    }
    const rawRows = stmt.all(...this.params) as Record<string, unknown>[];
    const arrays = rawRows.map((row) => cols.map((col) => row[col.name]));
    if (options?.columnNames) {
      return [cols.map((col) => col.name), ...arrays] as T[];
    }
    return arrays as T[];
  }
}

export class MockD1Database {
  readonly sqlite: DatabaseSync;

  constructor() {
    this.sqlite = new DatabaseSync(':memory:');
    this.sqlite.exec('PRAGMA foreign_keys = ON;');
    this.sqlite.exec(INIT_SQL);
  }

  prepare(sql: string): D1PreparedStatement {
    return new MockD1PreparedStatement(this.sqlite, sql) as unknown as D1PreparedStatement;
  }

  async batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
    const results: D1Result<T>[] = [];
    this.sqlite.exec('SAVEPOINT d1_mock_batch;');
    try {
      for (const stmt of statements) {
        results.push(await (stmt as unknown as MockD1PreparedStatement).all<T>());
      }
      this.sqlite.exec('RELEASE SAVEPOINT d1_mock_batch;');
      return results;
    } catch (error) {
      this.sqlite.exec('ROLLBACK TO SAVEPOINT d1_mock_batch; RELEASE SAVEPOINT d1_mock_batch;');
      throw error;
    }
  }

  async exec(sql: string): Promise<D1ExecResult> {
    this.sqlite.exec(sql);
    return { count: 1, duration: 0 };
  }

  async dump(): Promise<ArrayBuffer> {
    return new ArrayBuffer(0);
  }

  close(): void {
    this.sqlite.close();
  }
}

export class MockKVNamespace {
  private readonly store = new Map<string, { value: string; expiresAt: number | null }>();

  async get(key: string, typeOrOpts?: string | { type?: string }): Promise<unknown> {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (entry.expiresAt !== null && Date.now() >= entry.expiresAt) {
      this.store.delete(key);
      return null;
    }
    const mode = typeof typeOrOpts === 'string' ? typeOrOpts : typeOrOpts?.type;
    if (mode === 'json') {
      return JSON.parse(entry.value) as unknown;
    }
    return entry.value;
  }

  async put(key: string, value: string | ArrayBuffer | ArrayBufferView | ReadableStream, options?: { expirationTtl?: number }): Promise<void> {
    const text = typeof value === 'string' ? value : new TextDecoder().decode(value instanceof ArrayBuffer ? new Uint8Array(value) : (value as ArrayBufferView));
    const expiresAt = options?.expirationTtl ? Date.now() + options.expirationTtl * 1000 : null;
    this.store.set(key, { value: text, expiresAt });
  }

  async delete(key: string): Promise<void> {
    this.store.delete(key);
  }

  async list(options?: { prefix?: string }): Promise<{ keys: { name: string }[]; list_complete: boolean; cursor?: string }> {
    const prefix = options?.prefix ?? '';
    const keys: { name: string }[] = [];
    for (const [name, entry] of this.store.entries()) {
      if (entry.expiresAt !== null && Date.now() >= entry.expiresAt) {
        this.store.delete(name);
        continue;
      }
      if (!prefix || name.startsWith(prefix)) {
        keys.push({ name });
      }
    }
    return { keys, list_complete: true };
  }
}

type StoredR2Entry = {
  key: string;
  bytes: Uint8Array;
  etag: string;
  httpEtag: string;
  httpMetadata?: R2HTTPMetadata;
  uploaded: Date;
};

async function toUint8Array(value: string | ArrayBuffer | ArrayBufferView | ReadableStream | Blob | null): Promise<Uint8Array> {
  if (value === null) return new Uint8Array(0);
  if (typeof value === 'string') return new TextEncoder().encode(value);
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  if (typeof Blob !== 'undefined' && value instanceof Blob) return new Uint8Array(await value.arrayBuffer());
  const reader = (value as ReadableStream<Uint8Array>).getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value: chunk } = await reader.read();
    if (done) break;
    chunks.push(chunk);
    total += chunk.byteLength;
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

export class MockR2Bucket {
  private readonly objects = new Map<string, StoredR2Entry>();

  async put(
    key: string,
    value: string | ArrayBuffer | ArrayBufferView | ReadableStream | Blob | null,
    options?: R2PutOptions,
  ): Promise<R2Object> {
    const bytes = await toUint8Array(value);
    const etag = createHash('md5').update(bytes).digest('hex');
    const entry: StoredR2Entry = {
      key,
      bytes,
      etag,
      httpEtag: `"${etag}"`,
      httpMetadata: options?.httpMetadata && !(options.httpMetadata instanceof Headers) ? options.httpMetadata : undefined,
      uploaded: new Date(),
    };
    this.objects.set(key, entry);
    return {
      key,
      version: 'v1',
      size: bytes.byteLength,
      etag,
      httpEtag: entry.httpEtag,
      uploaded: entry.uploaded,
      httpMetadata: entry.httpMetadata,
      customMetadata: {},
      storageClass: 'Standard',
      checksums: { toJSON: () => ({}) } as R2Checksums,
      writeHttpMetadata: () => {},
    } as unknown as R2Object;
  }

  async head(key: string): Promise<R2Object | null> {
    const entry = this.objects.get(key);
    if (!entry) return null;
    return {
      key: entry.key,
      version: 'v1',
      size: entry.bytes.byteLength,
      etag: entry.etag,
      httpEtag: entry.httpEtag,
      uploaded: entry.uploaded,
      httpMetadata: entry.httpMetadata,
      customMetadata: {},
      storageClass: 'Standard',
      checksums: { toJSON: () => ({}) } as R2Checksums,
      writeHttpMetadata: () => {},
    } as unknown as R2Object;
  }

  async get(key: string): Promise<R2ObjectBody | null> {
    const entry = this.objects.get(key);
    if (!entry) return null;
    const copy = new Uint8Array(entry.bytes);
    return {
      key: entry.key,
      version: 'v1',
      size: copy.byteLength,
      etag: entry.etag,
      httpEtag: entry.httpEtag,
      uploaded: entry.uploaded,
      httpMetadata: entry.httpMetadata,
      customMetadata: {},
      storageClass: 'Standard',
      checksums: { toJSON: () => ({}) } as R2Checksums,
      writeHttpMetadata: () => {},
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(copy);
          controller.close();
        },
      }),
      bodyUsed: false,
      arrayBuffer: async () => copy.buffer.slice(copy.byteOffset, copy.byteOffset + copy.byteLength),
      text: async () => new TextDecoder().decode(copy),
      json: async <T = unknown>() => JSON.parse(new TextDecoder().decode(copy)) as T,
      blob: async () => new Blob([copy]),
      bytes: async () => copy,
    } as unknown as R2ObjectBody;
  }

  async delete(keys: string | string[]): Promise<void> {
    const list = Array.isArray(keys) ? keys : [keys];
    for (const k of list) {
      this.objects.delete(k);
    }
  }

  async list(options?: R2ListOptions): Promise<R2Objects> {
    const prefix = options?.prefix ?? '';
    const objects: R2Object[] = [];
    for (const entry of Array.from(this.objects.values()).sort((a, b) => a.key.localeCompare(b.key))) {
      if (!prefix || entry.key.startsWith(prefix)) {
        objects.push({
          key: entry.key,
          version: 'v1',
          size: entry.bytes.byteLength,
          etag: entry.etag,
          httpEtag: entry.httpEtag,
          uploaded: entry.uploaded,
          httpMetadata: entry.httpMetadata,
          customMetadata: {},
          storageClass: 'Standard',
          checksums: { toJSON: () => ({}) } as R2Checksums,
          writeHttpMetadata: () => {},
        } as unknown as R2Object);
      }
    }
    return {
      objects,
      truncated: false,
      delimitedPrefixes: [],
    };
  }
}

export class MockAi {
  readonly calls: { model: string; messages: { role: string; content: string }[] }[] = [];

  async run(model: string, input: { messages?: { role: string; content: string }[] }): Promise<{ response: string }> {
    const messages = input.messages ?? [];
    this.calls.push({ model, messages });
    const system = messages.find((m) => m.role === 'system')?.content ?? '';
    const user = messages.find((m) => m.role === 'user')?.content ?? '';

    if (user.includes('Reply with OK')) {
      return { response: 'OK' };
    }

    if (system.includes('summary')) {
      return { response: 'A crisp engineering summary of the article.' };
    }

    if (system.includes('Translate')) {
      const parsed = JSON.parse(user) as Record<string, unknown>;
      const transform = (val: unknown): unknown => {
        if (typeof val === 'string') {
          return val ? `Translated: ${val}` : '';
        }
        if (Array.isArray(val)) {
          return val.map(transform);
        }
        return val;
      };
      const translated = Object.fromEntries(Object.entries(parsed).map(([k, v]) => [k, transform(v)]));
      return { response: JSON.stringify(translated) };
    }

    return { response: 'OK' };
  }
}

export const TEST_ORIGIN = 'https://kvxin.top';
export const TEST_ADMIN_EMAIL = 'admin@example.com';
export const TEST_ADMIN_PASSWORD = 'StrongTestPassword!123';
export const TEST_AI_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

export function createTestEnv(overrides: Partial<ApiBindings> = {}) {
  const d1 = new MockD1Database();
  const kv = new MockKVNamespace();
  const r2 = new MockR2Bucket();
  const ai = new MockAi();

  const bindings: ApiBindings = {
    DB: d1 as unknown as D1Database,
    KV: kv as unknown as KVNamespace,
    MEDIA: r2 as unknown as R2Bucket,
    AI: ai as unknown as Ai,
    ADMIN_ORIGIN: TEST_ORIGIN,
    BLOG_SITE_URL: TEST_ORIGIN,
    SESSION_SECURE: 'true',
    ADMIN_EMAIL: TEST_ADMIN_EMAIL,
    ADMIN_PASSWORD: TEST_ADMIN_PASSWORD,
    ADMIN_NAME: 'Kvxin Admin',
    MEDIA_PREFIX: 'blog/',
    MEDIA_BUCKET_NAME: 'blog-media',
    AI_ENCRYPTION_KEY: TEST_AI_KEY,
    PUBLISH_KEEP_RELEASES: '2',
    ...overrides,
  };

  return { d1, kv, r2, ai, bindings };
}
