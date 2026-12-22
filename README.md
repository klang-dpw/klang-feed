<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/images/head-dark.png">
  <img src=".github/images/head-light.png" alt="Klang Feed: signed plugin feeds, and a way to check them">
</picture>

# klang-feed

The open foundation of Klang's plugin feeds: what a plugin package is, what a feed that offers packages is, and the
libraries and tools that read, check, write and verify them.

**Everything that decides what reaches a person's Mac is here**, so that anyone can check that an installer places
exactly what was reviewed, and anyone can run a feed of their own with the same tools.

## What do you want to do?

| | |
| --- | --- |
| Offer your own or your studio's plugins to other Macs | [Run your own feed](docs/run-your-own-feed.md) |
| Keep, change or replace a feed's keys | [Keys](docs/keys.md) |
| Check the plugins an installer placed on your Mac | [Check a Mac](docs/check-a-mac.md) |
| See whether a plug-in loads, plays and keeps its settings | [The test host](host/README.md) |
| Read feeds or packages in a program of your own | [The specifications](spec/README.md), and [the vectors](conformance/README.md) a reader must pass |
| Change something here | [How it is built](docs/how-it-is-built.md) |

## What is where

| Folder | What |
| --- | --- |
| [`spec/`](spec/README.md) | The specifications: `klang-package/1`, `klang-feed/1`, `klang-report/1`, `klang-receipt/4`, the interfaces, and the versioning policy |
| [`conformance/`](conformance/README.md) | Vectors: good and broken packages, feeds and bundles, each with the answer a reader must give; and the harness that runs a reader against them |
| `packages/package` | Reads, checks and writes a package file |
| `packages/feed` | Reads a feed; `/write` signs and publishes one |
| `packages/verify` | What may be taken from a plugin's archive, how a bundle is signed, the receipt, and checking a Mac |
| `cli/klang-feed` | The command that makes a feed |
| `cli/klang-verify` | The command that checks a Mac |
| `bin/` | The two commands, to put on your path |
| `host/` | The test host: loads an Audio Unit, a VST3 or a CLAP, and says what it saw |

## Building it

A Mac with Node 24 and Apple's command line tools:

```sh
npm ci --ignore-scripts
npm run build           # the libraries and the two commands
make -C host            # the test host
npm run check           # types, lint, tests, and every conformance vector
```

`klang-feed` and `klang-verify` lie in `bin/`. To have them on your path in this shell:

```sh
export PATH="$PWD/bin:$PATH"
```

A release holds all of this built, and needs only Node: unpack it and put its `bin/` on your path. GitHub says what built
it, from which commit:

```sh
gh attestation verify klang-feed-1.0.0-macos.tar.gz --repo <this repository> \
  --signer-workflow <this repository>/.github/workflows/release.yml --source-ref refs/tags/v1.0.0
```

**Status: young.** Before version 1.0.0 the specifications may still change without a new version of their own.

**Licence.** Not chosen yet. Until it is, everybody may read this and check it, and nobody has leave to pass it on.
