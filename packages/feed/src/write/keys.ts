/**
 * The keys that sign a feed (klang-feed/1 §1.2). A `Signer` is a contract: the key can lie in a file, on a hardware key,
 * or behind a program, and the writer never sees more of it than its public half and a signature.
 */
import { spawn } from 'node:child_process';
import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  type KeyObject,
  sign,
  verify,
} from 'node:crypto';
import json from '@tufjs/canonical-json';
import { sha256 } from '../form.ts';
import { NotWritten } from './problem.ts';

/** A public key as TUF writes it, and the name TUF gives it. */
export interface PublicKey {
  readonly id: string;
  readonly key: {
    readonly keytype: string;
    readonly scheme: string;
    readonly keyval: { readonly public: string };
  };
}
export interface Signer {
  readonly public: PublicKey;
  /** The signature of these bytes, in hexadecimal. */
  sign(bytes: Uint8Array): Promise<string>;
}
export type KeyKind = 'p256' | 'ed25519';

const kindOf = (key: KeyObject): KeyKind => {
  if (key.asymmetricKeyType === 'ed25519') return 'ed25519';
  if (key.asymmetricKeyDetails?.namedCurve === 'prime256v1') return 'p256';
  throw new NotWritten('A feed’s key is P-256 or Ed25519.');
};

export function publicKeyOf(pem: string | KeyObject): PublicKey {
  const given = typeof pem === 'string' ? createPublicKey(pem) : pem;
  // Written the one way: another program may have spelled its whole curve out, which not every reader takes.
  const object =
    kindOf(given) === 'p256'
      ? createPublicKey({ key: given.export({ format: 'jwk' }), format: 'jwk' })
      : given;
  const key =
    kindOf(object) === 'p256'
      ? {
          ...{ keytype: 'ecdsa', scheme: 'ecdsa-sha2-nistp256' },
          keyval: { public: String(object.export({ format: 'pem', type: 'spki' })) },
        }
      : {
          ...{ keytype: 'ed25519', scheme: 'ed25519' },
          keyval: {
            // The last 32 bytes of the DER form are the key itself.
            public: object.export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex'),
          },
        };
  return { id: idOf(key), key };
}
/** A key's id is the digest of the key, so that whoever knows the one knows the other. */
export const idOf = (key: PublicKey['key']): string =>
  sha256(new TextEncoder().encode(json.canonicalize(key)));

/** Whether this key signed these bytes. */
export function isSigned({ key }: PublicKey, bytes: Uint8Array, signature: string): boolean {
  const ed25519 = key.keytype === 'ed25519';
  try {
    const object = ed25519
      ? createPublicKey({
          key: Buffer.concat([ED25519, Buffer.from(key.keyval.public, 'hex')]),
          ...{ format: 'der', type: 'spki' },
        })
      : createPublicKey(key.keyval.public);
    return verify(ed25519 ? null : 'sha256', bytes, object, Buffer.from(signature, 'hex'));
  } catch {
    // No key, or no signature, as this scheme writes one.
    return false;
  }
}
/** What stands before the 32 bytes of an Ed25519 key in its DER form (RFC 8410). */
const ED25519 = Buffer.from('302a300506032b6570032100', 'hex');

/** A key that lies in a file, or was typed: PKCS #8 in PEM, with a passphrase or without. */
export function pemSigner(pem: string, passphrase?: string): Signer {
  const key = createPrivateKey({ key: pem, ...(passphrase === undefined ? {} : { passphrase }) });
  const digest = kindOf(key) === 'p256' ? 'sha256' : null;
  return {
    public: publicKeyOf(createPublicKey(key)),
    sign: async (bytes) => sign(digest, bytes, key).toString('hex'),
  };
}

/**
 * A key that a program holds: a hardware key, the Secure Enclave, a signing service. The bytes go to its standard input,
 * and its standard output is the signature: DER for P-256 over their SHA-256, 64 bytes for Ed25519. What it answers is
 * checked against the public key here, so a wrong key is found before anything is written.
 */
export function programSigner(publicPem: string, [program, ...args]: readonly string[]): Signer {
  if (!program) throw new Error('No program to sign with.');
  const object = createPublicKey(publicPem);
  const digest = kindOf(object) === 'p256' ? 'sha256' : null;
  return {
    public: publicKeyOf(object),
    sign: async (bytes) => {
      const signature = await new Promise<Buffer>((resolve, reject) => {
        const child = spawn(program, args, { stdio: ['pipe', 'pipe', 'inherit'] });
        const out: Buffer[] = [];
        child.stdout.on('data', (part: Buffer) => out.push(part));
        child.on('error', reject);
        child.stdin.on('error', reject);
        child.on('close', (code) =>
          code === 0
            ? resolve(Buffer.concat(out))
            : reject(new Error(`${program} signed nothing (it ended with ${code}).`)),
        );
        child.stdin.end(bytes);
      });
      if (!verify(digest, bytes, object, signature))
        throw new NotWritten(`${program} signed with another key.`);
      return signature.toString('hex');
    },
  };
}

/** The same key behind a passphrase, without which its file is no use to anyone. */
export const lockKey = (pem: string, passphrase: string): string =>
  String(
    createPrivateKey(pem).export({
      ...{ type: 'pkcs8', format: 'pem' },
      ...{ cipher: 'aes-256-cbc', passphrase },
    }),
  );
/** A new key, as PEM. */
export function makeKey(kind: KeyKind): string {
  const { privateKey } =
    kind === 'p256'
      ? generateKeyPairSync('ec', { namedCurve: 'P-256' })
      : generateKeyPairSync('ed25519');
  return String(privateKey.export({ type: 'pkcs8', format: 'pem' }));
}
