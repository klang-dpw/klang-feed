/**
 * An approval composed (klang-feed/1 §3, §4): from what is offered, and the approvals before, to the exact bodies that
 * would be signed and the documents they name. No key and no clock: the same answer every time, so an approval can be
 * made again from the commit it names and compared, digest by digest.
 */
import { Metadata, MetadataKind, Targets } from '@tufjs/models';
import { type Catalog, type Policy, write } from '../documents.ts';
import {
  BIN_PREFIX,
  catalogPath,
  FEED,
  INDEX,
  MAX_BITS,
  PLUGIN_PATHS,
  POLICY,
  pluginPath,
  STATUS_PATH,
  sha256,
} from '../form.ts';
import {
  type Body,
  body,
  bodyOf,
  holds,
  inDays,
  isBy,
  keysOf,
  signaturesOf,
  standsFor,
} from './roles.ts';
import type { Keepers } from './root.ts';

export const APPROVAL_DAYS = 180;
const BIN_DAYS = 365;
/** A catalog part is closed well below the most a reader takes. */
const PART_BYTES = 8 * 1024 * 1024;

/** A file of a plugin, by its path in the feed (§3.2). */
export interface PluginFile {
  readonly path: string;
  readonly length: number;
  readonly sha256: string;
  readonly custom?: { readonly klang: Record<string, unknown> };
}
export interface ApprovalPlan {
  /** When it is made: every time in it follows from this. */
  readonly at: number;
  /** The highest version of each role signed so far, by name: `targets`, `plugins`, `bin-…`. Empty for the first. */
  readonly before: ReadonlyMap<string, Uint8Array>;
  readonly keepers: Keepers;
  /** For the life of the feed. */
  readonly bits: number;
  readonly packages: Catalog['packages'];
  readonly policy: Policy;
  readonly files: readonly PluginFile[];
  readonly source: { readonly repository: string; readonly commit: string } | null;
  readonly tool: { readonly name: string; readonly version: string };
  /** Withdrawals by status that whoever approves says were wrong, digest by digest (§4). */
  readonly notWithdrawn?: readonly string[];
}
export interface Composed {
  readonly version: number;
  /** What the approval's holders sign: the roles that changed, by name, `targets` always among them. */
  readonly roles: ReadonlyMap<string, Body>;
  /** The documents it names, by their path. */
  readonly documents: ReadonlyMap<string, Uint8Array>;
}

const target = ({ length, sha256: digest, custom }: Omit<PluginFile, 'path'>) => ({
  length,
  hashes: { sha256: digest },
  ...(custom ? { custom } : {}),
});
const document = (bytes: Uint8Array) => target({ length: bytes.length, sha256: sha256(bytes) });
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const byPath = <T extends { path: string }>(all: readonly T[]) =>
  [...all].sort((a, b) => (a.path < b.path ? -1 : 1));

function catalogOf(packages: Catalog['packages']): Map<string, Uint8Array> {
  const parts: Catalog['packages'][] = [[]];
  let size = 0;
  for (const each of [...packages].sort((a, b) => (a.manifest.id < b.manifest.id ? -1 : 1))) {
    const bytes = JSON.stringify(each).length;
    if (size && size + bytes > PART_BYTES) {
      parts.push([]);
      size = 0;
    }
    parts.at(-1)?.push(each);
    size += bytes;
  }
  return new Map(
    parts.map((packages, index) => {
      const part = index + 1;
      return [catalogPath(part), write('catalog', { format: 'klang-catalog/1', part, packages })];
    }),
  );
}

export function composeApproval(plan: ApprovalPlan): Composed {
  const { at, before, bits, files } = plan;
  const { approval, online } = plan.keepers;
  if (!Number.isInteger(bits) || bits < 1 || bits > MAX_BITS)
    throw new Error(`A feed’s bins are counted by 1 to ${MAX_BITS} bits.`);
  const expires = inDays(at, APPROVAL_DAYS);
  const next = (role: string) => {
    const file = before.get(role);
    return file ? bodyOf(file).version + 1 : 1;
  };
  /** One signed before that still says this, by the same keys, and lasts as long as this approval. */
  const stillGood = (role: string, says: Record<string, unknown>): Body | null => {
    const file = before.get(role);
    if (!file || !isBy(file, approval) || signaturesOf(file).length === 0) return null;
    const was = bodyOf(file);
    return Object.entries(says).every(([name, value]) => same(was[name], value)) &&
      was.expires >= expires
      ? was
      : null;
  };
  const roles = new Map<string, Body>();
  const role = (name: string, says: Record<string, unknown>): Body => {
    const was = stillGood(name, says);
    if (was) return was;
    const made = body('targets', next(name), inDays(at, BIN_DAYS), says);
    roles.set(name, made);
    return made;
  };

  const plugins = role('plugins', {
    targets: {},
    delegations: {
      keys: keysOf(approval),
      succinct_roles: { ...holds(approval), bit_length: bits, name_prefix: BIN_PREFIX },
    },
  });
  const { bit_length: was } = (
    (before.get('plugins') ? bodyOf(before.get('plugins') as Uint8Array) : plugins).delegations as {
      succinct_roles: { bit_length: number };
    }
  ).succinct_roles;
  if (was !== bits) throw new Error(`This feed’s bins are counted by ${was} bits, for its life.`);

  // The TUF library places each path, as every reader's will.
  const { signed } = Metadata.fromJSON(MetadataKind.Targets, {
    ...{ signed: JSON.parse(JSON.stringify(plugins)), signatures: [] },
  } as never);
  const succinct = signed instanceof Targets ? signed.delegations?.succinctRoles : undefined;
  if (!succinct) throw new Error('No bins.');
  const bins = new Map([...succinct.getRoles()].map((name) => [name, [] as PluginFile[]]));
  if (new Set(files.map(({ path }) => path)).size !== files.length)
    throw new Error('A file is in the feed twice.');
  for (const file of byPath(files)) {
    const form = pluginPath(file.path);
    if (!form || (form.sha256 !== null && form.sha256 !== file.sha256))
      throw new Error(`${file.path} is no path of a plugin’s file.`);
    bins.get(succinct.getRoleForTarget(file.path))?.push(file);
  }
  const index = {
    ...{ format: 'klang-bins/1' as const, plugins: standsFor(plugins) },
    bins: Object.fromEntries(
      [...bins].map(([name, all]) => [
        name,
        standsFor(
          role(name, { targets: Object.fromEntries(all.map((file) => [file.path, target(file)])) }),
        ),
      ]),
    ),
  };

  const documents = new Map([
    ...catalogOf(plan.packages),
    ...[[POLICY, write('policy', plan.policy)] as const, [INDEX, write('bins', index)] as const],
  ]);
  const version = next('targets');
  roles.set(
    'targets',
    body('targets', version, expires, {
      targets: Object.fromEntries([...documents].map(([path, bytes]) => [path, document(bytes)])),
      delegations: {
        keys: keysOf(approval, { keys: [online], threshold: 1 }),
        roles: [
          {
            ...{ name: 'status', ...holds({ keys: [online], threshold: 1 }) },
            ...{ terminating: true, paths: [STATUS_PATH] },
          },
          { name: 'plugins', ...holds(approval), terminating: true, paths: PLUGIN_PATHS },
        ],
      },
      'x-klang': {
        ...{ feed: FEED, source: plan.source, tool: plan.tool },
        ...(plan.notWithdrawn?.length ? { notWithdrawn: plan.notWithdrawn } : {}),
      },
    }),
  );
  return { version, roles, documents };
}
