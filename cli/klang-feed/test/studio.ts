/** A studio with a feed of its own, in folders that are gone when the test is: packages with files that open. */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type FeedSource, feedId, folderTrust, openFeed } from '@klang-feed/feed';
import { makeKey, pemSigner } from '@klang-feed/feed/write';
import { type KlangPackage, writeManifest, writePackage } from '@klang-feed/package';
import { digestOf, ONE, PICTURE } from '../../../packages/package/test/examples.ts';
import { add } from '../src/add.ts';
import { prepare, sign } from '../src/approve.ts';
import type { Source } from '../src/commit.ts';
import { FeedFolder } from '../src/folder.ts';
import { writePages } from '../src/open.ts';
import { folderPlace, publishTo } from '../src/publish.ts';
import { firstRoot } from '../src/roots.ts';

export const START = Date.parse('2027-01-10T08:00:00Z');
export const DAY = 86_400_000;
export const BUNDLE = 'Example Gate.vst3';

export class Studio {
  readonly top = mkdtempSync(join(tmpdir(), 'klang-studio-'));
  readonly folder = new FeedFolder(join(this.top, 'feed'));
  readonly out = join(this.top, 'out');
  readonly place = folderPlace(this.out);
  keys = {
    root: pemSigner(makeKey('p256')),
    approval: pemSigner(makeKey('p256')),
    online: pemSigner(makeKey('ed25519')),
  };
  at = START;

  [Symbol.dispose](): void {
    rmSync(this.top, { recursive: true, force: true });
  }
  async begin(repository: string | null = null): Promise<void> {
    const { root, approval, online } = this.keys;
    const one = (key: typeof root) => ({ keys: [key.public], threshold: 1 });
    const keepers = { root: one(root), approval: one(approval), online: online.public };
    const first = await firstRoot({ name: 'Acme', keepers, signers: [root], at: this.at });
    await this.folder.begin({ bits: 3, repository }, first);
  }
  /** The plugin's own file: a ZIP with a bundle whose program is this text. */
  zip(code: string): string {
    const inside = join(this.top, `plugin-${digestOf(Buffer.from(code)).slice(0, 8)}`);
    // A ZIP holds the time its files were made: another one of the same would be another file.
    if (existsSync(`${inside}.zip`)) return `${inside}.zip`;
    mkdirSync(join(inside, BUNDLE, 'Contents/MacOS'), { recursive: true });
    writeFileSync(join(inside, BUNDLE, 'Contents/MacOS/gate'), code, { mode: 0o755 });
    writeFileSync(join(inside, BUNDLE, 'Contents/Info.plist'), '<plist><dict/></plist>');
    execFileSync('/usr/bin/ditto', ['-c', '-k', inside, `${inside}.zip`]);
    return `${inside}.zip`;
  }
  /** A package of it, as somebody would hand it over: with the plugin inside. `source`: the file it was built from. */
  async package(id: string, revision: number, code: string, source?: string): Promise<string> {
    const zip = this.zip(code);
    const bytes = readFileSync(zip);
    const [way] = ONE.install;
    if (way?.how !== 'ready-made') throw new Error('lost');
    const file = { ...way.files[0], url: null, bytes: bytes.length, sha256: digestOf(bytes) };
    const manifest = {
      ...{ ...ONE, id, revision },
      release: { ...ONE.release, version: `1.${revision}.0` },
      install: [{ ...way, files: [file], permission: source ? byLicence(source) : way.permission }],
    } as KlangPackage;
    const into = join(this.top, `${id.replace('/', '-')}-${revision}.klang-package`);
    await writePackage(into, await writeManifest(manifest), { pictures: [PICTURE], files: [zip] });
    return into;
  }
  async add(id: string, revision: number, code = `${id} ${revision}`): Promise<void> {
    await add(this.folder, await this.package(id, revision, code));
  }
  async approve(
    source: Source = null,
    notWithdrawn: readonly string[] = [],
  ): Promise<readonly string[]> {
    const prepared = await prepare(this.folder, { at: this.at, source, notWithdrawn });
    await sign(this.folder, prepared, [this.keys.approval]);
    return prepared.changes.lines;
  }
  publish(
    more: Partial<
      Pick<
        Parameters<typeof publishTo>[1],
        'history' | 'repair' | 'reports' | 'sure' | 'store' | 'source' | 'apart'
      >
    > = {},
  ) {
    const { online } = this.keys;
    const at = { online, web: null, at: this.at };
    return publishTo(this.folder, { ...this.place, ...at, reports: null, ...more });
  }
  /** Another Mac, that knows the feed by its first root alone. */
  async mac(source: FeedSource = this.place.source) {
    const root = (await this.folder.roots())[0] as Uint8Array;
    const trust = folderTrust(join(this.top, 'mac'));
    return {
      id: feedId(root),
      root,
      feed: openFeed({ root, source, trust, clock: () => this.at, floor: null, built: null }),
    };
  }
}

function byLicence(source: string) {
  const bytes = readFileSync(source);
  const its = { sha256: digestOf(bytes), bytes: bytes.length, archive: 'zip' } as const;
  return { basis: 'licence', reference: null, source: its } as const;
}

/** A maker with a folder of its own, in a feed that others send packages to. */
export const WHO = {
  ...{ format: 'klang-publisher/1', name: 'Example Audio', curates: false, website: null },
  ...{
    accounts: [{ name: 'acme-dev', id: 7 }],
    teams: ['ABCDE12345'],
    domain: null,
    contact: null,
  },
} as const;
export const PUBLISHER = 'publishers/acme/publisher.json';
export const at = (studio: Studio, path: string) => join(studio.folder.path, path);
export const change = (path: string, by: (text: string) => string) =>
  writeFileSync(path, by(readFileSync(path, 'utf8')));

/** Adds a revision as somebody proposes it: its file lies at an address, and not in the folder. */
export async function propose(studio: Studio, id: string, revision: number): Promise<void> {
  await studio.add(id, revision);
  const folder = studio.folder.folderOf(id, revision);
  change(join(folder, 'hosted.json'), (text) =>
    text.replace('"from": null', '"from": "https://acme.example/gate.zip"'),
  );
}
/** A feed others send packages to, with one of Acme's. */
export async function opened(): Promise<Studio> {
  const studio = new Studio();
  await studio.begin();
  change(at(studio, 'feed/feed.json'), (text) =>
    JSON.stringify({ ...JSON.parse(text), open: true, reserved: ['official'] }),
  );
  await propose(studio, 'acme/gate', 1);
  writeFileSync(at(studio, PUBLISHER), JSON.stringify(WHO));
  await writePages(studio.folder);
  return studio;
}
