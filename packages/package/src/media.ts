/** The media of a package by what a person does with it: pictures to look at, examples to listen to. */
import type { KlangPackage } from './manifest.ts';

export type Media = KlangPackage['media'][number];
export type Picture = Extract<Media, { type: 'image/webp' }>;
export type Recording = Extract<Media, { type: 'audio/flac' }>;
export type Example = Extract<Media, { role: 'example' }>;
/** What an example is heard against. */
export type Before = Extract<Media, { role: 'before' }>;

/** How a file of each type is named. */
export const ENDINGS: Readonly<Record<Media['type'], string>> = {
  'image/webp': 'webp',
  'audio/flac': 'flac',
};
/** Null for a type this reader doesn't know. */
export const endingOf = (type: unknown): string | null =>
  typeof type === 'string' && Object.hasOwn(ENDINGS, type) ? ENDINGS[type as Media['type']] : null;
export const isPicture = (media: Media): media is Picture => media.type === 'image/webp';
export const isRecording = (media: Media): media is Recording => media.type === 'audio/flac';

export const picturesOf = ({ media }: Pick<KlangPackage, 'media'>): Picture[] =>
  media.filter(isPicture);
/** Each example with what it is heard against, which an instrument has none of. */
export const examplesOf = ({
  media,
}: Pick<KlangPackage, 'media'>): { example: Example; before: Before | null }[] =>
  media.flatMap((example) =>
    example.role === 'example'
      ? [
          {
            example,
            before:
              media.find(
                (each): each is Before => each.role === 'before' && each.sha256 === example.before,
              ) ?? null,
          },
        ]
      : [],
  );
