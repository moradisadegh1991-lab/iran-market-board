// Passphrase-encrypted personal-finance backup using standard WebCrypto (AES-256-GCM + PBKDF2-SHA256).
// Zero external dependencies; works identically in browsers, Android Capacitor WebView, and Node.js tests.

export interface EncryptedBackupEnvelope {
  readonly format: 'mali-man-encrypted-v1';
  readonly kdf: 'PBKDF2-SHA256';
  readonly iterations: number;
  readonly salt: string; // base64 (16 bytes)
  readonly iv: string;   // base64 (12 bytes)
  readonly ciphertext: string; // base64 (AES-GCM ciphertext + 16-byte tag)
  readonly createdAt: string;
}

const ITERATIONS = 150_000;

function toBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function fromBase64(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(b64, 'base64'));
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function deriveAesKey(passphrase: string, salt: Uint8Array, iterations: number, usage: KeyUsage[]): Promise<CryptoKey> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error('رمزنگاری مرورگر (WebCrypto) در این محیط در دسترس نیست.');
  const enc = new TextEncoder();
  const baseKey = await subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    usage,
  );
}

export function isEncryptedBackup(obj: unknown): obj is EncryptedBackupEnvelope {
  if (!obj || typeof obj !== 'object') return false;
  const o = obj as Record<string, unknown>;
  return (
    o.format === 'mali-man-encrypted-v1' &&
    o.kdf === 'PBKDF2-SHA256' &&
    typeof o.iterations === 'number' &&
    typeof o.salt === 'string' &&
    typeof o.iv === 'string' &&
    typeof o.ciphertext === 'string'
  );
}

/** Encrypts any JSON-serializable backup payload with a user passphrase (min 6 chars). */
export async function encryptBackup(payload: unknown, passphrase: string): Promise<EncryptedBackupEnvelope> {
  const pass = passphrase.trim();
  if (pass.length < 6) throw new Error('رمز پشتیبان باید حداقل ۶ نویسه باشد.');
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error('رمزنگاری مرورگر (WebCrypto) در این محیط در دسترس نیست.');

  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(pass, salt, ITERATIONS, ['encrypt']);
  const plain = new TextEncoder().encode(JSON.stringify(payload));
  const cipherBuf = await subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, plain);

  return {
    format: 'mali-man-encrypted-v1',
    kdf: 'PBKDF2-SHA256',
    iterations: ITERATIONS,
    salt: toBase64(salt),
    iv: toBase64(iv),
    ciphertext: toBase64(new Uint8Array(cipherBuf)),
    createdAt: new Date().toISOString(),
  };
}

/** Decrypts a `mali-man-encrypted-v1` backup envelope and returns the parsed JSON object. */
export async function decryptBackup<T = unknown>(envelope: EncryptedBackupEnvelope, passphrase: string): Promise<T> {
  const pass = passphrase.trim();
  if (!pass) throw new Error('رمز فایل پشتیبان را وارد کنید.');
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error('رمزنگاری مرورگر (WebCrypto) در این محیط در دسترس نیست.');

  const salt = fromBase64(envelope.salt);
  const iv = fromBase64(envelope.iv);
  const cipher = fromBase64(envelope.ciphertext);
  const iters = Math.max(10_000, Math.min(1_000_000, Math.round(envelope.iterations)));
  const key = await deriveAesKey(pass, salt, iters, ['decrypt']);

  try {
    const plainBuf = await subtle.decrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, cipher as BufferSource);
    return JSON.parse(new TextDecoder().decode(plainBuf)) as T;
  } catch {
    throw new Error('رمز فایل پشتیبان نادرست است یا فایل آسیب دیده است.');
  }
}
