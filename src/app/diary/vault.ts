/**
 * Encryption for the diary. A random master secret encrypts the entries. It is stored only in
 * wrapped form, encrypted with a key stretched from the passcode, so the passcode can change
 * without encrypting every entry again.
 */
import type { Media } from './media';
import type { Sketch } from './sketch';

type Bytes = Uint8Array<ArrayBuffer>;

/** What is stored to let a passcode open the diary. None of it is secret. */
export interface Lock {
  version: 1;
  iterations: number;
  salt: string;
  iv: string;
  wrapped: string;
}

export interface Entry {
  date: string;
  text: string;
  /** Left out when nothing was drawn. */
  sketches?: Sketch[];
  /** Left out when there are no photos or videos. */
  media?: Media[];
}

const ITERATIONS = 600_000;
const PAD = 512;

const utf8 = (text: string): Bytes => new TextEncoder().encode(text) as Bytes;
const randomBytes = (length: number): Bytes => crypto.getRandomValues(new Uint8Array(length));

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

const fromBase64 = (text: string): Bytes =>
  Uint8Array.from(atob(text), (character) => character.charCodeAt(0));

async function passcodeKey(passcode: string, salt: Bytes, iterations: number): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey(
    'raw',
    utf8(passcode.normalize('NFKC')),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

async function wrap(master: Bytes, passcode: string, iterations: number): Promise<Lock> {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = await passcodeKey(passcode, salt, iterations);
  const wrapped = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, master);
  return {
    version: 1,
    iterations,
    salt: toBase64(salt),
    iv: toBase64(iv),
    wrapped: toBase64(new Uint8Array(wrapped)),
  };
}

/** Returns null when the passcode is wrong. */
async function unwrap(lock: Lock, passcode: string): Promise<Bytes | null> {
  const key = await passcodeKey(passcode, fromBase64(lock.salt), lock.iterations);
  try {
    return new Uint8Array(
      await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: fromBase64(lock.iv) },
        key,
        fromBase64(lock.wrapped),
      ),
    );
  } catch {
    return null;
  }
}

/** An open diary: seals and unseals entries for as long as it is kept around. */
export class Vault {
  private constructor(
    private readonly cipher: CryptoKey,
    private readonly naming: CryptoKey,
  ) {}

  static async create(passcode: string, iterations = ITERATIONS) {
    const master = randomBytes(32);
    const lock = await wrap(master, passcode, iterations);
    return { lock, vault: await Vault.from(master) };
  }

  static async open(lock: Lock, passcode: string): Promise<Vault | null> {
    const master = await unwrap(lock, passcode);
    return master && Vault.from(master);
  }

  /** Returns the lock for the new passcode, or null when the current one is wrong. */
  static async changePasscode(
    lock: Lock,
    current: string,
    next: string,
    iterations = ITERATIONS,
  ): Promise<Lock | null> {
    const master = await unwrap(lock, current);
    return master && wrap(master, next, iterations);
  }

  private static async from(master: Bytes): Promise<Vault> {
    const material = await crypto.subtle.importKey('raw', master, 'HKDF', false, ['deriveKey']);
    const derivation = (purpose: string) => ({
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new Uint8Array(),
      info: utf8(purpose),
    });
    const [cipher, naming] = await Promise.all([
      crypto.subtle.deriveKey(
        derivation('diary entries'),
        material,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt'],
      ),
      crypto.subtle.deriveKey(
        derivation('diary names'),
        material,
        { name: 'HMAC', hash: 'SHA-256', length: 256 },
        false,
        ['sign'],
      ),
    ]);
    return new Vault(cipher, naming);
  }

  /** The record name for a day: always the same, but it does not reveal the date. */
  async nameOf(date: string): Promise<string> {
    const digest = new Uint8Array(await crypto.subtle.sign('HMAC', this.naming, utf8(date)));
    return Array.from(digest.slice(0, 16), (byte) => byte.toString(16).padStart(2, '0')).join('');
  }

  async seal(name: string, entry: Entry): Promise<string> {
    const iv = randomBytes(12);
    let plain = utf8(JSON.stringify(entry));
    // Padding with spaces, which JSON ignores, blurs how much was written.
    const padded = new Uint8Array(Math.ceil(plain.length / PAD) * PAD).fill(32);
    padded.set(plain);
    plain = padded;
    const sealed = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: utf8(name) },
      this.cipher,
      plain,
    );
    return `${toBase64(iv)}.${toBase64(new Uint8Array(sealed))}`;
  }

  /** Encrypts a file. The result starts with the random part of the encryption. */
  async sealFile(name: string, bytes: Bytes): Promise<Bytes> {
    const iv = randomBytes(12);
    const options = { name: 'AES-GCM', iv, additionalData: utf8(name) };
    const sealed = await crypto.subtle.encrypt(options, this.cipher, bytes);
    const record = new Uint8Array(iv.length + sealed.byteLength);
    record.set(iv);
    record.set(new Uint8Array(sealed), iv.length);
    return record;
  }

  /** Throws when the file is damaged or was given another name. */
  async unsealFile(name: string, record: Bytes): Promise<Bytes> {
    const options = {
      name: 'AES-GCM',
      iv: record.subarray(0, 12),
      additionalData: utf8(name),
    };
    return new Uint8Array(await crypto.subtle.decrypt(options, this.cipher, record.subarray(12)));
  }

  /** Throws when the record is damaged or was moved from another name. */
  async unseal(name: string, record: string): Promise<Entry> {
    const [iv, sealed] = record.split('.');
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromBase64(iv), additionalData: utf8(name) },
      this.cipher,
      fromBase64(sealed),
    );
    return JSON.parse(new TextDecoder().decode(plain)) as Entry;
  }
}
