const PBKDF2_ITERATIONS = 100_000;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function randomId(): string {
  return crypto.randomUUID();
}

export function randomHex(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return toHex(bytes);
}

export function toHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i]!.toString(16).padStart(2, '0');
  }
  return out;
}

export function fromHex(hex: string): Uint8Array {
  if (hex.length % 2 !== 0 || !/^[a-f0-9]*$/i.test(hex)) {
    throw new Error('Invalid hex string');
  }
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  return toHex(new Uint8Array(digest));
}

export function constantTimeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i]! ^ b[i]!;
  }
  return diff === 0;
}

export function constantTimeEqual(a: string, b: string): boolean {
  const bytesA = encoder.encode(a);
  const bytesB = encoder.encode(b);
  return constantTimeEqualBytes(bytesA, bytesB);
}

async function derivePbkdf2(password: string, saltHex: string, iterations = PBKDF2_ITERATIONS): Promise<Uint8Array> {
  const keyMaterial = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const saltBytes = fromHex(saltHex);
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBytes as BufferSource,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    256,
  );
  return new Uint8Array(bits);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomHex(16);
  const derived = await derivePbkdf2(password, salt, PBKDF2_ITERATIONS);
  return `pbkdf2$${PBKDF2_ITERATIONS}$${salt}$${toHex(derived)}`;
}

const DUMMY_SALT = '00112233445566778899aabbccddeeff';
const DUMMY_DIGEST = '0'.repeat(64);

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false;
  const iterations = Number.parseInt(parts[1]!, 10);
  const salt = parts[2]!;
  const expectedHex = parts[3]!;
  if (!Number.isInteger(iterations) || iterations < 10_000 || iterations > 1_000_000 || !/^[a-f0-9]{32}$/i.test(salt) || !/^[a-f0-9]{64}$/i.test(expectedHex)) {
    return false;
  }
  const actual = await derivePbkdf2(password, salt, iterations);
  const expected = fromHex(expectedHex);
  return constantTimeEqualBytes(actual, expected);
}

export async function verifyPasswordConstantTime(password: string, storedHash: string | null | undefined): Promise<boolean> {
  if (!storedHash) {
    await derivePbkdf2(password, DUMMY_SALT, PBKDF2_ITERATIONS);
    return constantTimeEqualBytes(fromHex(DUMMY_DIGEST), fromHex(DUMMY_DIGEST)) && false;
  }
  return verifyPassword(password, storedHash);
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

function fromBase64(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function importAesKey(hexKey64: string, usage: KeyUsage): Promise<CryptoKey> {
  if (!/^[a-f0-9]{64}$/i.test(hexKey64)) {
    throw new Error('Invalid AES encryption key');
  }
  const keyBytes = fromHex(hexKey64);
  return crypto.subtle.importKey('raw', keyBytes as BufferSource, { name: 'AES-GCM' }, false, [usage]);
}

export async function encryptSecret(plaintext: string, hexKey64: string): Promise<string> {
  const key = await importAesKey(hexKey64, 'encrypt');
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoder.encode(plaintext));
  return `${toBase64(iv)}.${toBase64(new Uint8Array(encrypted))}`;
}

export async function decryptSecret(payload: string, hexKey64: string): Promise<string> {
  const parts = payload.split('.');
  if (parts.length !== 2) throw new Error('Invalid encrypted secret format');
  const iv = fromBase64(parts[0]!);
  const cipherBytes = fromBase64(parts[1]!);
  const key = await importAesKey(hexKey64, 'decrypt');
  const decrypted = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, cipherBytes as BufferSource);
  return decoder.decode(decrypted);
}
