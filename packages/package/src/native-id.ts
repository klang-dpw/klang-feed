/** What a host knows a component by (klang-package/1 §3.6): one writing per format, so ids compare as text. */
export type Format = 'AU' | 'VST3' | 'CLAP';

const FORMS: Record<Format, RegExp> = {
  AU: /^[a-f0-9]{8}:[a-f0-9]{8}:[a-f0-9]{8}$/,
  VST3: /^[a-f0-9]{32}$/,
  CLAP: /^[^\p{Cc}]{1,1024}$/u,
};
export const isNativeId = (format: Format, id: string): boolean => FORMS[format].test(id);
/** How a component is named where formats are mixed, as in a receipt. */
export const componentKey = (format: Format, id: string): string => `${format}:${id}`;
