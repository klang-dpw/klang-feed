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
| `host/` | The test host: loads an Audio Unit, a VST3 or a CLAP, and says what it saw |

## Building it

A Mac with Node 24 and Apple's command line tools:

```sh
npm ci --ignore-scripts
npm run build           # the libraries and the two commands
make -C host            # the test host
npm run check           # types, lint, tests, and every conformance vector
```

`node_modules/.bin/klang-feed` and `node_modules/.bin/klang-verify` are the commands. `npm link --workspaces` puts them
on your path.

**Status: draft.** This repository is being written before it is published; nothing here is released, and the
specifications may still change without a new version until they are.
