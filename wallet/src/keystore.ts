// The seed, encrypted at rest with WDK's own secret box (@tetherto/wdk-utils: scrypt, then AES-256-GCM),
// and a key derived from it that seals the human's records (caps, approvals, the agent binding), so
// that editing those files without the passphrase is detected rather than obeyed.
import WDK from '@tetherto/wdk';
import { decrypt, encrypt, type EncryptedPayload } from '@tetherto/wdk-utils';
import { createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { join } from 'node:path';
import { FILE, WalletError, readText } from './files.ts';

// OWASP's scrypt floor for passwords: N=2^17, r=8, p=1 (128 MiB, a few hundred milliseconds).
const SCRYPT = { N: 2 ** 17, r: 8, p: 1 };
export const MIN_PASSPHRASE = 8;

export interface KeystoreFile {
  kind: 'utopia-wallet-keystore';
  version: 1;
  created: string;
  box: EncryptedPayload; // scrypt + AES-256-GCM, as @tetherto/wdk-utils encrypt() returns it
  human?: EncryptedPayload | null; // where an agent made it: of the passphrase that its human chose (boxFor), or null while they haven't
}

export function newMnemonic(): string {
  return WDK.getRandomSeedPhrase(12);
}

export function normalizeMnemonic(m: string): string {
  return m.normalize('NFKD').trim().toLowerCase().split(/\s+/).join(' ');
}

export function sealSeed(mnemonic: string, passphrase: string, now = new Date()): KeystoreFile {
  if (passphrase.length < MIN_PASSPHRASE) throw new WalletError(`The passphrase must have at least ${MIN_PASSPHRASE} characters.`);
  if (!WDK.isValidSeed(mnemonic)) throw new WalletError('That is not a valid BIP-39 seed phrase.');
  return { kind: 'utopia-wallet-keystore', version: 1, created: now.toISOString(), box: encrypt(mnemonic, passphrase, SCRYPT) };
}

export function openSeed(file: KeystoreFile, passphrase: string): string {
  if (file?.kind !== 'utopia-wallet-keystore' || file.version !== 1) throw new WalletError('The keystore file is not a Utopia wallet keystore.');
  try {
    return decrypt(file.box, passphrase);
  } catch {
    throw new WalletError('Wrong passphrase, or the keystore is damaged.');
  }
}

// ---------- Passphrases ----------

export const newPassphrase = (): string => randomBytes(24).toString('base64url');

/** The passphrase of a wallet that an agent made by itself. It lies beside the wallet, so it keeps nobody out who reads
 *  this folder: what protects that wallet is how little it holds. */
export const keptPassphrase = async (home: string): Promise<string | undefined> => (await readText(join(home, FILE.passphrase)))?.trim() || undefined;

/** The passphrase that opens the wallet there without asking anybody: the one beside it, since the environment may have
 *  that of another wallet; else, the environment's. */
export const knownPassphrase = async (home: string): Promise<string | undefined> => (await keptPassphrase(home)) || process.env.UTOPIA_WALLET_PASSPHRASE || undefined;

/** Shows later that somebody knows a passphrase, without keeping it: a box that only it opens. */
export function boxFor(passphrase: string): EncryptedPayload {
  if (passphrase.length < MIN_PASSPHRASE) throw new WalletError(`The passphrase must have at least ${MIN_PASSPHRASE} characters.`);
  return encrypt('utopia-wallet', passphrase, SCRYPT);
}
export function opens(box: EncryptedPayload, passphrase: string): boolean {
  try {
    return decrypt(box, passphrase) === 'utopia-wallet';
  } catch {
    return false;
  }
}

// ---------- Sealed records ----------

export function recordKey(mnemonic: string): Buffer {
  return Buffer.from(hkdfSync('sha256', Buffer.from(mnemonic, 'utf8'), 'utopia-wallet', 'records-v1', 32));
}

function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') {
    const entries = Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== undefined);
    return `{${entries.sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => `${JSON.stringify(k)}:${canonical(x)}`).join(',')}}`;
  }
  return JSON.stringify(v);
}

function mac(key: Buffer, value: object): string {
  const { mac: _, ...rest } = value as { mac?: string };
  return createHmac('sha256', key).update(canonical(rest)).digest('hex');
}

export function seal<T extends object>(key: Buffer, value: T): T & { mac: string } {
  return { ...value, mac: mac(key, value) };
}

export function isSealed(key: Buffer, value: { mac?: string } | undefined): boolean {
  if (!value || typeof value.mac !== 'string' || !/^[0-9a-f]{64}$/.test(value.mac)) return false;
  return timingSafeEqual(Buffer.from(value.mac, 'hex'), Buffer.from(mac(key, value), 'hex'));
}
