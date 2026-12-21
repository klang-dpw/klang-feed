/**
 * Level 3: whether the maker still offers the files a package names, and anything newer. A newer release is work for a
 * person or an agent (install it, read its notes, take its picture), never taken over by itself: the digest in the
 * manifest is the promise the catalog makes.
 */
import { createHash } from 'node:crypto';
import type { KlangPackage } from '@klang-feed/package';
import { type GitHub, type Release, repositoryOf } from './github.ts';
import { before, isDue, type Look, type Report } from './report.ts';
import { type Answer, Larger, NotNow, Refused, reason, type Web } from './web.ts';

type Of = { readonly manifest: KlangPackage };
const DAILY = 20;
const WEEKLY = 6.5 * 24;

interface File {
  readonly url: string;
  readonly sha256: string;
  readonly bytes: number;
}

async function file(
  { url, sha256, bytes }: File,
  o: { web: Web; stated: () => Promise<string | null>; last: Report | null; now: Date },
): Promise<Look[]> {
  const gone = (found?: string, more: Partial<Look> = {}): Look => ({
    ...{ check: 'file.gone', about: url, found, saw: found === undefined ? 'right' : 'wrong' },
    ...more,
  });
  const changed = (saw: Look['saw'], more: Partial<Look> = {}): Look => ({
    ...{ check: 'file.changed', about: url, saw, expected: sha256, ...more },
  });
  // While it can't be had, what was known of its contents stands.
  const unseen = (look: Look): Look[] => [look, changed('nothing', { found: look.found })];
  const was = before(o.last, 'file.changed', url);
  let answer: Answer;
  try {
    answer = await o.web.ask(url, { method: 'HEAD' });
  } catch (error) {
    if (error instanceof NotNow) return unseen(gone(error.message, { saw: 'nothing' }));
    return unseen(gone(reason(error), { mayPass: !(error instanceof Refused) }));
  }
  const { status, header } = answer;
  if (status === 404 || status === 410 || status >= 500)
    return unseen(gone(`${status}`, { mayPass: true }));
  if (status !== 200) return unseen(gone(`${status}`, { saw: 'nothing' }));

  // The same size and the same mark of its server's as when it was last compared: the same file.
  const mark = `${header('content-length') ?? '?'} ${header('etag') ?? header('last-modified') ?? '?'}`;
  const compared = o.now.toISOString();
  if (
    was?.outcome === 'passes' &&
    was.mark === mark &&
    was.expected === sha256 &&
    o.now.getTime() - Date.parse(was.compared ?? '') < WEEKLY * 3_600_000
  )
    return [gone(), changed('right', { mark })];
  if ((await o.stated()) === sha256) return [gone(), changed('right', { mark, compared })];
  // Not stated, or stated to be another: only the file itself can say so.
  try {
    const is = await o.web.digest(url, bytes);
    return is === sha256
      ? [gone(), changed('right', { mark, compared })]
      : [gone(), changed('wrong', { compared, found: is })];
  } catch (error) {
    // One byte more than the package says is another file, whatever the rest of it is.
    if (error instanceof Larger)
      return [gone(), changed('wrong', { compared, found: error.message })];
    return [gone(), changed('nothing', { found: reason(error) })];
  }
}

/** The newest release of this plugin, where that isn't the one the package has. */
export function newer({ manifest }: Of, all: readonly Release[]): Release | null {
  const { release, updates } = manifest;
  if (!updates || updates.rolling) return null;
  const prefix = updates.tagPrefix ?? '';
  // Releases come newest first, but a project that maintains an old line publishes out of order: the date decides.
  const [newest] = all
    .filter((each) => !each.draft && !each.prerelease && each.tag_name.startsWith(prefix))
    .sort((a, b) => b.published_at.localeCompare(a.published_at));
  return newest &&
    newest.tag_name !== release?.tag &&
    newest.published_at.slice(0, 10) >= (release?.publishedAt ?? '')
    ? newest
    : null;
}

export async function files(
  entry: Of,
  o: { web: Web; github: GitHub; last: Report | null; now: Date },
): Promise<Look[]> {
  const { release, updates, install } = entry.manifest;
  const { github, last, now } = o;
  const repository = repositoryOf(updates?.repository);
  const releases = async () => (repository && (await github.releases(repository))) || [];

  const named = install.flatMap((way) => (way.how === 'ready-made' ? way.files : []));
  const looks = await Promise.all(
    named.flatMap(({ url, sha256, bytes }) => {
      const due = (check: 'file.gone' | 'file.changed') =>
        isDue(before(last, check, url), DAILY, now);
      if (!url || !(due('file.gone') || due('file.changed'))) return [];
      const stated = async () => {
        const all = await releases().catch(() => []);
        const asset = all
          .flatMap(({ assets }) => assets)
          .find((each) => each.browser_download_url === url);
        return asset?.digest?.replace(/^sha256:/, '') ?? null;
      };
      return [file({ url, sha256, bytes }, { ...o, stated })];
    }),
  );
  const found = looks.flat();

  if (
    repository &&
    updates &&
    isDue(before(last, 'release.newer', updates.repository), DAILY, now)
  ) {
    const look = { check: 'release.newer', about: updates.repository } as const;
    try {
      const next = newer(entry, await releases());
      found.push(
        next
          ? {
              ...look,
              saw: 'wrong',
              found: `${next.tag_name}, of ${next.published_at.slice(0, 10)}`,
            }
          : { ...look, saw: 'right' },
      );
    } catch (error) {
      if (!(error instanceof NotNow)) throw error;
      found.push({ ...look, saw: 'nothing', found: error.message });
    }
  }

  // Where a release is remade under its tag by design, the tag says nothing.
  const tagged = repository && release?.tag && !updates?.rolling ? release.tag : null;
  const source = install.find((way) => way.how === 'source');
  const about = `${repository} ${tagged}`;
  const pinned = createHash('sha256')
    .update(named.map(({ sha256 }) => sha256).join())
    .digest('hex')
    .slice(0, 12);
  if (repository && tagged && isDue(before(last, 'tag.moved', about), DAILY, now))
    found.push(await tag(repository, tagged, { ...o, about, commit: source?.commit, of: pinned }));
  return found;
}

async function tag(
  repository: string,
  name: string,
  o: {
    github: GitHub;
    last: Report | null;
    about: string;
    commit: string | undefined;
    /** The files it was first seen with. Where the package has others now, it was looked at anew, and its tag with it. */
    of: string;
  },
): Promise<Look> {
  const look = { check: 'tag.moved', about: o.about } as const;
  const was = before(o.last, 'tag.moved', o.about);
  const [seen, files] = was?.mark?.split(' ') ?? [];
  const first = o.commit ?? (files === o.of ? seen : undefined);
  try {
    const is = (await o.github.tags(repository))?.get(name);
    if (!is)
      return { ...look, saw: 'wrong', mayPass: true, found: 'there is no such tag any more' };
    if (first && is !== first)
      return { ...look, saw: 'wrong', expected: first, found: `it names ${is} now` };
    return { ...look, saw: 'right', mark: `${is} ${o.of}` };
  } catch (error) {
    return { ...look, saw: 'nothing', expected: was?.expected ?? undefined, found: reason(error) };
  }
}
