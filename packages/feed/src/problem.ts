/** Why a feed can't be read, or an act on it is refused, in the words of klang-feed/1 §6. */
export const KINDS = [
  ...['not-a-feed', 'newer', 'clock', 'missing', 'too-large', 'digest', 'malformed'],
  ...['ceiling', 'signature', 'version', 'expired', 'floor', 'delegations', 'top', 'bins'],
  ...['status', 'older', 'below-floor', 'not-offered', 'not-found', 'disagrees'],
  ...['withdrawn', 'no-way', 'paused', 'ask'],
] as const;
export type Kind = (typeof KINDS)[number];

/** The feed's own fault, or its answer. A failure of the network is no answer about the feed, and is never one. */
export class FeedProblem extends Error {
  readonly kind: Kind;
  constructor(kind: Kind, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'FeedProblem';
    this.kind = kind;
  }
}
