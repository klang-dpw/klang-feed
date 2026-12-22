/** Level 6: whether the plugin may be offered, and everyone who made something is named. */
import type { KlangPackage } from '@klang-feed/package';
import { type GitHub, repositoryOf } from './github.ts';
import { before, isDue, type Look, type Report } from './report.ts';
import { NotNow } from './web.ts';

type Of = { readonly manifest: KlangPackage };
const WEEKLY = 6.5 * 24;
/** Licences that were read, by their SPDX names. A feed names more in feed.json, after a look at what they ask. */
const KNOWN = new Set([
  ...['MIT', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', 'Zlib', 'Unlicense', '0BSD'],
  ...['GPL-2.0', 'GPL-3.0', 'LGPL-2.1', 'LGPL-3.0', 'AGPL-3.0', 'MPL-2.0', 'CC0-1.0'],
]);
const COPYLEFT = /^A?GPL-/;
/** "GPL-3.0-or-later" and "GPL-3.0" are one text. */
const plain = (licence: string) =>
  licence
    .toLowerCase()
    .replace(/-?(?:only|or-later|licen[cs]e)$|\bv(?=\d)|[^a-z0-9]/g, '')
    .replace(/(?<=[a-z])v(?=\d)|0$/g, '');
const text = (licence: string) => licence.replace(/-(?:only|or-later)$/, '');

export async function rights(
  { manifest }: Of,
  o: {
    github: Pick<GitHub, 'project'>;
    last: Report | null;
    now: Date;
    licences: readonly string[];
  },
): Promise<Look[]> {
  const { licence, install, media, links } = manifest;
  const look = (check: Look['check'], found?: string): Look => ({
    ...{ check, about: null, found, saw: found === undefined ? 'right' : 'wrong' },
  });
  const hosted = install.flatMap((way) =>
    way.how === 'ready-made' && (way.permission || way.files.some(({ url }) => !url))
      ? [way.permission]
      : [],
  );
  const unfounded =
    (hosted.some((each) => !each) && 'a hosted file has no permission recorded') ||
    // Who made it may pass on their own as they like.
    (hosted.some((each) => each && each.basis !== 'own' && !each.source) &&
      COPYLEFT.test(licence.plugin ?? '') &&
      `a hosted file under ${licence.plugin} has no source beside it`) ||
    undefined;
  const nameless = media.find(({ credit }) => /^(?:unknown|n\/?a|none|-|\?)$/i.test(credit.trim()));
  const found = [
    look('rights.hosting', unfounded),
    look('rights.credit', nameless && `a picture or sound is credited to “${nameless.credit}”`),
    look(
      'rights.agreement',
      licence.mustAccept && !licence.texts.length
        ? 'its maker asks for a yes to a licence the package gives no text of'
        : undefined,
    ),
  ];

  const unknown = [licence.plugin, licence.source].find(
    (each) => each && !KNOWN.has(text(each)) && !o.licences.includes(each),
  );
  if (!licence.plugin) return [...found, look('rights.licence', 'the package names no licence')];
  if (unknown) {
    const meant = [...KNOWN].find((each) => plain(each) === plain(unknown));
    const why = meant ? `it is written ${meant}` : 'nobody here has read that one yet';
    return [...found, look('rights.licence', `${unknown}: ${why}`)];
  }
  const repository = repositoryOf(links.source);
  if (!repository || !licence.source) return [...found, look('rights.licence')];
  if (!isDue(before(o.last, 'rights.licence', null), WEEKLY, o.now)) return found;
  const said = { ...look('rights.licence'), expected: licence.source };
  try {
    const project = await o.github.project(repository);
    // That it is gone is another check's to say, once it is sure.
    if (!project) throw new NotNow('the project can’t be read');
    const states = project.license?.spdx_id ?? null;
    // Its words are not any known licence's to GitHub, so a person reads them.
    const unclear = states === null || states === 'NOASSERTION';
    if (unclear)
      found.push({
        ...said,
        saw: 'wrong',
        outcome: 'warns',
        found: 'GitHub can’t tell which it is',
      });
    else if (text(states) !== text(licence.source))
      found.push({ ...said, saw: 'wrong', found: `the project states ${states} now` });
    else found.push(said);
  } catch (error) {
    if (!(error instanceof NotNow)) throw error;
    found.push({ ...said, saw: 'nothing', found: error.message });
  }
  return found;
}
