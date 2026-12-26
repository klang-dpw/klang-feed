/** The media of a package by what a person does with it: pictures to look at, examples to listen to, and the notes they play. */
import type { KlangPackage } from './manifest.ts';

export type Media = KlangPackage['media'][number];
export type Picture = Extract<Media, { type: 'image/webp' }>;
export type Recording = Extract<Media, { type: 'audio/flac' }>;
export type Example = Extract<Media, { role: 'example' }>;
/** What an example is heard against. */
export type Before = Extract<Media, { role: 'before' }>;

/** What an example's plugin was given to play. */
export type Notes = Extract<Media, { type: 'audio/midi' }>;

/** How a file of each type is named. */
export const ENDINGS: Readonly<Record<Media['type'], string>> = {
  'image/webp': 'webp',
  'audio/flac': 'flac',
  'audio/midi': 'mid',
};
/** Null for a type this reader doesn't know. */
export const endingOf = (type: unknown): string | null =>
  typeof type === 'string' && Object.hasOwn(ENDINGS, type) ? ENDINGS[type as Media['type']] : null;
export const isPicture = (media: Media): media is Picture => media.type === 'image/webp';
export const isRecording = (media: Media): media is Recording => media.type === 'audio/flac';
export const isNotes = (media: Media): media is Notes => media.type === 'audio/midi';

export const picturesOf = ({ media }: Pick<KlangPackage, 'media'>): Picture[] =>
  media.filter(isPicture);
/** Each example with what it is heard against, which an instrument has none of, and the notes it plays, where it plays any. */
export const examplesOf = ({
  media,
}: Pick<KlangPackage, 'media'>): {
  example: Example;
  before: Before | null;
  notes: Notes | null;
}[] =>
  media.flatMap((example) =>
    example.role === 'example'
      ? [
          {
            example,
            before:
              media.find(
                (each): each is Before => each.role === 'before' && each.sha256 === example.before,
              ) ?? null,
            notes:
              media.find((each): each is Notes => isNotes(each) && each.sha256 === example.notes) ??
              null,
          },
        ]
      : [],
  );
