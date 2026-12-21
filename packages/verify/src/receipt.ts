/** `klang-receipt/4`: what was placed on a Mac, as its installer wrote it down (spec/receipt/klang-receipt-4.md). */
import { wrongWith } from '@klang-feed/package';
import * as z from 'zod/mini';

const digest = z.string().check(z.regex(/^[a-f0-9]{64}$/));
const item = z.object({
  root: z.enum(['plugins', 'library']),
  /** Below that folder, and never out of it, whatever the file says. */
  place: z.string().check(z.regex(/^(?!.*(?:^|\/)\.{0,2}(?:\/|$))[^\0]+$/s)),
  sha256: digest,
  /** The same item lay there before the installer came. */
  wasHere: z.optional(z.literal(true)),
});
export type Item = z.infer<typeof item>;

export const receiptSchema = z.object({
  format: z.literal('klang-receipt/4'),
  from: z.object({
    /** The feed's identity; null: a file a person sent, whose id is its sender's claim. */
    feed: z.nullable(digest),
    id: z.string(),
    revision: z.number().check(z.int(), z.minimum(1)),
    digest,
    signedBy: z.nullable(z.string().check(z.regex(/^[A-Z0-9]{10}$/))),
  }),
  name: z.string(),
  maker: z.string(),
  version: z.string(),
  of: z.array(digest),
  /** What takes this revision away once a feed withdraws it, files of other Macs too (klang-feed/1 §5.6, step 7). */
  named: z.array(digest),
  components: z.array(z.object({ format: z.string(), nativeId: z.string() })),
  plugins: z.record(z.string(), z.string()),
  signing: z.array(
    z.object({
      bundle: z.string(),
      level: z.string(),
      sealed: z.boolean(),
      team: z.nullable(z.string()),
      name: z.nullable(z.string()),
    }),
  ),
  installedAt: z.string().check(z.regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/)),
  items: z.array(item),
  /** The installer's own record. */
  'x-local': z.optional(z.looseObject({})),
});
export type Receipt = z.infer<typeof receiptSchema>;
/** Throws where it is none: one that can't be read is said, never taken for "nothing was placed". */
export function readReceipt(text: string): Receipt {
  const read = receiptSchema.safeParse(JSON.parse(text));
  if (!read.success) throw new Error(`Its ${wrongWith(read.error)}.`);
  return read.data;
}
