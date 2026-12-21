# The interfaces

**Draft of 21 December 2026.** Declarations: [interfaces.ts](interfaces.ts).

A feed is reached, written and trusted through three seams, and validated through a fourth. Each can be implemented
many ways without changing anything else: **the signature is the trust, the source only transport.** A feed can move
host (its writer goes on by the clock, [klang-feed/1 §4](../feed/klang-feed-1.md#4--making-a-feed)), add a mirror, or be read from a folder, and no reader changes.

| Interface    | Implementations                                                                                                    | Promises                                                                                                                                            |
| ------------ | ------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `FeedSource` | `https` (any static host, with an optional token sent only to that address), `folder` (a shared drive, a checkout) | Gives bytes, or `missing`, or `unchanged`; never a partial file as whole; refuses past `most` before holding the bytes. Knows nothing of signatures |
| `FeedStore`  | `folder`, a static site's branch, object storage                                                                   | One publisher at a time (`hold`); `holds` says whether a file is there with its digest; `put` replaces what is there; `commit` makes all new metadata visible at once and only after every target it names; `remove` takes away what isn't the feed's                                 |
| `TrustStore` | A folder per feed                                                                                                  | Saves accepted files all at once; one refresh at a time per feed (`hold`); never drops a file it holds because a rule refused a newer one           |
| `Check`      | The foundation's checks; a feed's own                                                                              | Reads what a package states; runs nothing from it; says `not-run` rather than guess                                                                 |

**Where a reader's rules run.** A reader applies the rules of [klang-feed/1 §5](../feed/klang-feed-1.md#5--reading-a-feed-the-rules-on-top-of-tuf)
between its `FeedSource` and its TUF client (on bytes as they arrive: the ceiling, the lengths, a bin's digest against
the index) and on the roles held in memory (the floor, the shape, the bin rule), never on files read back from its
`TrustStore`.

**A trust store that was damaged** is never begun again in silence, as an older feed would be believed then. A reader
that chooses to go on from the root and the floor it was built with keeps the damaged file, and says so in its log.

**Where the bytes are is no part of the signed feed.** A feed is added by its address, its mirrors, and where its
large files lie; an unsigned `feed.json` at the address may suggest more
(version 1 defines nothing in it). Changing a host needs no signature, and a
wrong address can only fail to deliver.
