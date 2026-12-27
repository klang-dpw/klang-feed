/** Level 2: the addresses a person is sent to, and the project behind them. */
import { type KlangPackage, pagesOf, youtubeId } from '@klang-feed/package';
import { type GitHub, repositoryOf } from './github.ts';
import { before, isDue, type Look, type Report } from './report.ts';
import { NotNow, Refused, reason, type Web } from './web.ts';

type Of = { readonly manifest: KlangPackage };
const DAILY = 20;
const WEEKLY = 6.5 * 24;
/** The title of a page that says "200 OK" and isn't there. */
const HOLLOW =
  /\b404\b|not found|no longer (?:available|exists)|page (?:does not|doesn.t) exist|domain (?:name )?(?:is |may be )?(?:for sale|parked|expired)|buy this domain|account suspended|welcome to nginx/i;
const SIGN_IN = /\/(?:log-?in|sign-?in|auth|sso)(?:[/?.]|$)/i;

/** One address without what makes no difference to where it leads. */
const plain = (url: string) =>
  url
    .replace(/^https?:\/\/(?:www\.)?/, '')
    .replace(/#.*$/, '')
    .replace(/\/$/, '')
    .toLowerCase();

/** Its title, in steps that don't grow with how the page is written. */
function titleOf(page: string): string {
  const small = page.toLowerCase();
  const from = small.indexOf('>', small.indexOf('<title'));
  if (!small.includes('<title') || from < 0) return '';
  return page
    .slice(from + 1, from + 400)
    .split('<', 1)
    .join('')
    .trim();
}

/** A video's page says "200 OK" also where there is no video. This one says whether it is there, and may be shown elsewhere. */
const askingFor = (video: string) =>
  `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(video)}`;

export async function link(url: string, web: Web): Promise<Look[]> {
  const look = (check: Look['check'], found?: string, more: Partial<Look> = {}): Look => ({
    ...{ check, about: url, saw: found === undefined ? 'right' : 'wrong', found },
    ...more,
  });
  const unknown = (found: string): Look[] =>
    (['link.gone', 'link.hollow', 'link.moved'] as const).map((check) =>
      look(check, found, { saw: 'nothing' }),
    );
  try {
    if (youtubeId(url)) {
      const { status } = await web.ask(askingFor(url));
      if (status === 200) return [look('link.gone')];
      if (status === 429 || status >= 500) return unknown(`${status}`).slice(0, 1);
      const found = `${status}: there is no such video, or it may not be shown elsewhere`;
      return [look('link.gone', found, { mayPass: true })];
    }
    const {
      status,
      url: from,
      home,
      body,
    } = await web.ask(url, { headers: { accept: 'text/html,*/*;q=0.8' } });
    if (status === 404 || status === 410)
      return [look('link.gone', `${status}`, { mayPass: true })];
    if (status >= 500) return [look('link.gone', `${status}`, { mayPass: true })];
    const gone = look('link.gone');
    // Once is the weather. A place that always says so needs a person, as the next one does.
    if (status === 429)
      return [gone, look('link.hollow', '429: it asks us to wait', { mayPass: true })];
    if (status >= 400)
      return [gone, look('link.hollow', `${status}: it lets no program look, so a person has to`)];
    const title = titleOf(body.toString('utf8'));
    const hollow =
      (body.length === 0 && 'an empty page') ||
      (HOLLOW.test(title) && `a page called “${title}”`) ||
      (from !== url && SIGN_IN.test(new URL(from).pathname) && 'a sign-in') ||
      undefined;
    return [
      gone,
      look('link.hollow', hollow),
      look('link.moved', plain(home) === plain(url) ? undefined : home),
    ];
  } catch (error) {
    if (error instanceof NotNow) return unknown(error.message);
    return [look('link.gone', reason(error), { mayPass: !(error instanceof Refused) })];
  }
}

export async function links(
  { manifest }: Of,
  o: { web: Web; github: GitHub; last: Report | null; now: Date },
): Promise<Look[]> {
  const due = pagesOf(manifest).filter((url) =>
    isDue(before(o.last, 'link.gone', url), DAILY, o.now),
  );
  return (await Promise.all(due.map((url) => link(url, o.web)))).flat();
}

/** Whether the project is still there, and still the maker's to change. Asked weekly, as GitHub counts each question. */
export async function project(
  { manifest }: Of,
  o: { github: GitHub; last: Report | null; now: Date },
): Promise<Look[]> {
  const about = manifest.updates?.repository ?? manifest.links.source;
  const repository = repositoryOf(about);
  if (!repository || !isDue(before(o.last, 'repository.archived', about), WEEKLY, o.now)) return [];
  const look = (found?: string): Look => ({
    ...{ check: 'repository.archived', about, found },
    saw: found === undefined ? 'right' : 'wrong',
  });
  try {
    const is = await o.github.project(repository);
    if (!is) return [{ ...look('it is gone, or private'), mayPass: true }];
    if (is.archived) return [look('its maker archived it')];
    if (is.full_name.toLowerCase() !== repository.toLowerCase())
      return [look(`it is ${is.full_name} now`)];
    return [look()];
  } catch (error) {
    if (!(error instanceof NotNow)) throw error;
    return [{ ...look(error.message), saw: 'nothing' }];
  }
}
