/** Why a plugin's files are not used: they are not what their package says, or nobody could say what they are. */
export class ContentsProblem extends Error {
  readonly kind:
    | 'missing'
    | 'differs'
    | 'link'
    /** Its Info.plist says one thing to some readers and another to others. */
    | 'unclear'
    /** A program lies among its data. */
    | 'runs'
    | 'no-digest'
    | 'too-large'
    | 'licence'
    | 'unopened'
    | 'signed-otherwise'
    /** Apple couldn't be asked, or didn't say yes. */
    | 'unconfirmed';
  constructor(kind: ContentsProblem['kind'], message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'ContentsProblem';
    this.kind = kind;
  }
}
