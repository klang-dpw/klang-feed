/** What a sound of a page opens before it plays: settings that a plugin saved, and the files that they name. */

/** Many plugins save where their folders are, which has somebody's name in it: a feed is for everybody. */
export const namesAHome = (state: Uint8Array): boolean =>
  /\/Users\/|\/\0U\0s\0e\0r\0s\0/.test(Buffer.from(state).toString('latin1'));

/** Whether a file is the text that its name says. Settings are a plugin's own, and nobody else can read them. */
export function isOnlyText(name: string, bytes: Uint8Array): boolean {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    if (!name.endsWith('.xml')) JSON.parse(text);
    return !text.includes('\0');
  } catch {
    return false;
  }
}
