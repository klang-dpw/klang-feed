/** Why a file is not a package this reader can use, in the words of klang-package/1 §6. `newer`: a later reader can. */
export class PackageProblem extends Error {
  readonly reason:
    | 'not-a-package'
    | 'newer'
    | 'layout'
    | 'too-large'
    | 'manifest'
    | 'unnamed'
    | 'missing'
    | 'digest'
    | 'signature'
    | 'permission';
  constructor(reason: PackageProblem['reason'], message: string) {
    super(message);
    this.name = 'PackageProblem';
    this.reason = reason;
  }
}
