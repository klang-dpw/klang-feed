/** A feed made with the library itself, for its tests: keys, packages, approvals, and a clock that is given. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  inMemory,
  type KlangPackage,
  pack,
  readManifest,
  SUMS,
  writeManifest,
} from '@klang-feed/package';
import { ONE, PICTURE } from '../../package/test/examples.ts';
import { sha256 } from '../src/form.ts';
import { folderSource, type Policy, packagePath, type Status } from '../src/index.ts';
import {
  type ApprovalPlan,
  type ApprovedFeed,
  bodyOf,
  composeApproval,
  composeRoot,
  folderStore,
  type Keepers,
  makeKey,
  type PluginFile,
  pemSigner,
  publish,
  type SignedBefore,
  type Signer,
  signed,
} from '../src/write/index.ts';

export const START = Date.parse('2027-01-10T08:00:00Z');
export const DAY = 86_400_000;
export const NOTHING: Omit<Status, 'format' | 'at'> = { paused: [], withdrawn: [], unfit: [] };

export interface Made {
  readonly file: PluginFile;
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly manifest: KlangPackage;
  readonly digest: string;
}
/** A package of its own for each id and revision. */
export async function made(
  id: string,
  revision = 1,
  plugin?: Uint8Array<ArrayBuffer>,
): Promise<Made> {
  const manifest = await writeManifest({ ...ONE, id, revision });
  const read = await readManifest(manifest);
  const parts: Uint8Array[] = [];
  for await (const part of pack(
    manifest,
    { pictures: [PICTURE], files: plugin ? [inMemory(plugin)] : [] },
    SUMS,
  ))
    parts.push(part);
  const bytes = new Uint8Array(Buffer.concat(parts));
  return {
    ...{ bytes, manifest: read.manifest, digest: read.digest },
    file: {
      ...{ path: packagePath(id, revision), length: bytes.length, sha256: sha256(bytes) },
      custom: { klang: { id, revision, manifest: read.digest } },
    },
  };
}

/** Somebody's feed, in a folder that is gone when the test is. */
export class Feed {
  readonly folder = mkdtempSync(join(tmpdir(), 'klang-feed-test-'));
  readonly source = folderSource(this.folder);
  readonly store = folderStore(this.folder);
  readonly rootKeys = [1, 2, 3].map(() => pemSigner(makeKey('p256')));
  approvalKey = pemSigner(makeKey('p256'));
  onlineKey = pemSigner(makeKey('ed25519'));
  readonly roots: Uint8Array[] = [];
  readonly roles = new Map<string, Uint8Array>();
  documents: ReadonlyMap<string, Uint8Array> = new Map();
  approvals: Uint8Array[] = [];
  files: Made[] = [];
  at = START;

  [Symbol.dispose](): void {
    rmSync(this.folder, { recursive: true, force: true });
  }
  get keepers(): Keepers {
    return {
      root: { keys: this.rootKeys.map((each) => each.public), threshold: 2 },
      approval: { keys: [this.approvalKey.public], threshold: 1 },
      online: this.onlineKey.public,
    };
  }
  async root(signers: readonly Signer[] = this.rootKeys.slice(0, 2)): Promise<void> {
    const { keepers, at } = this;
    const before = this.roots.at(-1) ?? null;
    this.roots.push(await signed(composeRoot({ name: 'Studio', keepers, before, at }), signers));
  }
  policy(over: Partial<Policy> = {}): Policy {
    const by = Map.groupBy(this.files, (each) => each.manifest.id);
    return {
      format: 'klang-policy/1',
      packages: Object.fromEntries(
        [...by].map(([id, all]) => {
          const revisions = all.map((each) => each.manifest.revision).sort((a, b) => a - b);
          return [
            id,
            {
              ...{ offered: revisions.at(-1) ?? 1, earlier: revisions.slice(0, -1) },
              ...{ floor: 1, since: '2027-01-10T08:00:00Z', byItself: [] },
            },
          ];
        }),
      ),
      withdrawn: [],
      ...over,
    };
  }
  /** What was signed so far of the plugins' files, and the last policy. */
  get followed(): SignedBefore {
    const files = new Map<string, string>();
    for (const [role, bytes] of this.roles) {
      if (!role.startsWith('bin-')) continue;
      const { targets } = bodyOf(bytes) as unknown as {
        targets: Record<string, { hashes: { sha256: string } }>;
      };
      for (const [path, { hashes }] of Object.entries(targets)) files.set(path, hashes.sha256);
    }
    const policy = this.documents.get('policy.json');
    return { files, policy: policy ? JSON.parse(new TextDecoder().decode(policy)) : null };
  }
  compose(policy = this.policy(), notWithdrawn: readonly string[] = []) {
    return composeApproval(this.plan(policy, notWithdrawn));
  }
  plan(policy = this.policy(), notWithdrawn: readonly string[] = []): ApprovalPlan {
    return {
      ...{ at: this.at, before: this.roles, keepers: this.keepers, bits: 3, policy },
      followed: this.followed,
      packages: this.files
        .filter(({ manifest }) => policy.packages[manifest.id]?.offered === manifest.revision)
        .map(({ manifest, digest }) => ({ digest, manifest })),
      files: this.files.map(({ file }) => file),
      ...{ source: null, tool: { name: 'test', version: '1' }, notWithdrawn },
    };
  }
  async approve(policy = this.policy(), notWithdrawn?: readonly string[]): Promise<string[]> {
    const { roles, documents } = this.compose(policy, notWithdrawn);
    for (const [name, of] of roles) this.roles.set(name, await signed(of, [this.approvalKey]));
    this.documents = documents;
    this.approvals.push(this.roles.get('targets') as Uint8Array);
    return [...roles.keys()];
  }
  get approved(): ApprovedFeed {
    const { roots, roles, documents } = this;
    const files = this.files.map(({ file, bytes }) => {
      const open = async () => new Blob([bytes]).stream();
      return [file.path, { sha256: file.sha256, open }] as const;
    });
    return { roots, approvals: this.approvals, roles, documents, files: new Map(files) };
  }
  publish(status: Partial<typeof NOTHING> = {}, more: { anew?: boolean } = {}) {
    const { approved: feed, store, source, onlineKey: online, at } = this;
    return publish({
      ...{ feed, store, source, online, at },
      status: { ...NOTHING, ...status },
      ...more,
    });
  }
  version(role: string): number {
    const file = this.roles.get(role);
    return file ? bodyOf(file).version : 0;
  }
}
/** One that is out, with these packages. */
export async function outWith(...packages: Made[]): Promise<Feed> {
  const feed = new Feed();
  feed.files = packages;
  await feed.root();
  await feed.approve();
  await feed.publish();
  return feed;
}
