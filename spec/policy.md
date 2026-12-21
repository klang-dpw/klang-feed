# Versions of the specifications

## What a version is

Each specification is named by a word and one number: `klang-package/1`, `klang-feed/1`, `klang-report/1`,
`klang-receipt/4`. The name is written in every file it governs (`format` or `schema`), so a reader knows what it holds
before it reads anything else.

**The number changes only when an older reader would misread a newer file**: a field removed, renamed or given
another meaning, a new required field, a rule that refuses what was accepted, or a digest computed another way.
Everything else grows inside a version:

| Change | New version? | What an older reader does |
| --- | --- | --- |
| A new optional field | No | Ignores it |
| A new word in a list of known words (a format, a way to install, a check, a reason in a status) | No | Leaves out the part that uses it, and says what it couldn't use. A word that leaves nothing usable is shown as "needs a newer version" |
| A higher writing limit | No | Reads it: limits are the writer's, and each reader has ceilings of its own that never change within a version |
| Something a reader must do or the result is wrong, which an older reader can't know | No, when the file names it in a list of requirements (`requires`: of a package's way, of a feed's targets) the reader checks; otherwise yes | Skips what requires it |
| Anything that changes the meaning of existing bytes | Yes | Refuses the file and says a newer version is needed |

**Reading is tolerant, writing is strict.** A writer MUST refuse a field it doesn't know, so a mistake is found before
anyone receives it. A reader MUST ignore a field it doesn't know, unless the specification says otherwise.

## Drafts and releases

A specification is a **draft** until it is released with a tag of this repository (`spec-package-1.0.0`). A draft may
change without a new number. Once released, its number is fixed, and its text may change only to say more clearly
what it already said; every such change is listed at the end of the document, with its date.

## Conformance

**Every version has conformance vectors** ([../conformance/](../conformance/README.md)): files that must be read,
files that must be refused, each with the answer and, for a refusal, its kind. A change that alters what a vector's
answer is, is a new version. A vector may be added at any time; a reader that fails a new vector had a bug.

## Deprecation and end

- A new version is announced with its specification released and its vectors, before any feed serves it.
- **A feed serves both versions** while any supported reader needs the older one: a package in two package formats is
  two targets; a feed in two feed versions is two addresses.
- The older version is **deprecated** when the newer one has been released for six months and the main readers read
  it. Deprecated means: no new feed is started on it, and readers warn that it ends.
- It **ends** twelve months after deprecation at the earliest. After its end, readers MAY refuse it; feeds stop serving
  it. The dates are written in this document's history and in the release notes.
- A version is never ended early for a security fault: a fault is fixed inside the version where it can be, and a new
  version is released and the old one deprecated at once where it can't.

## History

- 2026-12-21: first draft.
