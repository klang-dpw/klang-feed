/** A studio with a feed of its own, in folders that are gone when the test is: packages with files that open. */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { feedId, folderTrust, openFeed } from '@klang-feed/feed';
import { makeKey, pemSigner } from '@klang-feed/feed/write';
import { type KlangPackage, writeManifest, writePackage } from '@klang-feed/package';
import { digestOf, ONE, PICTURE } from '../../../packages/package/test/examples.ts';
import { add } from '../src/add.ts';
import { prepare, type Source, sign } from '../src/approve.ts';
import { FeedFolder } from '../src/folder.ts';
import { folderPlace, publishTo } from '../src/publish.ts';
import { firstRoot } from '../src/roots.ts';
import type { Reports } from '../src/validate/index.ts';

export const START = Date.parse('2027-01-10T08:00:00Z');
export const DAY = 86_400_000;
export const BUNDLE = 'Example Gate.vst3';

export class Studio {
  readonly top = mkdtempSync(join(tmpdir(), 'klang-studio-'));
  readonly folder = new FeedFolder(join(this.top, 'feed'));
  readonly out = join(this.top, 'out');
  readonly place = folderPlace(this.out);
  readonly keys = {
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
    await this.folder.begin(
      { format: 'klang-feed-folder/1', bits: 3, repository, licences: [] },
      first,
    );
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
  /** A package of it, as somebody would hand it over: with the plugin inside. */
  async package(id: string, revision: number, code: string): Promise<string> {
    const zip = this.zip(code);
    const bytes = readFileSync(zip);
    const [way] = ONE.install;
    if (way?.how !== 'ready-made') throw new Error('lost');
    const file = { ...way.files[0], url: null, bytes: bytes.length, sha256: digestOf(bytes) };
    const manifest = {
      ...{ ...ONE, id, revision },
      release: { ...ONE.release, version: `1.${revision}.0` },
      install: [{ ...way, files: [file] }],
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
  publish(more: { readonly repair?: boolean; readonly reports?: Reports } = {}) {
    const { online } = this.keys;
    const at = { online, web: null, at: this.at };
    return publishTo(this.folder, { ...this.place, ...at, reports: null, ...more });
  }
  /** Another Mac, that knows the feed by its first root alone. */
  async mac() {
    const root = (await this.folder.roots())[0] as Uint8Array;
    const trust = folderTrust(join(this.top, 'mac'));
    const { source } = this.place;
    return {
      id: feedId(root),
      root,
      feed: openFeed({ root, source, trust, clock: () => this.at, floor: null, built: null }),
    };
  }
}
