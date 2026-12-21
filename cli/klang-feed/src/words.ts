/** Of what somebody else wrote, no more than fits: and never half a letter, which no reader of UTF-8 takes. */
export function shorter(said: string, most: number): string {
  if (said.length <= most) return said;
  const short = said.slice(0, most - 1);
  return `${/[\uD800-\uDBFF]$/.test(short) ? short.slice(0, -1) : short}…`;
}
