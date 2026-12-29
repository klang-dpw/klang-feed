import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { examplesOf, FLAC_HEAD, isOnlySound, writeManifest } from '@klang-feed/package';
import { ONE, PICTURE } from '../../../packages/package/test/examples.ts';
import { add } from '../src/add.ts';
import { check } from '../src/check.ts';
import { controls, inWords, pictureOf, saves } from '../src/examples/index.ts';
import { loudness } from '../src/examples/loudness.ts';
import { forHost, readMidi, scoreOf, textOf, writeMidi } from '../src/examples/midi.ts';
import { flacOf, readSound, type Sound } from '../src/examples/sound.ts';
import { digestOf } from '../src/folder.ts';
import { make } from '../src/made.ts';
import { draft as newDraft } from '../src/new.ts';
import { beginPage, buildPage } from '../src/page.ts';
import { recover } from '../src/recover.ts';
import { sounds } from '../src/validate/sounds.ts';
import { fixturePackage, fixtureZip, host, makeFixture, root } from './fixture.ts';
import { Studio } from './studio.ts';

const top = mkdtempSync(join(tmpdir(), 'klang-example-'));
before(makeFixture);
after(() => rmSync(top, { recursive: true, force: true }));

const RATE = 48_000;
const fixture = join(root, 'build/Fixture.clap');
/** A second of two tones that fade, the second channel quieter. */
const music = (frames = RATE): Sound => ({
  channels: 2,
  samples: Float32Array.from({ length: frames * 2 }, (_, index) => {
    const t = (index >> 1) / RATE;
    const tone = Math.sin(2 * Math.PI * 330 * t) + Math.sin(2 * Math.PI * 1700 * t * t);
    return tone * 0.2 * Math.exp(-2 * t) * (index % 2 ? 0.5 : 1);
  }),
});
const floats = (path: string) => new Float32Array(new Uint8Array(readFileSync(path)).buffer);
const farthest = (one: Float32Array, other: (index: number) => number) =>
  one.reduce((most, value, index) => Math.max(most, Math.abs(value - other(index))), 0);

test('it is recorded as a DAW plays it: settled, without its delay, and with its tail over the start', async () => {
  const folder = join(top, 'record');
  mkdirSync(folder);
  const { samples } = music();
  writeFileSync(join(folder, 'in.f32'), new Uint8Array(samples.buffer));
  const trial = await host.record(fixture, 'org.example.slow', folder, ['gain=0.5']);
  assert.deepStrictEqual(trial, {
    how: 'answered',
    said: {
      ...{ host: 'klang-test-host/1', format: 'CLAP', processor: await host.mac() },
      ...{ channels: 2, frames: RATE, delay: 64 },
      ...{ programs: [], set: [{ id: '7', name: 'Gain', value: 0.5, says: '0.5' }] },
    },
  });
  assert.deepStrictEqual(floats(join(folder, 'before.f32')), samples);
  const at = (index: number) => samples[index] as number;
  assert.ok(
    farthest(
      floats(join(folder, 'example.f32')),
      (index) => 0.5 * (at(index) + at((index + RATE) % (RATE * 2))),
    ) < 1e-6,
  );
  const refused = async (...set: string[]) => {
    const asked = await host.record(fixture, 'org.example.right', folder, set);
    return asked.how === 'refused' ? asked.why : asked.how;
  };
  assert.strictEqual(
    await refused('Gain=5'),
    'Gain can’t be "5". The nearest is "2".'.replace('’', "'"),
  );
  assert.strictEqual(await refused('#7:=5'), '"5" is no number that Gain takes.');
  assert.match(await refused('Gain=loud'), /^Gain never says "loud"/);
  assert.match(await refused('Tone=1'), /^It has no control Tone/);
});

