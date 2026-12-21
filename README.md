# klang-feed

The open foundation of Klang's plugin feeds: the specifications of a plugin package and of a feed that offers packages,
their schemas and conformance tests, and (from the next steps) the libraries and tools that read, check, write and
verify them.

**Everything that decides what reaches a person's Mac is here**, so that anyone can check that a feed installs exactly
what was reviewed, and anyone can run a feed of their own with the same tools.

| Folder | What |
| --- | --- |
| [`spec/`](spec/README.md) | The specifications: `klang-package/1`, `klang-feed/1`, `klang-report/1`, `klang-receipt/4`, the interfaces, and the versioning policy |
| [`conformance/`](conformance/README.md) | Vectors: good and broken packages, feeds and bundles, each with the answer a reader must give; and the harness that runs a reader against them |

**Status: draft.** This repository is being written before it is published; nothing here is released, and the
specifications may still change without a new version until they are.
