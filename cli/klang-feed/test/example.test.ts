import assert from 'node:assert/strict';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { examplesOf, FLAC_HEAD, isOnlySound, writeManifest } from '@klang-feed/package';
import { ONE, PICTURE } from '../../../packages/package/test/examples.ts';
import { add } from '../src/add.ts';
import { again, controls, example } from '../src/examples/index.ts';
import { loudness } from '../src/examples/loudness.ts';
import { flacOf, readSound, type Sound } from '../src/examples/sound.ts';
import { make } from '../src/made.ts';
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
      set: [{ id: '7', name: 'Gain', value: 0.5, says: '0.5' }],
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

test('an example goes into the plugin’s draft with how it was made, and is made again from that', async () => {
  using studio = new Studio();
  await studio.begin();
  const zip = fixtureZip('build/Fixture.clap', join(studio.top, 'fixture.zip'));
  const id = 'acme/slow';
  const said = await fixturePackage({
    ...{ id, revision: 1, bundle: 'build/Fixture.clap', ids: ['slow', 'right'], zip },
  });
  const from = join(studio.top, 'theirs');
  mkdirSync(join(from, 'media'), { recursive: true });
  writeFileSync(join(from, 'media/window.webp'), PICTURE);
  const permission = { basis: 'own', reference: null, source: null } as const;
  const manifest = {
    ...{ ...said, media: ONE.media },
    install: said.install.map((way) => ({ ...way, permission })),
  };
  writeFileSync(join(from, 'manifest.json'), await writeManifest(manifest));
  await add(studio.folder, from, { files: [zip] });

  const sound = join(studio.top, 'tones.flac');
  writeFileSync(sound, await flacOf(music(), 0, studio.top));
  const asked = {
    ...{ id, plugin: 'slow', sound, from: 0, seconds: 1, title: 'Two tones!', set: ['Gain=0.5'] },
    ...{ alt: 'They come back half a second later', credit: 'Nobody (CC0)', asItIs: false },
  };
  const tools = { host, web: null };
  assert.deepStrictEqual((await controls(studio.folder, { id, plugin: 'slow' }, tools))[0], {
    ...{ id: '7', name: 'Gain', least: '0', usual: '1', most: '2', now: '1' },
  });
  await assert.rejects(
    example(studio.folder, { ...asked, plugin: undefined }, tools),
    /--plugin: slow, right/,
  );
  await assert.rejects(
    example(studio.folder, { ...asked, plugin: 'right', set: [] }, tools),
    /changes nothing/,
  );
  const drafted = await example(studio.folder, asked, tools);
  const [{ example: one, before: dry } = assert.fail()] = examplesOf(drafted.manifest);
  assert.deepStrictEqual(
    [one.title, one.settings, one.version, one.matched, one.credit, dry?.credit],
    ['Two tones!', 'Gain 0.5', '1.1.0', true, 'Example Audio', 'Nobody (CC0)'],
  );
  const heard = async (name: string) =>
    loudness(
      await readSound(join(drafted.folder, 'media', name), { from: 0, seconds: 1 }, studio.top),
    );
  const [wet, was] = [await heard('two-tones.flac'), await heard('two-tones-before.flac')];
  assert.ok(
    Math.abs((wet as number) - (was as number)) < 0.1 && Math.abs((was as number) + 18) < 0.1,
  );

  // One whose title comes to the same name takes nothing of the first away.
  const aside = join(studio.top, 'aside');
  cpSync(drafted.folder, aside, { recursive: true });
  const other = { ...asked, title: 'Two tones?', set: ['Gain=1.5'] };
  const both = await example(studio.folder, other, tools);
  assert.strictEqual(examplesOf(both.manifest).length, 2);
  assert.strictEqual(
    readdirSync(join(both.folder, 'media')).length,
    new Set(both.manifest.media.map(({ sha256 }) => sha256)).size,
  );
  rmSync(both.folder, { recursive: true });
  cpSync(aside, drafted.folder, { recursive: true });

  // Another of the same title takes its place, with what it was heard against.
  const later = await example(studio.folder, { ...asked, set: ['Gain=0.5'], asItIs: true }, tools);
  assert.deepStrictEqual(
    later.manifest.media.map(({ role }) => role),
    ['interface', 'before', 'example'],
  );
  await add(studio.folder, later.folder);
  const of = (await studio.folder.revisions()).at(-1) ?? assert.fail();
  assert.strictEqual((await studio.folder.recipes(of)).length, 1);
  assert.strictEqual((await make(studio.folder, of)).media.size, 3);
  // Whoever says that both are equally loud is held to it.
  const made = await make(studio.folder, of);
  const saying = (matched: boolean) => ({
    ...made.manifest,
    media: made.manifest.media.map((each) =>
      each.role === 'example' ? { ...each, matched } : each,
    ),
  });
  const heardOf = async (matched: boolean) => {
    const [look] = await sounds({ ...made, manifest: saying(matched) }, studio.top);
    return look?.found ?? look?.saw;
  };
  assert.strictEqual(await heardOf(false), 'right');
  assert.match((await heardOf(true)) ?? '', /equally loud, and it is 1\.\d dB quieter/);
  await assert.rejects(again(studio.folder, { id, sounds: [zip] }, tools), /made of tones.flac/);
  const anew = await again(studio.folder, { id, sounds: [sound] }, tools);
  assert.deepStrictEqual(anew.manifest.media, later.manifest.media);

  // How they were made is nowhere but in the folder: whoever lost it is told, and held up by nothing.
  await studio.approve();
  await studio.publish();
  for (const lost of ['publishers', 'drafts'])
    rmSync(join(studio.folder.path, lost), { recursive: true });
  const { notes } = await recover(studio.folder, studio.place.source);
  assert.match(notes.join(), /sound examples of acme\/slow/);
  assert.strictEqual((await studio.folder.recipes(of)).length, 0);
});
