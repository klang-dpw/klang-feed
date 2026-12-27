/**
 * Videos of a plugin, which stay where they are: a package names each by its address. YouTube has many ways to write one, and
 * only one is taken here, so that every reader plays it, checks it and tells it from another alike.
 */
const YOUTUBE = /^https:\/\/www\.youtube\.com\/watch\?v=([A-Za-z0-9_-]{11})$/;
const ON_YOUTUBE =
  /^https:\/\/(?:[a-z0-9-]+\.)*(?:youtube(?:-nocookie)?\.com|youtu\.be)(?:[/?#]|$)/i;

/** Which of YouTube's videos it is; null: it is none, and whoever can't play it offers the address. */
export const youtubeId = (url: string): string | null => YOUTUBE.exec(url)?.[1] ?? null;

/** Whether it is of YouTube, and written in another way than the one. */
export const isOddlyWritten = (url: string): boolean =>
  ON_YOUTUBE.test(url) && youtubeId(url) === null;
