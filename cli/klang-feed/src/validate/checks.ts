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
  'id.lost': 'warns',
  'signer.changed': 'warns',
  'file.gone': 'stops',
  'file.changed': 'stops',
  'tag.moved': 'stops',
  'release.newer': 'notes',
  'bundle.missing': 'stops',
  'bundle.unsafe': 'stops',
  'bundle.signature': 'stops',
  'bundle.platform': 'stops',
  'bundle.measured': 'stops',
  'bundle.agreement': 'stops',
  'bundle.more': 'notes',
  'sound.level': 'warns',
  'id.wrong': 'stops',
  'works.kind': 'warns',
  'works.named': 'notes',
  'works.new': 'notes',
  'works.loads': 'stops',
  'works.sounds': 'stops',
  'works.silent': 'warns',
  'works.keeps': 'warns',
  'works.recall': 'notes',
  'works.state': 'warns',
  'works.controls': 'warns',
  'works.channels': 'warns',
  'works.delay': 'notes',
  'works.same-sound': 'notes',
  'works.untried': 'warns',
  'works.crashes': 'stops',
  'works.answers': 'warns',
  'works.auval': 'warns',
  'works.window': 'warns',
  'works.formats': 'notes',
  'rights.licence': 'stops',
  'rights.agreement': 'stops',
  'rights.hosting': 'stops',
  'rights.credit': 'warns',
} as const satisfies Record<string, Outcome>;
export type Check = keyof typeof CHECKS;
/**
 * What takes a Mac: opening a maker's files (4), and running what is in them (5). What it found stays true of a package
 * for as long as that is the same.
 */
export const levelOnMac = (check: string): 4 | 5 | null =>
  /^(?:bundle|sound)\./.test(check)
    ? 4
    : check.startsWith('works.') || check === 'id.wrong'
      ? 5
      : null;
/** What a person may take as it is: a warning, and a licence only where GitHub can't tell which it is. */
export const canAccept = (check: string): boolean =>
  check === 'rights.licence' ||
  (Object.hasOwn(CHECKS, check) && CHECKS[check as Check] === 'warns');