test('what no control says is heard too: settings that it saved are opened first', async () => {
  const folder = join(top, 'opened');
  mkdirSync(folder);
  assert.strictEqual((await host.settings(fixture, 'org.example.right', folder)).how, 'answered');
  const gain = new Float64Array([1]);
  assert.deepStrictEqual(readFileSync(join(folder, 'settings')), Buffer.from(gain.buffer));
  const { samples } = music();
  writeFileSync(join(folder, 'in.f32'), new Uint8Array(samples.buffer));
  gain[0] = 0.25;
  writeFileSync(join(folder, 'in.state'), new Uint8Array(gain.buffer));
  assert.strictEqual((await host.record(fixture, 'org.example.right', folder, [])).how, 'answered');
  const out = floats(join(folder, 'example.f32'));
  assert.ok(farthest(out, (index) => 0.25 * (samples[index] as number)) < 1e-6);
  // It is told that nobody waits for its sound: one that falls behind left holes in it.
  assert.strictEqual(
    (await host.record(fixture, 'org.example.hurried', folder, [])).how,
    'answered',
  );
  assert.deepStrictEqual(floats(join(folder, 'example.f32')), out);
  const refused = await host.record(fixture, 'org.example.refuses', folder, []);
  assert.match(refused.how === 'refused' ? refused.why : '', /^It doesn't open the settings/);
});

test('loudness is measured as ITU-R BS.1770 has it', () => {
  // Its own check: 997 Hz at 0 dB of full scale in one channel is −3.01 LUFS.
  const tone = (channels: number): Sound => ({
    channels,
    samples: Float32Array.from({ length: RATE * 3 * channels }, (_, index) =>
      Math.sin((2 * Math.PI * 997 * Math.floor(index / channels)) / RATE),
    ),
  });
  assert.ok(Math.abs((loudness(tone(1)) as number) + 3.01) < 0.01);
  assert.ok(Math.abs(loudness(tone(2)) as number) < 0.01);
  assert.strictEqual(loudness({ channels: 1, samples: new Float32Array(RATE) }), null);
  assert.strictEqual(loudness({ channels: 1, samples: new Float32Array(100).fill(1) }), null);
});

test('a FLAC holds the sound to its last bit, and nothing beside it', async () => {
  const flac = await flacOf(music(), 0, top);
  assert.ok(isOnlySound(flac.subarray(0, FLAC_HEAD)));
  assert.deepStrictEqual(await flacOf(music(), 0, top), flac);
  writeFileSync(join(top, 'read.flac'), flac);
  const { samples } = await readSound(join(top, 'read.flac'), { from: 0, seconds: 1 }, top);
  const { samples: was } = music();
  assert.ok(farthest(samples, (index) => was[index] as number) < 2 / 32_768);
  await assert.rejects(
    readSound(join(top, 'read.flac'), { from: 0.5, seconds: 1 }, top),
    /is 1.00 s long/,
  );
});

/** A maker’s folder with a plugin of the fixture’s, whose page has a source, and what it says. */
async function withPage(studio: Studio, id: string, ids: readonly string[]) {
  await studio.begin();
  const zip = fixtureZip('build/Fixture.clap', join(studio.top, 'fixture.zip'));
  const said = await fixturePackage({ id, revision: 1, bundle: 'build/Fixture.clap', ids, zip });
  const from = join(studio.top, 'theirs');
  mkdirSync(join(from, 'media'), { recursive: true });
  writeFileSync(join(from, 'media/window.webp'), PICTURE);
  const permission = { basis: 'own', reference: null, source: null } as const;
  const install = said.install.map((way) => ({ ...way, permission }));
  writeFileSync(
    join(from, 'manifest.json'),
    await writeManifest({ ...said, media: ONE.media, install }),
  );
  await add(studio.folder, from, { files: [zip] });
  assert.ok((await beginPage(studio.folder, id)).isNew);
  assert.ok(!(await beginPage(studio.folder, id)).isNew);
  const at = studio.folder.pageOf(id);
  const page = (await studio.folder.source(id)) ?? assert.fail();
  const say = (sounds: readonly object[], more: object = {}) =>
    writeFileSync(join(at, 'page.json'), JSON.stringify({ ...page, ...more, sounds }));
  return { at, page, say };
}
const tools = { host, web: null };

test('a plug-in’s own words are said without the brackets of markup, which stop a package', () => {
  const set = [{ id: '1', name: 'Env -> Filter', value: 0.5, says: '<50%>' }];
  const start = { program: 'Rain <- Snow', set, format: 'AU' as const, nativeId: 'aumu:abcd:efgh' };
  assert.strictEqual(inWords(start), 'Rain ← Snow, Env → Filter ‹50%›');
});

test('where a control is, is said as somebody would say it, and not as a host counts', () => {
  const said = (name: string, says: string) =>
    inWords({
      program: null,
      set: [{ id: '1', name, value: 0, says }],
      format: 'AU',
      nativeId: 'a',
    });
  for (const [name, says, is] of [
    ['Cutoff', '299.9999084', 'Cutoff 300'],
    ['Freq', '5000.0009766 Hz', 'Freq 5000 Hz'],
    ['Resonance', '0.4500000', 'Resonance 0.45'],
    ['Attack', '0.0012 s', 'Attack 0.0012 s'],
    ['Decay', '1.500x', 'Decay 1.5x'],
    ['Ratio', '4.0:1', 'Ratio 4:1'],
    ['Gain', '-6.0  dB', 'Gain -6 dB'],
    ['Trim', '-0.00 dB', 'Trim 0 dB'],
    ['input_gain', '+12.25 dB', 'input gain +12.25 dB'],
    ['Dry/Wet  ', '40 %', 'Dry/Wet 40 %'],
    ['Size', '0.85 0 - 1', 'Size 0.85'],
    ['Band 1 On', 'On', 'Band 1 On'],
    ['Red On', 'Off', 'Red Off'],
    ['Threshold (dB)', '-34.0', 'Threshold -34 dB'],
    ['Mode (Hz)', 'Low', 'Mode (Hz) Low'],
    ['Delay On', '1', 'Delay On'],
    ['On', 'On', 'On On'],
    ['Model', 'v1.2.30', 'Model v1.2.30'],
    ['Rate', '1/16', 'Rate 1/16'],
  ] as const)
    assert.strictEqual(said(name, says), is);
});

test('a page is built from its source, and a sound made again only where what it is made of changed', async () => {
  using studio = new Studio();
  const { folder } = studio;
  const id = 'acme/slow';
  const { at, page, say } = await withPage(studio, id, ['slow', 'right']);
  const stops = async () =>
    (await check(folder, new Map())).wrong.flatMap((each) => (each.stops ? [each.line] : []));
  // As it began it says what the package says.
  assert.deepStrictEqual(await buildPage(folder, id, tools), {
    ...{ draft: null, made: [], kept: [], failed: [], gone: [] },
  });
  assert.deepStrictEqual(await stops(), []);

  const tones = { ...{ sound: 'tones.flac', seconds: 1 }, credit: 'Nobody (CC0)' };
  writeFileSync(join(at, 'tones.flac'), await flacOf(music(), 0, studio.top));
  const sound = {
    ...{ title: 'Two tones!', listen: 'They come back half a second later' },
    ...{ plugin: 'slow', play: tones, set: ['Gain=0.5'] },
  };
  assert.deepStrictEqual((await controls(folder, { id, plugin: 'slow' }, tools))[0], {
    ...{ id: '7', name: 'Gain', least: '0', usual: '1', most: '2', now: '1' },
  });
  // Its fixture is a CLAP, and the test host shows a VST3's window.
  await assert.rejects(pictureOf(folder, { id, plugin: 'slow' }, tools), /no VST3 that this Mac/);
  const refused = async (one: object, why: RegExp) => {
    say([{ ...sound, ...one }]);
    const [failed] = (await buildPage(folder, id, tools)).failed;
    assert.match(failed?.why ?? '', why);
  };
  await refused({ plugin: undefined }, /Say which plugin: slow, right/);
  await refused({ plugin: 'right', set: [] }, /changes nothing/);
  await refused({ play: { ...tones, sound: 'lost.flac' } }, /It plays a file that isn’t in/);
  assert.match((await stops())[0] ?? '', /its sounds aren’t those/);

  // One that can't be made loses nobody theirs.
  const loud = { ...sound, title: 'Two tones?', set: ['Gain=1.5'] };
  say([sound, { ...loud, title: 'Lost', set: ['Gain=9'] }, loud]);
  const partly = await buildPage(folder, id, tools);
  assert.deepStrictEqual([partly.made.length, partly.failed[0]?.title], [2, 'Lost']);
  say([sound, loud]);
  const first = await buildPage(folder, id, tools);
  assert.deepStrictEqual(first.kept, ['Two tones!', 'Two tones?']);
  await add(folder, first.draft ?? assert.fail());
  assert.deepStrictEqual(await stops(), []);
  const newest = async () => {
    const of = (await folder.revisions()).at(-1) ?? assert.fail();
    return { of, made: await make(folder, of), recipes: await folder.recipes(of) };
  };
  const { made, recipes } = await newest();
  const [one = assert.fail(), two = assert.fail()] = examplesOf(made.manifest);
  // What both are heard against is there once, and the two files have names of their own.
  assert.deepStrictEqual(
    [made.media.size, recipes.length, one.before?.sha256 === two.before?.sha256],
    [4, 2, true],
  );
  assert.deepStrictEqual(
    [one.example.settings, one.example.version, one.example.matched, one.example.credit],
    ['Gain 0.5', '1.1.0', true, 'Example Audio'],
  );
  assert.deepStrictEqual(one.example.start, {
    ...{ program: null, set: [{ id: '7', name: 'Gain', value: 0.5, says: '0.5' }] },
    ...{ format: 'CLAP', nativeId: 'org.example.slow' },
  });
  assert.strictEqual(one.before?.credit, 'Nobody (CC0)');
  const heard = async (sha256: string) => {
    const path = join(studio.top, `${sha256}.flac`);
    writeFileSync(path, made.media.get(`media/${id}/${sha256}.flac`) ?? assert.fail());
    return loudness(await readSound(path, { from: 0, seconds: 1 }, studio.top)) as number;
  };
  const [wet, dry] = [await heard(one.example.sha256), await heard(one.before.sha256)];
  assert.ok(Math.abs(wet - dry) < 0.1 && Math.abs(dry + 18) < 0.1);

  // Other words make no other sound, and another setting makes one of them.
  const tagline = 'A better line.';
  const product = { ...page.product, tagline, goodFor: ['Tones that come back'] };
  say(
    [
      { ...sound, listen: 'Louder first' },
      { ...sound, title: 'Two tones?', set: ['Gain=1.2'] },
    ],
    {
      product,
    },
  );
  // Whoever has only words to change runs nobody's plugin for it, and is told what is missing.
  const silent = await buildPage(folder, id, { ...tools, records: false });
  assert.deepStrictEqual(
    [silent.kept, silent.made, silent.failed[0]?.why],
    [['Two tones!'], [], 'It has to be recorded first.'],
  );
  const second = await buildPage(folder, id, tools);
  assert.deepStrictEqual([second.made, second.kept], [['Two tones?'], ['Two tones!']]);
  await add(folder, second.draft ?? assert.fail());
  const later = await newest();
  const [again = assert.fail()] = examplesOf(later.made.manifest);
  assert.deepStrictEqual(
    [again.example.sha256, again.example.alt, later.made.manifest.product.tagline],
    [one.example.sha256, 'Louder first', tagline],
  );
  assert.strictEqual((await buildPage(folder, id, tools)).draft, null);
  // The source and the package tell the same of each sound, down to what it was made of.
  const other = { ...sound, title: 'Two tones?', set: ['Gain=1.2'] };
  for (const [one, two] of [
    [{ ...sound, listen: 'Other words' }, other],
    [{ ...sound, listen: 'Louder first', play: { ...tones, credit: 'Another' } }, other],
    [
      { ...sound, listen: 'Louder first' },
      { ...other, set: ['Gain=1.3'] },
    ],
  ] as const) {
    say([one, two], { product });
    assert.match((await stops())[0] ?? '', /its sounds aren’t those/);
  }
  // Words of one's own for where its controls are, and the plug-in's again once they are taken out.
  const settingsNow = async () => {
    const { draft } = await buildPage(folder, id, { ...tools, records: false });
    const { media } = JSON.parse(
      readFileSync(join(draft ?? assert.fail(), 'manifest.json'), 'utf8'),
    );
    return media.find((each: { title?: string }) => each.title === 'Two tones!').settings;
  };
  say([{ ...sound, listen: 'Louder first', settings: 'Quiet' }, other], { product });
  assert.strictEqual(await settingsNow(), 'Quiet');
  say([{ ...sound, listen: 'Now quieter' }, other], { product });
  assert.strictEqual(await settingsNow(), 'Gain 0.5');
  // Music from the web is asked for where it has to be played, and not to know that it was.
  const url = 'https://example.org/tones.flac';
  const web = { ...tones, sound: { url, sha256: digestOf(readFileSync(join(at, 'tones.flac'))) } };
  say([{ ...sound, play: web }, other], { product });
  assert.deepStrictEqual((await buildPage(folder, id, tools)).kept, ['Two tones!', 'Two tones?']);
  say([{ ...sound, play: web, set: ['Gain=0.4'] }, other], { product });
  assert.match((await buildPage(folder, id, tools)).failed[0]?.why ?? '', /web isn’t asked/);
  // What no package may say is refused before anything is played.
  say([sound], { product: { ...product, goodFor: Array(7).fill('Too much') } });
  await assert.rejects(buildPage(folder, id, tools), /goodFor/);
  say(Array(5).fill(sound));
  await assert.rejects(buildPage(folder, id, tools), /5 sounds/);
  say([sound], { product });
  assert.deepStrictEqual((await buildPage(folder, id, tools)).gone, ['Two tones?']);

  // Whoever says that both are equally loud is held to it.
  say([{ ...sound, asItIs: true }]);
  await add(folder, (await buildPage(folder, id, tools)).draft ?? assert.fail());
  const asItIs = await newest();
  const heardOf = async (matched: boolean) => {
    const media = asItIs.made.manifest.media.map((each) =>
      each.role === 'example' ? { ...each, matched } : each,
    );
    const manifest = { ...asItIs.made.manifest, media };
    const [look] = await sounds({ ...asItIs.made, manifest }, studio.top);
    return look?.found ?? look?.saw;
  };
  assert.strictEqual(await heardOf(false), 'right');
  assert.match((await heardOf(true)) ?? '', /equally loud, and it is 1\.\d dB quieter/);

  // How they were made is nowhere but in the folder: whoever lost it is told, and held up by nothing.
  await studio.approve();
  await studio.publish();
  // Nor does a draft that was begun before keep the number that was approved since.
  say([{ ...sound, asItIs: true, listen: 'Said better' }]);
  const { draft: better } = await buildPage(folder, id, { ...tools, records: false });
  const numbered = JSON.parse(readFileSync(join(better ?? assert.fail(), 'manifest.json'), 'utf8'));
  assert.strictEqual(numbered.revision, 5);
  for (const lost of ['publishers', 'drafts'])
    rmSync(join(folder.path, lost), { recursive: true, force: true });
  const { notes } = await recover(folder, studio.place.source);
  assert.match(notes.join(), /sound examples of acme\/slow/);
});

test('a sound says which settings it was made with, and is made again when they or their files change', async () => {
  using studio = new Studio();
  const { folder } = studio;
  const id = 'acme/drawn';
  const { at, say } = await withPage(studio, id, ['slow']);
  writeFileSync(join(at, 'tones.flac'), await flacOf(music(), 0, studio.top));
  const saved = await saves(folder, { id }, ['CLAP'], tools);
  assert.deepStrictEqual(Buffer.from(saved), Buffer.from(new Float64Array([1]).buffer));
  const drawn = (gain: number) =>
    writeFileSync(join(at, 'drawn.clap.state'), new Uint8Array(new Float64Array([gain]).buffer));
  drawn(0.5);
  writeFileSync(join(at, 'one.wav'), 'a sample');
  const sound = {
    ...{ title: 'Drawn', listen: 'They come back half a second later' },
    ...{ state: 'drawn.clap.state', files: ['one.wav'], settings: 'A curve that was drawn' },
    play: { sound: 'tones.flac', seconds: 1, credit: 'Nobody (CC0)' },
  };
  const built = async (one: object = {}) => {
    say([{ ...sound, ...one }]);
    return buildPage(folder, id, tools);
  };
  const why = async (one: object) => (await built(one)).failed[0]?.why ?? '';
  assert.match(await why({ settings: undefined }), /say in “settings” what its state holds/);
  assert.match(await why({ state: undefined }), /its “files” are for a “state”/);
  assert.match(await why({ files: ['lost.wav'] }), /isn’t in/);
  assert.match(await why({ state: 'drawn.vst3.state' }), /isn’t in/);
  writeFileSync(join(at, 'mine.clap.state'), '/Users/somebody/Music');
  assert.match(await why({ state: 'mine.clap.state' }), /names a folder in somebody’s home/);

  const first = await built();
  assert.deepStrictEqual([first.made, first.failed], [['Drawn'], []]);
  // What it opened is gone again.
  assert.ok(!existsSync('/private/tmp/klang-example'));
  await add(folder, first.draft ?? assert.fail());
  const of = (await folder.revisions()).at(-1) ?? assert.fail();
  const [one = assert.fail()] = examplesOf((await make(folder, of)).manifest);
  // Whoever starts from its controls wouldn't hear this, so it doesn't say where they are.
  assert.deepStrictEqual(
    [one.example.settings, one.example.start],
    ['A curve that was drawn', undefined],
  );
  assert.deepStrictEqual((await built({ listen: 'Twice' })).kept, ['Drawn']);
  writeFileSync(join(at, 'one.wav'), 'another sample');
  assert.deepStrictEqual((await built()).made, ['Drawn']);
  drawn(0.4);
  assert.deepStrictEqual((await built()).made, ['Drawn']);
});

test('an instrument plays its notes, from the very frame, in time', async () => {
  using studio = new Studio();
  const { folder } = studio;
  const id = 'acme/tuned';
  const { at, say } = await withPage(studio, id, ['tuned']);
  const score = scoreOf('bpm 120\nbeats 4\n0 A3 1 127\n1.5 A4 E5 0.5 64 # two keys\n');
  writeFileSync(join(at, 'phrase.mid'), writeMidi(score));
  say([
    {
      ...{ title: 'A phrase', listen: 'Two notes', set: [] },
      play: { notes: 'phrase.mid', credit: 'Nobody (CC0)' },
    },
  ]);
  const { draft } = await buildPage(folder, id, tools);
  await add(folder, draft ?? assert.fail());
  const { manifest, media } = await make(
    folder,
    (await folder.revisions()).at(-1) ?? assert.fail(),
  );
  const [{ example, before, notes } = assert.fail()] = examplesOf(manifest);
  assert.deepStrictEqual([before, example.frames, example.matched], [null, 2 * RATE, true]);
  const file = media.get(`media/${id}/${notes?.sha256}.mid`) ?? assert.fail();
  assert.deepStrictEqual(readMidi(file), score);
  // As 0.1 wrote down how one was made: without a key, and with its settings.
  const of = (await folder.revisions()).at(-1) ?? assert.fail();
  const old = (await folder.recipes(of)).map(({ key: _, ...each }) => ({ ...each, set: [] }));
  const written = join(of.folder, 'examples.json');
  const asItIs = readFileSync(written);
  writeFileSync(written, JSON.stringify({ format: 'klang-examples/1', examples: old }));
  assert.deepStrictEqual(
    (await folder.recipes(of)).map(({ key }) => key),
    [undefined],
  );
  writeFileSync(written, asItIs);
  // Another picture, and a new release, take the notes along with the sound.
  const picture = join(studio.top, 'another.webp');
  writeFileSync(picture, PICTURE);
  const now = new Date('2026-12-26T12:00:00Z');
  const again = await newDraft(folder, { id, files: [], pictures: [picture], host, now });
  assert.ok(examplesOf(again.manifest)[0]?.notes);
  rmSync(again.folder, { recursive: true });
  const zip = fixtureZip('build/Fixture.clap', join(studio.top, 'next.zip'));
  const next = await newDraft(folder, {
    ...{ id, files: [{ path: zip, url: null }], pictures: [], host, now },
  });
  assert.ok(examplesOf(next.manifest)[0]?.notes);

  // Raw, as the host plays it: silent before each note, at its full loudness only where the beat is told.
  const raw = join(studio.top, 'raw');
  mkdirSync(raw);
  writeFileSync(join(raw, 'in.notes'), forHost(score, 2 * RATE, RATE));
  assert.strictEqual((await host.record(fixture, 'org.example.tuned', raw, [])).how, 'answered');
  const heard = floats(join(raw, 'example.f32'));
  const peak = (from: number, to: number) =>
    heard.slice(from * 2, to * 2).reduce((most, each) => Math.max(most, Math.abs(each)), 0);
  assert.ok(Math.abs(peak(0, 480) - 0.5) < 1e-3);
  assert.strictEqual(peak(RATE / 2, RATE * 0.75), 0);
  assert.ok(Math.abs((heard[RATE * 1.5] as number) - (0.5 * 64) / 127) < 1e-3);
});

test('notes are read from any MIDI file, and written one way, as a file and as text', () => {
  const text = 'bpm 96\nbeats 8\n0 C2 1.5 100\n1.5 C3 Eb3 G3 0.5 70\n2 @10 C2 0.25 110\n';
  const score = scoreOf(text);
  assert.strictEqual(textOf(score), text);
  assert.deepStrictEqual(readMidi(writeMidi(score)), score);
  assert.deepStrictEqual(writeMidi(readMidi(writeMidi(score))), writeMidi(score));
  // Two tracks, a name, a note that ends by a silent one with no kind of its own, and another kind of event.
  const track = (...bytes: number[]) => [0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, bytes.length, ...bytes];
  const theirs = Uint8Array.from([
    ...[0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, 2, 0, 96],
    ...track(0, 0xff, 0x03, 2, 0x48, 0x69, 0, 0xff, 0x51, 3, 0x09, 0x27, 0xc0, 0, 0xff, 0x2f, 0),
    ...track(0, 0xc0, 5, 0, 0x90, 60, 90, 96, 60, 0, 0x81, 0x40, 0xff, 0x2f, 0),
  ]);
  assert.deepStrictEqual(readMidi(theirs), {
    ...{ bpm: 100, beats: 3 },
    notes: [{ at: 0, length: 1, key: 60, velocity: 90, channel: 1 }],
  });
  for (const [wrong, why] of [
    ['0 C3 1 90', /it begins after the end|Say how long/],
    ['bpm 96\nbeats 4\n5 C3 1 90', /begins after the end/],
    ['bpm 96\nbeats 4\n0 H3 1 90', /“H3” is no key/],
    ['bpm 96\nbeats 4\n0 C3 1 190', /from 1 to 127/],
    ['bpm 900\nbeats 4\n0 C3 1 90', /A tempo is from/],
    ['bpm 96\nbeats 4', /no note in it/],
  ] as const)
    assert.throws(() => scoreOf(wrong), why);
  assert.throws(() => readMidi(theirs.slice(0, 50)), /breaks off/);
});
