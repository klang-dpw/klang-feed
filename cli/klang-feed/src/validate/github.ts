/**
 * What GitHub says of a project. Its API answers sixty questions an hour from one address without a token, so each is
 * asked once a run, and once it says to wait nothing more is asked. Tags are read from the repository itself,
 * which has no such limit.
 */
import { type Answer, NotNow, reason, type Web } from './web.ts';

export interface Release {
  readonly tag_name: string;
  readonly prerelease: boolean;
  readonly draft: boolean;
  readonly published_at: string;
  readonly assets: readonly {
    readonly name: string;
    readonly size: number;
    readonly digest: string | null;
    readonly browser_download_url: string;
  }[];
}
export interface Project {
  readonly full_name: string;
  readonly archived: boolean;
  readonly license: { readonly spdx_id: string | null } | null;
}

const API = 'https://api.github.com';
const REPOSITORY = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?\/?$/;
/** `owner/name`, or null where it lies elsewhere. */
export function repositoryOf(url: string | null | undefined): string | null {
  const found = url && REPOSITORY.exec(url)?.[1];
  // A part of dots alone would lead somewhere else in GitHub's API, and with our token.
  return found && !found.split('/').some((part) => /^\.+$/.test(part)) ? found : null;
}

/** Until when it answers nothing more, by the clock on this wall. */
function until(header: Answer['header']): string {
  const at = Number(header('x-ratelimit-reset')) * 1000;
  const wait = at > 0 ? at : Date.now() + Number(header('retry-after')) * 1000;
  if (!Number.isFinite(wait) || !(header('x-ratelimit-reset') || header('retry-after')))
    return ' this hour';
  return ` until ${new Date(wait).toTimeString().slice(0, 5)}`;
}

export function createGitHub(web: Web, token?: string | undefined) {
  /** Why nothing more is asked. */
  let full: string | null = null;
  let own = token;
  const asked = new Map<string, Promise<unknown>>();
  const once = <T>(key: string, ask: () => Promise<T>): Promise<T> => {
    const known = (asked.get(key) as Promise<T> | undefined) ?? ask();
    asked.set(key, known);
    return known;
  };
  // One after the other, so that what one answer says (enough, or a token it doesn't know) counts for the next.
  let line: Promise<unknown> = Promise.resolve();
  const api = <T>(path: string): Promise<T | null> => {
    const turn = line.then(() => question<T>(path));
    line = turn.catch(() => null);
    return turn;
  };
  async function question<T>(path: string): Promise<T | null> {
    if (full) throw new NotNow(full);
    let answer: Answer;
    try {
      answer = await web.ask(`${API}${path}`, {
        maxBytes: 32 * 1024 * 1024,
        headers: {
          accept: 'application/vnd.github+json',
          ...(own ? { authorization: `token ${own}` } : {}),
        },
      });
    } catch (error) {
      throw new NotNow(`GitHub did not answer: ${reason(error)}`);
    }
    const { status, header, body, whole } = answer;
    if (status === 401 && own) {
      // One it doesn't know is worse than none: without one it answers, only less often.
      own = undefined;
      return question(path);
    }
    if (status === 429 || header('x-ratelimit-remaining') === '0' || header('retry-after'))
      // This answer may still be the last good one.
      full = `GitHub answers no more questions${until(header)}${own ? '' : ' to who isn’t signed in (GITHUB_TOKEN)'}`;
    if (status === 404 || status === 451) return null;
    const text = body.toString('utf8');
    // Closed by GitHub itself, which is about that project and nobody else's.
    if (status === 403 && !full && /block|disabled|dmca/i.test(text.slice(0, 4096))) return null;
    if (status !== 200) throw new NotNow(full ?? `GitHub answered ${status}`);
    if (!whole) throw new NotNow('GitHub’s answer is longer than we read');
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new NotNow('GitHub’s answer can’t be read');
    }
  }
  return {
    /** Newest first. Null: there is no such project any more. */
    releases: (repository: string) =>
      once(`releases ${repository}`, () =>
        api<Release[]>(`/repos/${repository}/releases?per_page=100`),
      ),
    project: (repository: string) =>
      once(`project ${repository}`, () => api<Project>(`/repos/${repository}`)),
    /** The commit each tag names. Null: the repository can't be read. */
    tags: (repository: string) =>
      once(`tags ${repository}`, async () => {
        const answer = await web.ask(
          `https://github.com/${repository}.git/info/refs?service=git-upload-pack`,
          { maxBytes: 32 * 1024 * 1024 },
        );
        // A private or deleted one asks for a name and password.
        if (answer.status === 401 || answer.status === 404) return null;
        if (answer.status !== 200) throw new NotNow(`GitHub answered ${answer.status}`);
        if (!answer.whole) throw new NotNow('its list of tags is longer than we read');
        const tags = new Map<string, string>();
        // A tag with a message has a line of its own, and one with `^{}` after it for the commit it names.
        for (const [, commit = '', tag = '', peeled] of answer.body
          .toString('utf8')
          .matchAll(/([0-9a-f]{40}) refs\/tags\/([^\n^]+)(\^\{\})?\n/g))
          if (peeled || !tags.has(tag)) tags.set(tag, commit);
        return tags;
      }),
  };
}
export type GitHub = ReturnType<typeof createGitHub>;
