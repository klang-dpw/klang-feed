/** Writing a klang-feed/1 feed: keys, roots, approvals, the daily roles, and publishing. */

export { storedAt } from '../form.ts';
export {
  APPROVAL_DAYS,
  type ApprovalPlan,
  type Composed,
  composeApproval,
  type PluginFile,
} from './approval.ts';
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
export {
  type ApprovedFeed,
  memoryTrust,
  type Published,
  type PublishOptions,
  publish,
  publishedRoles,
  readBack,
} from './publish.ts';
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
export { composeRoot, type Keepers, readRoot } from './root.ts';
export { folderStore } from './stores.ts';
