/** Writing a klang-feed/1 feed: keys, roots, approvals, the daily roles, and publishing. */

export { storedAt } from '../form.ts';
export { hold } from '../hold.ts';
export {
  APPROVAL_DAYS,
  type ApprovalPlan,
  type Composed,
  composeApproval,
  type PluginFile,
} from './approval.ts';
export { filesSigned, highestOf, mustFollow, packageAt, type SignedBefore } from './follow.ts';
export {
  type KeyKind,
  lockKey,
  makeKey,
  type PublicKey,
  pemSigner,
  programSigner,
  publicKeyOf,
  type Signer,
} from './keys.ts';
export { fileOf, type Roles } from './online.ts';
export { Damaged, NotWritten } from './problem.ts';
export {
  type ApprovedFeed,
  goesWith,
  memoryTrust,
  type Published,
  type PublishOptions,
  publish,
  readBack,
} from './publish.ts';
export {
  type ApprovalThere,
  approvalIn,
  type History,
  type LyingThere,
  lyingIn,
  type PublishedNow,
  publishedIn,
  putBack,
  statusLeftIn,
} from './published.ts';
export {
  type Body,
  bodyOf,
  type Holders,
  isBy,
  signaturesOf,
  signed,
  signMore,
  standsFor,
} from './roles.ts';
export { areRoots, composeRoot, isWhatItTells, type Keepers, readRoot } from './root.ts';
export { type FileStore, folderStore, storedApart } from './stores.ts';
