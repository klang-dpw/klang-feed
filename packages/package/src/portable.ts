/** klang-package/1 without a disk: what a package says and what it places, for a window or a server as for a tool. */
export {
  type Answer,
  type Answers,
  answersOf,
  firstPlacing,
  type Here,
  type Look,
  type Mac,
  notesBeside,
} from './answers.ts';
export { canonical } from './canonical.ts';
export { FLAC_HEAD, flacSound, isOnlySound } from './flac.ts';
export { pagesOf } from './links.ts';
export {
  isAddress,
  isMakersFile,
  type KlangPackage,
  type Left,
  manifestSchema,
  onDisk,
  type ReadManifest,
  type ReadyMade,
  readManifest,
  readManifestSchema,
  writeManifest,
} from './manifest.ts';
export {
  type Before,
  ENDINGS,
  type Example,
  examplesOf,
  isNotes,
  isPicture,
  isRecording,
  type Media,
  type Notes,
  type Picture,
  picturesOf,
  type Recording,
} from './media.ts';
export { MIDI_HEAD, midiDivision } from './midi.ts';
export { componentKey, type Format, isNativeId } from './native-id.ts';
export {
  type Architecture,
  bundlePlace,
  byVersion,
  type PackageBundle,
  type PackageFile,
  type Placing,
  placingOf,
} from './placing.ts';
export { plain } from './plain.ts';
export { PackageProblem } from './problem.ts';
export { wrongWith } from './said.ts';
export { type Tell, VOCABULARY, type Vocabulary } from './traits.ts';
export { youtubeId } from './videos.ts';
export { isOnlyPicture, webpParts, webpSize } from './webp.ts';
