# The specifications

| Specification | Says | Version |
| --- | --- | --- |
| [The package](package/klang-package-1.md) | What a `.klang-package` file is: one plugin, what it places on a Mac, and the ways to install it | `klang-package/1` |
| [The feed](feed/klang-feed-1.md) | Signed metadata and files at an address that offer packages, on The Update Framework | `klang-feed/1` |
| [The report](report/klang-report-1.md) | What a validation of a package found, and the interface a check implements | `klang-report/1` |
| [The receipt](receipt/klang-receipt-4.md) | What a Mac records of what it placed, the bundle digest, and what may be taken from an archive | `klang-receipt/4` |
| [The interfaces](interfaces/README.md) | `FeedSource`, `FeedStore`, `TrustStore`, `Check`: the seams between a feed and its transport, storage and trust | with the feed |
| [The policy](policy.md) | How a specification gets a version, how one is deprecated and ended | — |

## Conventions

- **MUST**, **MUST NOT**, **SHOULD**, **SHOULD NOT** and **MAY** are used as [RFC 2119](https://www.rfc-editor.org/rfc/rfc2119)
  and [RFC 8174](https://www.rfc-editor.org/rfc/rfc8174) say, when in capitals.
- A **reader** reads a file or feed; a **writer** makes one. A **conforming reader** gives the answer every
  [conformance vector](../conformance/README.md) states.
- **Canonical JSON** is [RFC 8785](https://www.rfc-editor.org/rfc/rfc8785) (JCS), UTF-8, with these further limits: the
  outermost value is at level 0 and no value lies deeper than level 32; no string holds an unpaired surrogate; no
  object has a member named `__proto__`. It is used for package manifests, wherever they lie.
- **A signed body** is another form, TUF's: the `signed` member of a TUF metadata file, written as the bytes TUF's
  signatures are over ([OLPC canonical JSON](https://wiki.laptop.org/go/Canonical_JSON): members sorted, no spaces, and
  in strings only `"` and `\` escaped, every other character, a line feed among them, written as it is, in UTF-8). The
  two forms differ, as in the line feeds of a PEM key. **The digest of a signed body** is the SHA-256 of those bytes.
- A **digest** is SHA-256, written as 64 lowercase hexadecimal characters.
- A **day** is `YYYY-MM-DD`; a **time** is RFC 3339 in UTC with a `Z` and no fractions (`2026-12-21T09:30:00Z`).
- An **id** is `<publisher>/<plugin>`, each part 1 to 64 of `a-z`, `0-9` and `-`, beginning and ending with a letter or
  digit.
- **An integer** is at most 2^53 − 1, what every JSON reader holds exactly.
- **Lengths of text** are counted in UTF-16 code units.
- **Plain text** has at least one character, no control characters (Unicode `Cc`), no format characters (`Cf`) except the zero-width joiner
  and non-joiner, no unpaired surrogates, no line or paragraph separators, and no `<` or `>`. **Prose** is plain text
  that may also hold line feeds.
- **Unicode's properties and mappings** are those of Unicode 15.0 or later. A writer MUST NOT use a character that 15.0
  doesn't assign; how a reader takes one that a later version assigned may differ between readers.
- Examples use made-up makers and plugins, and the domain `example.org`.

## The layers

```
  what a plugin is          klang-package/1     a file, with its schema
  what a feed offers        klang-feed/1        signed metadata and files at an address
  what was found of it      klang-report/1      a validation report: evidence, never trust
  where bytes come from     FeedSource          https, a folder
  where bytes are put       FeedStore           a folder, a static site's branch, object storage
  what a Mac believes       TrustStore          per feed: its root and the newest metadata it saw
  what was placed           klang-receipt/4     one per plugin, naming its feed and package
```

**Each layer has a version of its own and changes alone.** A new feed version needs no new package format, a new
source needs neither, and a reader keeps reading what it knows of a newer minor change ([policy](policy.md)).
