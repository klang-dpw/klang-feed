# Conformance

Vectors that every reader of these specifications must answer as stated, and a harness that runs a reader against
them. A reader that fails a vector has a bug, or the specification does: either is fixed before release.

```sh
npm install
npm run conformance                 # every vector, with both kinds of reader below
node conformance/run.mjs feed       # one kind, with the reference reader
node conformance/run.mjs feed --feed-reader path/to/your-reader.mjs
npm run vectors                     # make the vectors again (see make/all.mjs about committing them)
node conformance/make/feeds.mjs <name> …   # or some of the feeds
```

## Feeds

`vectors/feed/<name>/`: `root.json` (the root a reader starts from), `s1/`, `s2/` … (feed states, each a whole feed:
`metadata/` and `targets/`), and `vector.json`:

```json
{ "says": "…", "floor": { "version": 2, "signed": "<digest of targets' signed body>" } | null,
  "built": "<optional: when the reader was built, §5>",
  "steps": [ { "serve": "s1", "at": "2030-01-01T00:00:00Z", "action": "install",
               "id": "example-audio/example-eq", "revision": 3, "place": "maker", "expect": { "ok": true, "sha256": "…" } } ] }
```

A reader keeps one trust store for all the steps of a vector, and reads each step's feed state at the step's time
(`at`: the reader's clock for that step, also for TUF's expiry checks). Actions:

| Action | Answer |
| --- | --- |
| `refresh` | `{ "ok": true }` |
| `offered` | `{ "offered": [ids, sorted], "status": "current" }`: what the feed offers (§3.1); `"unknown"` where its status can't be used |
| `install` | `{ "ok": true, "sha256": "<the package file's digest>" }`, by the steps of §5.6. `place` is where its files come from. Where given: `installed`, the revision the Mac has; `processor` (else `arm64`); `goingBack`, a person chose it; `byItself`, nobody did |
| `lookup` | `{ "found": true, "sha256": "…" }` or `{ "found": false }`, for a path of a plugin's files |

Any of them may answer `{ "refused": "<kind>" }`, a kind of [klang-feed/1 §6](../spec/feed/klang-feed-1.md#6--problems).
Every step's answer must equal the expected one exactly: each vector has one fault, so one kind is right.

The ceilings of a bin (8 MiB), of the catalog and of the policy (16 MiB) have no vector, for their size.

Feed vectors use test keys and a clock in 2030; their private keys are thrown away when they are made.

## Packages

`vectors/package/*.klang-package` and `answers.json`: for each file, `{ "digest", "left" }` for a package a reader
must read (with the parts it must leave out, as `<what>:<word>`), or `{ "refused": "<kind>" }` with a kind of
[klang-package/1 §6](../spec/package/klang-package-1.md#6--problems). A reader module exports
`read(bytes) → { ok: true, digest, left } | { refused }`; it reads every carried file to its end.

They are made by [make/packages.mjs](make/packages.mjs) with a packer written from the specification alone. The ceilings
of 64 MiB of pictures and 4 GB for a file have no vector, as it would be as large. A signature is never checked here, as
that takes a maker's certificate: a reader that checks them is tried with its own.

## Answers

`vectors/answers/*.json`: a `manifest`, a `mac` (`{ processor, macos }` or null) and what is `here` (`{ told, signing }` or
null), with what a reader answers by [klang-package/1 §8](../spec/package/klang-package-1.md#8--may-it-go-on-this-mac-and-what-must-the-person-know-first):
`{ answers: [{ kind, tell, says, known }], looks: [{ by, version }] }`, in its order. A reader module exports
`answer({ manifest, mac, here })`, and reads the manifest first as it reads any. They are made by
[make/answers.mjs](make/answers.mjs).

**A new kind of trait** gets a vector `kind-<kind>.json` with its entry in the vocabulary; a test asks for it.

## Bundle digests

`vectors/bundle-digest/*.json`: a `tree` (the harness plants it: files with their execute bit, links, folders), the
`lines` the digest is over, and the `digest`. A reader module exports `digest(folder) → hex`.

## The readers here

`--readers library` runs [readers/library/](readers/library/): the packages of [`packages/`](../packages), as every program
that uses them runs them (after `npm run build`, or with `node --conditions=source`). `--readers reference` runs a second
set that shares no code with them, so a mistake in one shows as a difference:

| Reader | What it is |
| --- | --- |
| [reference/feed.mjs](readers/reference/feed.mjs) | tuf-js, with the rules of klang-feed/1 §5 in a `FeedSource` and on the roles it holds; it opens packages with the next one |
| [reference/package.mjs](readers/reference/package.mjs) | klang-package/1, first written by a reviewer from the specification alone |
| [reference/answers.mjs](readers/reference/answers.mjs) | klang-package/1 §8, over the package reader above |
| [reference/bundle.mjs](readers/reference/bundle.mjs) | The bundle digest of klang-receipt/4 §2 |
