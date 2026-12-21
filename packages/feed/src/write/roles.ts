/**
 * A role's file from its signed body, and back. A body is plain JSON until somebody signs it, so what will be signed can
 * be shown, compared and made again without a key.
 */
import json from '@tufjs/canonical-json';
import { bodyDigest, DAY, signedOf } from '../form.ts';
import { isSigned, type PublicKey, type Signer } from './keys.ts';

export type Body = Record<string, unknown> & {
  readonly _type: string;
  readonly version: number;
  readonly expires: string;
};
/** Who may sign for a role, and how many of them it takes. */
export interface Holders {
  readonly keys: readonly PublicKey[];
  readonly threshold: number;
}
interface Signature {
  readonly keyid: string;
  readonly sig: string;
}

/** A time as TUF and the feed's own documents write it: to the second, in UTC. */
export const timeOf = (at: number): string =>
  `${new Date(Math.floor(at / 1000) * 1000).toISOString().slice(0, 19)}Z`;
export const inDays = (at: number, days: number): string => timeOf(at + days * DAY);

export const body = (
  type: string,
  version: number,
  expires: string,
  rest: Record<string, unknown>,
): Body => ({ _type: type, spec_version: '1.0.31', version, expires, ...rest });

export const holds = ({ keys, threshold }: Holders) => ({
  keyids: keys.map(({ id }) => id),
  threshold,
});
export const keysOf = (...holders: Holders[]): Record<string, PublicKey['key']> =>
  Object.fromEntries(holders.flatMap(({ keys }) => keys).map(({ id, key }) => [id, key]));

/** Whether two bodies are one: signed as the same bytes. */
export const isSame = (a: Body, b: Body): boolean => bodyDigest(a) === bodyDigest(b);

const encoded = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));

/** The file: the body, and a signature from each signer beside those it has. Signing again replaces one's own. */
export async function signed(
  of: Body,
  signers: readonly Signer[],
  before: readonly Signature[] = [],
): Promise<Uint8Array> {
  const bytes = new TextEncoder().encode(json.canonicalize(of));
  const mine = await Promise.all(
    signers.map(async (each) => ({ keyid: each.public.id, sig: await each.sign(bytes) })),
  );
  const others = before.filter(({ keyid }) => !mine.some((each) => each.keyid === keyid));
  return encoded({ signatures: [...others, ...mine], signed: of });
}
/** One more person's signature on a file: how a root that takes two is signed, each on their own Mac. */
export const signMore = (file: Uint8Array, signer: Signer): Promise<Uint8Array> =>
  signed(bodyOf(file), [signer], signaturesOf(file));

export const bodyOf = (file: Uint8Array): Body => signedOf(file, 'A role') as Body;
/** Those that are written as one: a file can hold anything, and what is no signature is nobody's. */
export function signaturesOf(file: Uint8Array): readonly Signature[] {
  const { signatures } = JSON.parse(new TextDecoder().decode(file)) as { signatures?: unknown };
  const all = Array.isArray(signatures) ? (signatures as (Partial<Signature> | null)[]) : [];
  return all.filter(
    (each): each is Signature => typeof each?.keyid === 'string' && typeof each.sig === 'string',
  );
}
/** Whether enough of these keys' holders signed it: a signature that doesn't hold is nobody's. */
export function isBy(file: Uint8Array, { keys, threshold }: Holders): boolean {
  const bytes = new TextEncoder().encode(json.canonicalize(bodyOf(file)));
  const signatures = signaturesOf(file);
  const holders = new Map(keys.map((key) => [key.id, key]));
  const held = [...holders.values()].filter((key) =>
    signatures.some(({ keyid, sig }) => keyid === key.id && isSigned(key, bytes, sig)),
  );
  return held.length >= threshold;
}
/** What `bins/index.json` says of a role: its version, and the digest of its signed body. */
export const standsFor = (of: Body) => ({ version: of.version, signed: bodyDigest(of) });
