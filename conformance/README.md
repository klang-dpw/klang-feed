# Conformance

Vectors that every reader of these specifications must answer as stated, and a harness that runs a reader against
them. A reader that fails a vector has a bug, or the specification does: either is fixed before release.

```sh
npm install
npm run conformance                 # every vector, with the reference readers
node conformance/run.mjs feed       # one kind
node conformance/run.mjs feed --feed-reader path/to/your-reader.mjs
npm run vectors                     # make the vectors again (see make/all.mjs about committing them)
```

## Feeds

`vectors/feed/<name>/`: `root.json` (the root a reader starts from), `s1/`, `s2/` … (feed states, each a whole feed:
`metadata/` and `targets/`), and `vector.json`:

```json
{ "says": "…", "floor": { "version": 2, "signed": "<digest of targets' signed body>" } | null,
  "steps": [ { "serve": "s1", "at": "2030-01-01T00:00:00Z", "action": "install",
               "id": "example-audio/example-eq", "revision": 3, "expect": { "ok": true, "sha256": "…" } } ] }
```

A reader keeps one trust store for all the steps of a vector, and reads each step's feed state at the step's time
(`at`: the reader's clock for that step, also for TUF's expiry checks). Actions:

| Action | Answer |
| --- | --- |
| `refresh` | `{ "ok": true }` |
| `offered` | `{ "offered": [ids, sorted] }`: the packages the catalog offers that agree with the policy and their targets |
| `install` | `{ "ok": true, "sha256": "<the package file's digest>" }`, under every rule of the feed's §5.6 |
| `lookup` | `{ "found": true, "sha256": "…" }` or `{ "found": false }`, for a path of a plugin's files |

Any of them may answer `{ "refused": "<kind>" }`, a kind of [klang-feed/1 §6](../spec/feed/klang-feed-1.md#6--problems)
or `below-floor`, `withdrawn`, `paused`. Every step's answer must equal the expected one exactly.

Feed vectors use test keys and a clock in 2030; their private keys are thrown away when they are made.

## Packages

`vectors/package/*.klang-package` and `answers.json`: for each file, `{ "digest", "left" }` for a package a reader
must read (with the parts it must leave out, as `<what>:<word>`), or `{ "refused": "<kind>" }` with a kind of
[klang-package/1 §6](../spec/package/klang-package-1.md#6--problems). A reader module exports
`read(bytes) → { ok: true, digest, left } | { refused }`; it reads every carried file to its end.

The package vectors are made by [make/packages.mjs](make/packages.mjs), a packer written from the specification alone.

## Bundle digests

`vectors/bundle-digest/*.json`: a `tree` (the harness plants it: files with their execute bit, links, folders), the
`lines` the digest is over, and the `digest`. A reader module exports `digest(folder) → hex`.

## The reference readers

| Reader | What it is |
| --- | --- |
| [readers/feed.mjs](readers/feed.mjs) | tuf-js, with the rules of klang-feed/1 §5 in a `FeedSource` and on the roles it holds |
| [readers/package-klang.mjs](readers/package-klang.mjs) | Klang's package reader today (set `KLANG_REPO` to a checkout) |
| [readers/bundle-digest.mjs](readers/bundle-digest.mjs) | The bundle digest of klang-receipt/4 §2 |

The libraries of `packages/` replace them and must pass the same vectors.
