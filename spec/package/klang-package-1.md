# `klang-package/1`: a plugin package

**Draft of 21 December 2026.** Schema: [klang-package-1.schema.json](klang-package-1.schema.json).
Conformance: [../../conformance/package/](../../conformance/README.md#packages).

A `.klang-package` is one file that says what an audio plugin is, what it places on a Mac, and how to install it. It
is the same file as an entry in a feed, a page in a person's library, and a file one person gives another. Nobody
needs an account, a key or a certificate to make one. **A package's own claims are never a reason to trust it**: a
feed's signature is ([klang-feed/1](../feed/klang-feed-1.md)), or a maker's signature says who made it
([below](#the-makers-signature)).

## 1 · The file

A package is a ZIP archive written exactly one way, so that the same content always gives the same bytes, and a reader
can refuse anything a writer wouldn't have put there.

### 1.1 · Entries

```
manifest.json                       always the first entry
media/<sha256>.<ending>             pictures, later sounds: each named by its digest
plugin/<sha256>.<zip|dmg|pkg>       optional: a ready-made file of the plugin, carried along
signature.json                      optional: the maker's signature over manifest.json
```

- The entries after the first are in ascending order of their names, compared as bytes, each name once.
- A name is 1 to 160 characters of `A-Z a-z 0-9 . _ / -`. Only the four forms above are allowed: `media/` and
  `plugin/` followed by 64 lowercase hexadecimal characters, a dot and an ending of 1 to 8 of `a-z 0-9`.
- No folder entries, no links, no other names.
- **Every entry other than `manifest.json` and `signature.json` is named in the manifest** by its digest and size: a
  `media/` entry by an item of `media`, a `plugin/` entry by a file of a way to install (§3.6). Its ending is the
  item's: `webp` for `image/webp`, the file's `archive` for a plugin file. A digest appears once in each folder.
- Every item of `media` is in the file. A plugin file is in it only when the way that names it has a `permission`
  (§3.6): carrying needs the right to pass the file on.

### 1.2 · The bytes

The archive is: for each entry in order, its local header and its bytes, stored as they are (no compression); then the
central directory, one record per entry in the same order; then the end of central directory record. Nothing else: no
data descriptors, no extra fields, no comments, no gaps, no ZIP64. All numbers are little-endian.

| Local header (30 bytes and the name) | Value |
| --- | --- |
| Signature | `0x04034b50` |
| Version needed | 10 |
| Flags, method | 0, 0 (stored) |
| Time, date | 0, `0x0021` (1 January 1980) |
| CRC-32, compressed size, size | of the entry's bytes; both sizes equal |
| Name length, extra length | the name's length, 0 |
| Name | ASCII |

| Central directory record (46 bytes and the name) | Value |
| --- | --- |
| Signature | `0x02014b50` |
| Version made by | `0x030A` (Unix, 1.0) |
| Version needed, flags, method, time, date, CRC-32, sizes, name length | as in the local header |
| Extra length, comment length, disk number, internal attributes | 0 |
| External attributes | `0x81A40000` (a regular file, mode 0644) |
| Offset of the local header | from the start of the file |

| End of central directory (22 bytes) | Value |
| --- | --- |
| Signature | `0x06054b50` |
| Disk numbers | 0, 0 |
| Entries on this disk, entries | the number of entries, twice |
| Directory size, directory offset | in bytes; the directory follows the last entry's bytes at once |
| Comment length | 0 |

**A reader works out the entries from the directory, writes every header and the directory again, and compares them
with the file's bytes.** Any difference refuses the file (`layout`). So the file holds nothing the writer wouldn't
have put there: no second directory, no hidden bytes, no entry under two names.

### 1.3 · Ceilings

A reader refuses before reading further (`too-large` or `layout`):

| | Ceiling |
| --- | --- |
| The file | 4,294,967,295 bytes (what a ZIP without ZIP64 can say) |
| Entries | 1,024 |
| The manifest | 65,536 bytes |
| `signature.json` | 65,536 bytes |
| Pictures together | 64 MiB (a writer: 32 MiB) |
| A picture's side | 8,192 points |
| Nesting in JSON | 32 levels |

These never change within version 1. A writer's limits (§5) may rise; a reader's ceilings may not.

### 1.4 · Checking each entry

A reader reads entries in parts, and checks each part as it goes: the CRC-32 and the size against the directory, and
the SHA-256 against the name. **Nothing read from an entry is used before its whole digest is confirmed.** A picture is
a WebP whose header gives exactly the `width` and `height` the manifest states (the `RIFF` length plus 8 is the
entry's size; `VP8X`, `VP8L` or `VP8 ` chunk as WebP defines), else `digest`. A media item of a type the reader doesn't
know is still checked against its digest, and never used.

## 2 · The manifest

`manifest.json` is canonical JSON ([conventions](../README.md#conventions)), UTF-8 without a byte order mark. **A
manifest that isn't written exactly so is refused** (`manifest`): the reader parses it, writes it again canonically,
and compares bytes. **The SHA-256 of the manifest's bytes is the package's digest, its identity.** As the manifest
names every other entry by digest, the digest covers the whole package; `signature.json` is outside it, so a package
reviewed unsigned is the same package signed.

The first field read is `format`. A value of the form `klang-package/<n>` other than `klang-package/1` is refused as
`newer`; anything else as `not-a-package`.

A made-up example:

```json
{
  "format": "klang-package/1",
  "id": "example-audio/example-gate",
  "revision": 4,
  "product": {
    "name": "Example Gate", "maker": "Example Audio",
    "tagline": "A gate with two thresholds.",
    "summary": "A gate that opens and closes at levels of your choosing.",
    "description": "Set the opening threshold just below the quietest hit you want to keep.",
    "features": ["Hold time up to two seconds"], "categories": ["Gate"], "notes": []
  },
  "links": { "website": "https://example.org/gate", "manual": null, "source": "https://example.org/gate/source" },
  "licence": {
    "plugin": "GPL-3.0-only", "source": "GPL-3.0-only", "texts": ["https://example.org/gate/LICENSE"],
    "mustAccept": false, "copyright": "Copyright 2026 Example Audio", "thirdParty": []
  },
  "media": [
    { "sha256": "<64 hex>", "bytes": 88120, "type": "image/webp", "role": "interface",
      "width": 1280, "height": 800, "alt": "The window at its default settings", "credit": "Example Audio" }
  ],
  "release": { "version": "1.2.0", "tag": "v1.2.0", "publishedAt": "2026-11-02", "notes": null, "askFirst": null, "alsoOffers": [] },
  "contents": {
    "plugins": [{ "name": "Example Gate", "kind": "effect" }],
    "bundles": [
      { "name": "Example Gate.vst3", "format": "VST3", "minimumMacos": "11.0", "bytes": 10963817, "reportedVersion": "1.2.0",
        "components": [{ "nativeId": "abcdef019182faeb54696c7267743132", "name": "Example Gate", "plugin": "Example Gate" }] }
    ],
    "data": [{ "to": "Audio/Presets/Example Audio/Gate", "purpose": "Factory presets" }]
  },
  "install": [
    { "how": "ready-made",
      "data": [{ "from": "Factory", "to": "Audio/Presets/Example Audio/Gate" }],
      "files": [{ "for": ["arm64", "x86_64"], "archive": "zip", "bytes": 12505885, "sha256": "<64 hex>",
                  "url": "https://github.com/example/gate/releases/download/v1.2.0/gate-macos.zip" }],
      "signing": [{ "bundle": "Example Gate.vst3", "for": ["arm64", "x86_64"], "level": "notarized", "sealed": true, "team": "ABCDE12345" }],
      "permission": { "basis": "licence", "reference": null, "source": null } }
  ],
  "updates": { "repository": "https://github.com/example/gate", "tagPrefix": "v", "rolling": false },
  "provenance": { "origin": "human", "madeWith": { "name": "example-packer", "version": "1" }, "sources": [] }
}
```

(Shown indented for reading; the file itself is canonical.)

## 3 · Fields

Types: *plain(n)* is plain text of at most n characters; *prose(n)* the same with line feeds; *address* an HTTPS
address (§3.9); *path* a relative path (§3.9); *digest*, *day* and *id* as the [conventions](../README.md#conventions)
say. Every field is required unless marked optional; `| null` means the value may be `null`. Lists have the limits
given as *at most n*; where *at least 1* isn't said, a list may be empty.

### 3.1 · Top level

| Field | Type | Says |
| --- | --- | --- |
| `format` | `"klang-package/1"` | This version |
| `id` | id | Publisher and plugin. It never changes for a plugin. In a loose file it is a claim; only a feed makes it unique |
| `revision` | integer 1 to 1,000,000,000 | Rises with every change of the package |
| `product` | §3.2 | What the plugin is |
| `links` | `{ website, manual, source }`, each address \| null | Where to read more. Nothing is fetched from them to show the page |
| `licence` | §3.3 | Its terms |
| `media` | list of §3.4, at most 12 | Pictures in the file |
| `release` | §3.5 \| null | Which release of the plugin; null for a package that only describes |
| `contents` | §3.6 | What ends up on the Mac, however it is installed |
| `install` | list of §3.7 or §3.8, at most 8 | The ways to install, the preferred first; empty for a package that only describes |
| `updates` | `{ repository: address, tagPrefix: plain(180) \| null, rolling: boolean }` \| null | Where newer releases appear; `rolling`: the maker remakes one release in place |
| `provenance` | `{ origin, madeWith: { name: plain(180), version: plain(180) }, sources: list of { title: plain(320), url: address }, at most 32 }` | Who wrote the words: `origin` is `human`, `ai-assisted` or `unknown` |

### 3.2 · `product`

`name`, `maker`: plain(180), at least one character. `tagline`: plain(140). `summary`: plain(600). `description`:
prose(8000). `features`: list of plain(320), at most 16. `categories`: list of plain(100), at most 16. `notes`: what a
person should know before installing, list of plain(320), at most 8.

### 3.3 · `licence`

| Field | Type | Says |
| --- | --- | --- |
| `plugin` | plain(180) \| null | The plugin's terms as downloaded: an SPDX expression, or `LicenseRef-…`. Null only without `install` |
| `source` | plain(180) \| null | The source's terms; null: the source isn't open |
| `texts` | list of address, at most 8 | Where the terms are written |
| `mustAccept` | boolean | The maker asks for a yes before installing |
| `copyright` | plain(320) \| null | |
| `thirdParty` | list of `{ name: plain(320), licence: plain(180) \| null }`, at most 16 | Parts under terms of their own |

### 3.4 · A media item

| Field | Type |
| --- | --- |
| `sha256` | digest of the entry |
| `bytes` | integer, at least 1 (a writer: at most 4 MiB) |
| `type` | `image/webp` |
| `role` | `interface` (the plugin's window) or `artwork` |
| `width`, `height` | integer 1 to 8,192 |
| `alt` | plain(320): what the picture shows, for a person who can't see it |
| `credit` | plain(180): who made it |

### 3.5 · `release`

`version`: plain(40). `tag`: plain(180) \| null. `publishedAt`: day. `notes`: prose(8000) \| null. `askFirst`:
plain(320) \| null, why this release never installs by itself. `alsoOffers`: list of plain(40), at most 16, formats
the maker has beside these, to show.

### 3.6 · `contents`

| Field | Type | Says |
| --- | --- | --- |
| `plugins` | list of `{ name: plain(180), kind }`, at least 1, at most 32 | The plugins of the package; `kind` is `effect`, `instrument` or `midi` (a reader may hold `null`: a kind it doesn't know) |
| `bundles` | list, at most 32 | The plugin bundles placed |
| `data` | list of `{ to: own folder, purpose: plain(320) }`, at most 16 | The plugin's own folders, below the person's `Library` |

A bundle:

| Field | Type | Says |
| --- | --- | --- |
| `name` | A bundle name: begins with a letter or digit, up to 121 characters without `/ \ : < >` or control characters, ending `.component`, `.vst3` or `.clap` | Its folder's name |
| `format` | `AU`, `VST3` or `CLAP` | Its name ends as its format: `.component`, `.vst3`, `.clap` |
| `minimumMacos` | `\d{1,6}(\.\d{1,6}){0,2}` | |
| `bytes` | integer, at least 1 (a writer: at most 4,000,000,000) | On disk; where the files per processor differ, the larger |
| `reportedVersion` | plain(180) \| null | What the bundle says of itself |
| `components` | list of `{ nativeId, name: plain(180), plugin: plain(180) }`, at least 1, at most 128 | What a host knows it by. `plugin` names one of `plugins` |

A **native ID** is written in lowercase: for `AU` three groups of 8 hexadecimal characters joined by `:` (type,
subtype, manufacturer as 32-bit numbers); for `VST3` 32 hexadecimal characters; for `CLAP` 1 to 1,024 characters
without control characters, compared exactly.

An **own folder** is a path (§3.9) beginning `Application Support/` or `Audio/Presets/`.

### 3.7 · A way to install: `ready-made`

| Field | Type | Says |
| --- | --- | --- |
| `how` | `"ready-made"` | |
| `requires` | optional list of plain(40), at most 8 | What an installer must be able to do for this way (no word is defined in version 1) |
| `gives` | optional set of formats | Which bundles this way gives; without it, all |
| `data` | list of `{ from: path, to: own folder }`, at most 16 | Where each folder of `contents.data` lies in the files |
| `files` | list, at least 1, at most 8 | Everything a Mac of each processor needs |
| `signing` | list, at most 64 | How each bundle is signed, per processor |
| `permission` | §3.7.1 \| null | Why the files may be passed on; null: nobody may |

A file: `for` (a set of `arm64`, `x86_64`), `archive` (`zip`, `dmg` or `pkg`), `bytes` (integer, at least 1; a writer:
at most 2,000,000,000), `sha256` (digest), `url` (address \| null: the maker's own address for it).

A signing entry: `bundle` (a bundle's name), `for` (a set of processors), `level` (`notarized`, `developer-id`,
`ad-hoc` or `none`: of the code), `sealed` (boolean: the bundle as a whole is signed, and unchanged since),
`team` (`[A-Z0-9]{10}` \| null: Apple's team ID of whoever signed).

#### 3.7.1 · `permission`

`basis`: `licence` (its licence allows passing it on), `agreement` (its maker said so; `reference` says where that is
kept) or `own` (whoever publishes made it). `reference`: plain(320) \| null. `source`: `{ sha256, bytes, archive: "zip" }`
\| null, the matching source kept beside it where a licence asks for that.

### 3.8 · A way to install: `source`

`how`: `"source"`; `requires`, `gives`, `data` as in §3.7; `repository`: address; `commit`: 40 or 64 lowercase
hexadecimal characters; `recipe`: either `{ system: "klang", buildKit: word }` or `{ system: "cmake", minimum: a macOS
version form, options: an object of at most 32 word → plain(200), targets: list of word, at least 1, at most 16 }`. A
*word* is `[A-Za-z0-9_][A-Za-z0-9_.:+-]{0,79}`. **A recipe is data, never a script**: it names a build system the
installer knows, and options for it. The source itself never travels in a package.

### 3.9 · Addresses and paths

- **An address** is at most 2,048 characters, `https://`, a host of `A-Z a-z 0-9 . -`, then optionally one of `/ ? #`
  followed by printable ASCII other than space, `<`, `>` and `\`; it parses as a URL. No name, password or port.
- **A maker's file** (a file's `url`) is in addition an address of the form
  `https://github.com/<owner>/<repository>/releases/download/<tag>/<name>`, each part of `A-Z a-z 0-9 _ . - % +`
  (`<owner>` and `<repository>` without `%` and `+`), that is unchanged when parsed and written again as a URL. Another
  form is a host a reader doesn't know (§4).
- **A path** is at most 512 characters of plain text, relative, with no empty, `.` or `..` part.
- **A set** is a list in ascending order, each word once, at least one: so one package has one writing.

### 3.10 · Rules across fields

A reader refuses a manifest (`manifest`) where any of these fails:

1. A native ID appears once in the package; a bundle name once, compared as the disk does (Unicode NFC, then
   lowercase, then NFC); a plugin name once; a data folder once (compared as the disk does), and none inside another;
   a media digest once.
2. Every component's `plugin` names one of `contents.plugins`.
3. With any `install`: a `release`, a `licence.plugin` and at least one bundle.
4. For each way: it gives at least one bundle (those whose format is in `gives`, or all); for every folder of
   `contents.data` its `data` says exactly once where it lies; it names no folder `contents.data` doesn't.
5. For each `ready-made` way: a file's digest appears once; a file without `url` needs a `permission`; for every bundle
   it gives and every processor its files are for, exactly one signing entry covers it; every signing entry names a
   bundle it gives; `team` is set exactly when `level` is `notarized` or `developer-id`; `notarized` is `sealed`;
   `none` isn't.

## 4 · Reading what a later writer may say

**Reading is tolerant.** A reader ignores fields it doesn't know. Where a field holds a word the reader doesn't know,
it **leaves out the part that uses it** and says so, rather than refusing the package, so a later package still shows
its page:

| A word it doesn't know | Left out |
| --- | --- |
| A bundle's `format` | The bundle, and signing entries for it |
| A plugin's `kind` | Nothing: the kind reads as `null` |
| A way's `how`, a word in `requires`, a `recipe.system`, a `permission.basis` or `source.archive`, a file's `archive`, a file's `url` that isn't a maker's file (§3.9), a signing `level` (of a bundle it keeps), a `data.to` that isn't an own folder | The way |
| A processor in `for` | That processor (a file or signing entry left with none is dropped; a way whose files are all dropped is left out) |
| A format in `gives` | That format (a way that then gives nothing is left out) |
| A media `type` or `role` | The item (its entry is still checked by digest, never used) |
| A `contents.data.to` that isn't an own folder | The folder |
| A `provenance.origin` | Reads as `unknown` |

A word that is shown to a person is shown only if it is plain text of at most 80 characters; otherwise as "something
unreadable". After leaving out, the rest is checked by the schema and the rules (§3.10). **A package all of whose ways
were left out needs a newer reader** to install, and is still shown.

**Writing is strict.** A writer refuses a field or word that version 1 doesn't know, and applies the limits of §5.

## 5 · A writer's limits

What version 1 is written with. Raising one is not a new version: readers have no limits but their ceilings (§1.3).

| | |
| --- | --- |
| Pictures | 4 MiB each, 32 MiB together |
| A bundle | 4,000,000,000 bytes |
| A file of a way | 2,000,000,000 bytes |
| Text and list lengths | as §3 gives them |

A writer also refuses: a plugin with no `kind`; a field of version 1 it would drop when reading. It carries a plugin
file only where the way naming it has a `permission`.

## 6 · Problems

When a reader refuses, it says which kind of problem; the conformance vectors state the kind.

| Kind | Means |
| --- | --- |
| `not-a-package` | Not a ZIP beginning with `manifest.json`, or no `klang-package/<n>` format |
| `newer` | A later version of this format |
| `layout` | Not laid out exactly as §1.2, or entries out of order |
| `too-large` | Past a ceiling of §1.3 |
| `manifest` | Not canonical JSON, not the schema, or a rule of §3.10 fails |
| `unnamed` | An entry the manifest doesn't name, or under the wrong ending |
| `missing` | A media item the manifest names isn't in the file |
| `digest` | An entry whose bytes aren't its digest, size or CRC, or a picture other than stated |
| `permission` | A plugin file carried by a way with no `permission` |
| `signature` | `signature.json` isn't a maker's signature over this manifest (§7) |

## 7 · The maker's signature

`signature.json` holds a signature made with the maker's Apple Developer ID certificate over the exact bytes of
`manifest.json`, in the form `codesign --detached` writes:

```json
{ "format": "klang-signature/1", "team": "ABCDE12345", "detached": "<base64 of the detached signature>" }
```

A reader that checks it verifies the detached signature against the manifest's bytes with a requirement that the
certificate leads to Apple's root, is a Developer ID certificate, and belongs to `team`; and that `team` is the team
that signed every bundle the reader places. Any failure refuses the package (`signature`). A valid signature says who
made the package, never that it is good, and changes no digest. A reader that doesn't check signatures treats the
package as unsigned.

## History

- 2026-12-21: first draft, from Klang's package reader of 20 December 2026.
