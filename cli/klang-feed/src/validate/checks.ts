/** Every check of a package there is, by its name (spec/report). */
export type Outcome = 'stops' | 'warns' | 'notes';
/** Every check there is, with what it does when it finds something. */
export const CHECKS = {
  'form.schema': 'stops',
  'form.digest': 'stops',
  'form.duplicate': 'stops',
  'form.words': 'warns',
  'form.picture': 'warns',
  'link.gone': 'warns',
  'link.moved': 'notes',
  'link.hollow': 'warns',
  'repository.archived': 'warns',
  'file.gone': 'stops',
  'file.changed': 'stops',
  'tag.moved': 'stops',
  'release.newer': 'notes',
  'rights.licence': 'stops',
  'rights.agreement': 'stops',
  'rights.hosting': 'stops',
  'rights.credit': 'warns',
} as const satisfies Record<string, Outcome>;
export type Check = keyof typeof CHECKS;
/** What a person may take as it is: a warning, and a licence only where GitHub can't tell which it is. */
export const canAccept = (check: string): boolean =>
  check === 'rights.licence' ||
  (Object.hasOwn(CHECKS, check) && CHECKS[check as Check] === 'warns');
