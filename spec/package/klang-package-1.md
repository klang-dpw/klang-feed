# `klang-package/1`: a plugin package

**Draft of 21 December 2026.** Schemas: [for writing](klang-package-1.schema.json), and
[for reading](klang-package-1.reader.schema.json). [Conformance](../../conformance/README.md#packages).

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
media/<sha256>.<ending>             pictures and sounds, each named by its digest
plugin/<sha256>.<zip|dmg|pkg>       optional: a ready-made file of the plugin, carried along
signature.json                      optional: the maker's signature over manifest.json
```

- The entries after the first are in ascending order of their names, compared as bytes, each name once.
- A name is 1 to 160 characters of `A-Z a-z 0-9 . _ / -`. Only the four forms above are allowed: `media/` and
  `plugin/` followed by 64 lowercase hexadecimal characters, a dot and an ending of 1 to 8 of `a-z 0-9`.
- No folder entries, no links, no other names.
- **Every entry other than `manifest.json` and `signature.json` is named in the manifest** by its digest and size: a
  `media/` entry by an item of `media`, a `plugin/` entry by a file of a way to install (§3.6). Its ending is the
  item's: `webp` for the type `image/webp` and `flac` for `audio/flac`, whatever its role; the file's `archive` for a plugin file; of a media type
  a reader doesn't know, any.
  A digest appears once in each folder. A `permission`'s `source` (§3.7.1) is never carried in version 1.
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

A reader refuses before reading further, with the kind §6 gives:

| | Ceiling |
| --- | --- |
| The file | 4,294,967,295 bytes (what a ZIP without ZIP64 can say) |
| Entries | 1,024 |
| The manifest | 65,536 bytes |
| `signature.json` | 65,536 bytes |
| Pictures together | 64 MiB (a writer: 32 MiB) |
| Sounds together | 64 MiB (a writer: 32 MiB) |
| Notes together | 1 MiB |
| A picture's side | 8,192 points |
| Nesting in JSON | level 32 ([conventions](../README.md#conventions)) |

These never change within version 1, and neither do the forms of §3.6 and §3.9 (an address, a path, a bundle's name, a
native ID, a word), whose lengths readers hold too. A writer's limits (§5) may rise.

### 1.4 · Checking each entry

A reader reads entries in parts, and checks each part as it goes: the CRC-32 and the size against the directory, and
the SHA-256 against the name. **Nothing read from an entry is used before its whole digest is confirmed.** A picture is
a WebP whose header gives exactly the `width` and `height` the manifest states (the `RIFF` length plus 8 is the
entry's size; `VP8X`, `VP8L` or `VP8 ` chunk as WebP defines), else `digest`. A sound is a FLAC whose first 42 bytes
(`fLaC`; a first metadata block of type 0 and 34 bytes, `STREAMINFO`, whether or not others follow) give exactly the
`rate`, `channels` and `frames` the manifest states, else `digest`; a length of 0, FLAC's word for unknown, is
refused alike. A reader needn't hold a sound to check it. Notes are a Standard MIDI File whose first 14 bytes (`MThd`, a length of 6, format 0, one track, and a
division from 1 to 32,767) say so, else `digest`. A media item of a type the reader doesn't
know is still checked against its digest, and never used.

## 2 · The manifest

`manifest.json` is canonical JSON ([conventions](../README.md#conventions)), UTF-8 without a byte order mark. **A
manifest that isn't written exactly so is refused** (`manifest`): the reader parses it, writes it again canonically,
and compares bytes. **The SHA-256 of the manifest's bytes is the package's digest, its identity.** As the manifest
names every other entry by digest, the digest covers the whole package; `signature.json` is outside it, so a package
reviewed unsigned is the same package signed.

The first field read is `format`. Another value of the form `klang-package/<n>`, `<n>` 1 to 6 digits, is refused as
`newer`; anything else, or no `format`, as `not-a-package`.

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
  "looked": [
    { "by": "reviewer", "version": "1.2.0", "found": [
      { "kind": "looks-for.updates", "tell": "page", "what": "Looks for a new version of itself once a day.",
        "details": { "often": "daily" } }
    ] }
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
| `links` | `{ website, manual, source }`, each address \| null, `videos`, §3.12, and `support`, §3.13 | Where to read and see more. Nothing is fetched from them to show the page |
| `licence` | §3.3 | Its terms |
| `media` | list of §3.4, at most 16 | Pictures, sounds and notes in the file |
| `release` | §3.5 \| null | Which release of the plugin; null for a package that only describes |
| `contents` | §3.6 | What ends up on the Mac, however it is installed |
| `install` | list of §3.7 or §3.8, at most 8 | The ways to install, the preferred first; empty for a package that only describes |
| `looked` | optional list of §3.11, at most 4 | What somebody found that the plugin does or needs, for a person to know. Without it, nobody looked |
| `updates` | `{ repository: address, tagPrefix: plain(180) \| null, rolling: boolean }` \| null | Where newer releases appear; `rolling`: the maker remakes one release in place |
| `provenance` | `{ origin, madeWith: { name: plain(180), version: plain(180) }, sources: list of { title: plain(320), url: address }, at most 32 }` | Who wrote the words: `origin` is `human`, `ai-assisted` or `unknown` |

### 3.2 · `product`

`name`, `maker`: plain(180), at least one character. `tagline`: plain(140). `summary`: plain(600). `description`:
prose(8000). `features`: list of plain(320), at most 16. `categories`: list of plain(100), at most 16. `notes`: what a
person should know before installing, list of plain(320), at most 8. Whoever shows a trait (§3.11) leaves out the note
that is its `what`.

`goodFor`, optional: what it is good for, each a source and what the plugin does for it, list of plain(120), at most 6. `controls`, optional: what its main
controls do to the sound, list of `{ name: plain(80), does: plain(200) }`, at most 12.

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
| `bytes` | integer, at least 1 (a writer: §5) |
| `type` | `image/webp`, `audio/flac` or `audio/midi` |
| `role` | of a picture `interface` (the plugin's window) or `artwork`, of a sound `before` or `example`, of a MIDI file `notes` |
| `credit` | plain(180): who made it, and for a `before` and `notes` its terms |

A picture has besides:

| Field | Type |
| --- | --- |
| `width`, `height` | integer 1 to 8,192 |
| `alt` | plain(320): what the picture shows, for a person who can't see it |
| `caption` | optional plain(200): what to see in it, to show under it |

**A sound example** lets a person hear what the plugin does: the item with the role `example`, and the item it is heard
against, with the role `before`. A player switches between them in the middle, so they are the same music from the same moment on.
Every sound has:

| Field | Type |
| --- | --- |
| `rate` | integer 8,000 to 384,000, in hertz (a writer: 48,000) |
| `channels` | integer 1 to 8 (a writer: 1 or 2) |
| `frames` | integer 1 to 68,719,476,735: its length, in samples of one channel (a writer: at most 720,000) |

An `example` has besides:

| Field | Type |
| --- | --- |
| `title` | plain(80) |
| `alt` | plain(320): what to listen for |
| `plugin` | plain(180): which of `contents.plugins` |
| `version` | plain(40): of the plugin it was recorded with, which a later package may still carry |
| `settings` | plain(320) \| null: where the plugin's controls were; null: as it comes |
| `matched` | boolean: both sides were made equally loud. `false` where the change in level is the plugin's work |
| `before` | digest \| null: the `sha256` of the item it is heard against; null for a plugin that makes its sound itself |
| `notes` | optional digest: the `sha256` of the item with the role `notes` that the plugin plays. One that no item has reads as if it weren't there |
| `start` | optional: where its controls were, exactly, so that whoever has the plugin can start from there |

Several examples may name one `before`, or the same `notes`.

`start` is `{ program: plain(180) | null, set, format, nativeId }`. `program` is the preset of the plugin's own that is chosen first, by its name. `set` is a list, at most 64, of
`{ id, name: plain(180), value: number, says: plain(180) }` in the order they are set: `id` the parameter's number in decimal digits (at most 20) and `value` its value, both as the component `nativeId` in
`format` has them (a VST3's from 0 to 1), and `says` what the plugin calls that value. Through a component of another format, `name` and `says` lead there.

**Notes** are a Standard MIDI File of format 0, so any music program opens them. A writer's hold a tempo, the notes and their end, and nothing else: no name, no text, nothing of a maker's.

### 3.5 · `release`

`version`: plain(40). `tag`: plain(180) \| null. `publishedAt`: day. `notes`: prose(8000) \| null. `askFirst`:
plain(320) \| null, why this release never installs by itself. `alsoOffers`: list of plain(40), at most 16, formats
the maker has beside these, to show.

### 3.6 · `contents`

| Field | Type | Says |
| --- | --- | --- |
| `plugins` | list of `{ name: plain(180), kind, presets: optional }`, at least 1, at most 32 | The plugins of the package; `presets` is `{ count: integer 1 to 100,000, names: list of plain(80), at most 24 }`, the presets it brings as a host sees them and the names of some; `kind` is `effect`, `instrument` or `midi` (a reader may hold `null`: a kind it doesn't know) |
| `bundles` | list, at most 32 | The plugin bundles placed |
| `data` | list of `{ to: own folder, purpose: plain(320), bytes: optional integer, at least 1 (a writer: at most 4,000,000,000) }`, at most 16 | The plugin's own folders, below the person's `Library`; `bytes`: the lengths of all that is placed in one, together |

A bundle:

| Field | Type | Says |
| --- | --- | --- |
| `name` | A bundle name: a letter or digit (Unicode `L` or `N`), then up to 120 characters other than `/ \ : < >`, U+2028, U+2029 and Unicode `C` (control, format, unassigned), then `.component`, `.vst3` or `.clap` | Its folder's name |
| `format` | `AU`, `VST3` or `CLAP` | Its name ends as its format: `.component`, `.vst3`, `.clap` |
| `minimumMacos` | `\d{1,6}(\.\d{1,6}){0,2}` | The oldest macOS it runs on. An installer doesn't place it on an older one |
| `bytes` | integer, at least 1 (a writer: at most 4,000,000,000) | The lengths of all its files together, links not counted; where the files per processor differ, the larger |
| `reportedVersion` | plain(180) \| null | What the bundle says of itself |
| `components` | list of `{ nativeId, name: plain(180), plugin: plain(180) }`, at least 1, at most 128 | What a host knows it by. `plugin` names one of `plugins` |

A **native ID** is written in lowercase: for `AU` three groups of 8 hexadecimal characters joined by `:` (type,
subtype, manufacturer as 32-bit numbers); for `VST3` 32 hexadecimal characters; for `CLAP` 1 to 1,024 characters
without control characters, compared exactly.

An **own folder** is a path (§3.9) of `Application Support/` or `Audio/Presets/`, followed by a part that is the
`product.maker`, the `product.name` or the name of one of `plugins`, compared as the disk does (§3.10), and then any
further parts. So a package can place nothing in a folder of another name, and whoever looks at a package sees whose
folder it writes to. What an installer does where something lies there already is in
[the receipt](../receipt/klang-receipt-4.md#3--what-may-be-taken-from-an-archive).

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
*word* is `[A-Za-z0-9_][A-Za-z0-9_.:+-]{0,79}`. **A recipe is data**: it names a build system the installer knows, and options for it. **The build is not**: it runs the
repository's own code, at the commit named. So an installer that builds MUST do it only after the person said yes to
building this package, and in a place that can read nothing of the person's (files, keys, passwords), write nowhere but
its own folder, and reach the network at most to fetch what the build names. The system `klang` is Klang's Build Kit, `buildKit`
the version of it (its public description is due before this version is released); an installer without it treats `klang` as a system it doesn't know. The
source itself never travels in a package.

### 3.9 · Addresses and paths

- **An address** is at most 2,048 characters: `https://`; a host; then optionally one of `/ ? #` followed by printable
  ASCII other than space, `<`, `>` and `\`. A host is at most 253 characters, two or more labels joined by dots, each of
  1 to 63 of `A-Z a-z 0-9 -` that neither begins nor ends with `-`, the last beginning with a letter. So no name,
  password, port or number for a host. **This form alone decides**: one that leads nowhere is a dead link, not a wrong
  manifest.
- **Where a file may come from** is each reader's own choice, as every host names and keeps its files differently. A
  reader has a list of the forms of address it fetches files from, and leaves out a way that uses another (§4). So
  that packages work everywhere, **every reader accepts GitHub releases**:
  `https://github.com/<owner>/<repository>/releases/download/<tag>/<name>`, `<owner>` and `<repository>` of
  `A-Z a-z 0-9 _ . -`, `<tag>` and `<name>` of those, `+`,
  and `%` followed by two hexadecimal digits. None of the four may be `.` or `..`, also not with a dot written `%2e`.
- **A path** is at most 512 characters of plain text, relative, with no empty, `.` or `..` part.
- **A set** is a list in ascending order, each word once, at least one: so one package has one writing.

### 3.10 · Rules across fields

A reader refuses a manifest (`manifest`) where any of these fails:

1. A native ID appears once per format in the package; a bundle name once, compared as the disk does (below); a plugin name once; a data folder once (compared as the disk does), and none inside another;
   a media digest once.
2. Every component's `plugin` names one of `contents.plugins`.
3. With any `install` (after §4): a `release`, a `licence.plugin` and at least one bundle.
4. For each way: it gives at least one bundle (those whose format is in `gives`, or all); for every folder of
   `contents.data` its `data` says exactly once where it lies, by the same `to` character for character; it names no
   folder `contents.data` doesn't. (A `gives` whose formats the reader knows, but no bundle has, is so refused.)
5. For each `ready-made` way: a file's digest appears once; a file without `url` needs a `permission`; for every bundle
   it gives and every processor its files are for, exactly one signing entry covers it; every signing entry names a
   bundle it gives; `team` is set exactly when `level` is `notarized` or `developer-id`; `notarized` is `sealed`;
   `none` isn't.
6. Every `contents.data.to` is an own folder of the package (§3.6).
7. An example's `plugin` names one of `contents.plugins`; and it has the `rate`, `channels` and `frames` of the item
   its `before` names.

**Compared as the disk does**: a Mac's disk takes names for one that differ only in case, in how an accent is written,
or as `ß` and `SS` do. Two names are one where these are equal: the name in NFD, in lowercase, then in uppercase, in
NFD, in lowercase, in NFC, by Unicode's default mappings for whole strings and no language's own.

### 3.11 · A look, and the traits it found

A **look** is that somebody looked for what the plugin does or needs that a person may want to know, and what they
found. A look that found nothing has an empty `found`, which says something else than no look at all.

| Field | Type | Says |
| --- | --- | --- |
| `by` | `maker`, `reviewer` or `measured` (a reader may hold `null`: a word it doesn't know) | Who looked: its maker, whoever reviewed it, or a machine that tried it. Each once |
| `version` | plain(40) | The version of the plugin they looked at, which a later package may still carry |
| `found` | list of traits, at most 16 | |

A trait:

| Field | Type | Says |
| --- | --- | --- |
| `kind` | at most 80 characters: two parts joined by a dot, each a letter `a-z` followed by any of `a-z 0-9 -` | What it is. The first part is its group, as `sends` |
| `tell` | `page` or `before-installing` | How early a person is told: on the plugin's page, or besides before it is installed, which takes their yes |
| `what` | plain(320) | The trait in plain words, for a reader that doesn't know the kind or a word of its details |
| `details` | an object of any members | What more is known of it, each as the vocabulary has it |

**The vocabulary** is data, [traits.json](../../packages/package/src/traits.json), and every reader takes it as it is:

- `kinds`, in the order they are shown. `says` is the kind's sentence, in which `{name}` stands for a detail: only those
  can be said of it. `tell` is how early it is told at the least; the page is enough where every detail that `unless`
  names is one of the words given there. A `derived` kind follows from the rest of the package (§8.2), and is never in a
  `found`. `again`: it is asked with every release, whatever was said yes to before.
- `details`: what stands in the sentence for each. One of `words` for a word; `text`, with the value for `{}`, for plain
  text of at most 180 characters; `bytes`, with the value for `{}`, for a size: an integer, at least 1, written as KB below
  999,500, as MB below 999,500,000 and else as GB, each 1,000 of the one before, rounded, with one decimal below 9.95
  that is left out where it is 0. A detail the trait doesn't have is `unsaid`, or nothing.

**The sentence of a trait** is its kind's, with its details. Where the reader's vocabulary has no such kind, or a detail
that the sentence has a place for holds what the vocabulary has no words for, it is the trait's `what`. A detail that has
no place in the sentence is ignored.

**A new kind** is an entry in the vocabulary and a vector. It is no new version, and changes no reader: one without the
entry shows `what`, as early as `tell` says.

### 3.12 · Videos

`links.videos`, optional: where the plugin is seen and heard at work, the best first, at most 4 of
`{ url: address, title: plain(120), by: plain(180), language: BCP 47 tag | null, start: integer 1 to 86,400, optional }`.
`title` says what it shows in the page's words, `by` whose it is, `language` what is spoken in it (null: nothing), and `start` the second at which it
comes to the plugin.

A video stays where it is. A reader asks nothing of its site before a person asks for the video; one that can't play it offers the address.

A writer names each once, and one of YouTube only as `https://www.youtube.com/watch?v=` with its eleven characters and nothing after them.

### 3.13 · Support

`links.support`, optional: where the plugin's maker asks to be supported, the one they name first before the others, at most 4 addresses, each once.
They are pages of the maker's own, or an account that the maker names as theirs.

A reader shows them as links to those pages, and says that they are the maker's. It takes no part of what is given, and asks nobody to give before a plugin is installed.

## 4 · Reading what a later writer may say

**Reading is tolerant.** A reader ignores fields it doesn't know. Where a field holds a word (a string) the reader
doesn't know, it **leaves out the part that uses it** and names it, rather than refusing the package, so a later
package still shows its page. The steps, in this order, over the parsed manifest:

| | What | Left out | Named |
| --- | --- | --- | --- |
| 1 | A `contents.data` item whose `to` begins with neither `Application Support/` nor `Audio/Presets/`: a place this version doesn't have. (One that does and is no own folder is refused, §3.10) | The item | `folder:<to>` |
| 2 | A bundle whose `format` it doesn't know | The bundle, and every signing entry for its name | `bundle:<format>` |
| 3 | A plugin whose `kind` it doesn't know | Nothing: the kind reads as `null` | `kind:<kind>` |
| 4 | In every way: a processor in a file's or signing entry's `for` it doesn't know | That processor; a file or signing entry left with none is dropped | No |
| 5 | A way with a word it can't use (below) | The way | `way:<word>`, once, with the first such word |
| 6 | A format in `gives` it doesn't know | That format; a way that then gives nothing is left out. Where step 2 left the package with no bundle, every way is left out | No |
| 7 | A media item whose `type`, or else whose `role`, it doesn't know. A role is one of its type's: a sound that is `interface` has a role the reader doesn't know | The item. Its entry is still checked by digest and size, and never used | `media:<type>` or `media:<role>` |
| 8 | After step 7, an `example` whose `before` is a string that no item left with the role `before` has as its `sha256` | The item, as in step 7 | `media:example` |
| 9 | A `provenance.origin` it doesn't know | Reads as `unknown` | No |
| 10 | Of a look, a `by` it doesn't know | Nothing: it reads as `null` | No |
| 11 | Of a trait, a `tell` it doesn't know | Nothing: it reads as `before-installing` | No |
| 12 | Of an example, a `start.format` it doesn't know | Its `start` | No |

**The words of a way**, in the order they are looked for: `how`; each word of `requires` (version 1 defines none);
for
`source`, `recipe.system`; for `ready-made`, `permission.basis`, then `permission.source.archive`; for each file in turn its `archive`,
then, in a way whose `permission` is no
object, its `url` where that is a string of another form or length than the addresses the reader fetches from
(§3.9); the words `another processor` where step 4
dropped every file; each signing `level`, except of a bundle left out; each `data.to` in a place this version doesn't
have (step 1).

**In a way `ready-made` whose `permission` is an object**, whatever it holds, such a `url` reads as `null` instead, and isn't named: the file may still come from the
package or a feed, whatever hosts a reader knows.

**What was left out is a list** of `<what>:<word>` in the order of the steps, and within a step in the manifest's
order; the same entry may be there twice. A word that is plain text is given with at most its first 80 characters, any other as `something unreadable`.

After this, members the reader's schema doesn't name are ignored, and the rest must fit
[the reader's schema](klang-package-1.reader.schema.json) and the rules of §3.10. **A package all of whose ways were
left out needs a newer reader** to install, and is still shown.

**Writing is strict.** A writer refuses a field or word that version 1 doesn't know, and applies
[the writer's schema](klang-package-1.schema.json) with the limits of §5. A schema has the shape only: that sets are in
order, the forms of native IDs, and the rules of §3.10 are checked beside it.

## 5 · A writer's limits

What version 1 is written with. Raising one is not a new version: a reader's own are in §1.3.

| | |
| --- | --- |
| Pictures | 4 MiB each, 32 MiB together |
| Sounds | 2 MiB each, 32 MiB together; 48,000 Hz, 1 or 2 channels, 15 seconds; 4 examples |
| Notes | 32 KiB each |
| A bundle | 4,000,000,000 bytes |
| A file of a way | 2,000,000,000 bytes |
| Text and list lengths | as §3 gives them |

A writer also refuses, of a look (§3.11): one without `by`, or two by the same; a `kind` that the vocabulary lacks or has as
derived; a detail that has no place in its sentence, or that it has no words for; a `tell` later than the kind's least; and
a trait told `before-installing` whose `what` isn't among `product.notes`, character for character, where readers that know
no looks find it.

A writer also refuses: a `before` or `notes` that no example names, which a reader takes; an example's `notes` that no item has; a plugin with no `kind`; a field of version 1 it would drop when reading; a file's `url` that no
reader need fetch from (§3.9), unless it is told to write for readers that do. It carries a plugin
file only where the way naming it has a `permission`.

## 6 · Checks and problems

A reader that refuses says which kind of problem it met first, **checking in this order**:

| | Check | Kind |
| --- | --- | --- |
| 1 | The file has at least 22 bytes | `not-a-package` |
| 2 | It is within the file ceiling | `too-large` |
| 3 | It begins with a local header's signature | `not-a-package` |
| 4 | The end record is exactly the last 22 bytes (never searched for); 1 to 1,024 entries; every name of 1 to 160 of the characters of §1.1; headers, directory and end record exactly as §1.2 | `layout` |
| 5 | The first entry is `manifest.json` | `not-a-package` |
| 6 | The other names are in strictly ascending order | `layout` |
| 7 | The manifest is within its ceiling | `too-large` |
| 8 | The manifest's CRC-32 | `digest` |
| 9 | It is UTF-8 without a byte order mark, JSON, within the nesting and other limits of canonical JSON | `manifest` |
| 10 | It names a `klang-package/<n>` | `not-a-package` |
| 11 | `<n>` is 1 | `newer` |
| 12 | It is written canonically | `manifest` |
| 13 | After leaving out (§4): the reader's schema, the forms of §3.6 and §3.9, sets, the rules of §3.10 | `manifest` |
| 14 | The entries for pictures the reader keeps are together within the ceiling, and those for sounds within theirs | `too-large` |
| 15 | Then each other entry in turn: | |
| | `signature.json` is within its ceiling, and its CRC-32 fits | `too-large`, `digest` |
| | Any other name has the form of §1.1, with a digest not seen before in its folder | `unnamed` |
| | `plugin/`: a file of a way names that digest and size, with that ending | `unnamed` |
| | `plugin/`: a way naming it so has a `permission` | `permission` |
| | `media/`: an item names that digest and size, with the right ending | `unnamed` |
| | Its CRC-32 and digest; a picture's stated width and height, a sound's `rate`, `channels` and `frames` | `digest` |
| 16 | Every media item the reader keeps has its entry | `missing` |
| 17 | The maker's signature, where the reader checks it (§7) | `signature` |

Step 15 looks at the manifest as it was parsed, before anything was left out: a file or picture that only a part left
out names is still named. Steps 14 and 16 look at what is kept. A `plugin/` entry named only by ways whose `how` the
reader doesn't know (by an object of their `files` with its `sha256` and `bytes`) is checked by digest and size alone:
neither its ending nor a `permission`.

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

## 8 · May it go on this Mac, and what must the person know first?

One question, with one answer for whoever shows a plugin, installs it, updates it or lets a release install by itself. It
is worked out from the package as it was read, and:

- **the Mac**: its processor and its macOS; or none, for what is to be known of the plugin anywhere;
- **the version that is there**, if one is: what the person was told before it came (§8.3), and how each of its bundles was
  signed ([the receipt](../receipt/klang-receipt-4.md) has the `level`; asked for no Mac, on each processor); or
  null for that, where whoever offers it reviews each version for the person.

What only an installer can find out isn't in it: free space, other copies, apps that have the plugin open. Nor is what a
feed says of the package now ([klang-feed/1 §5](../feed/klang-feed-1.md)).

### 8.1 · The answers

Each has a `kind`, a sentence, and one of three ways to `tell` it:

| `tell` | Means |
| --- | --- |
| `cannot` | It can't be installed on this Mac. Nothing asks for a yes to it |
| `before-installing` | The person is told, and says yes, before anything is installed. It is on the page as well |
| `page` | The plugin's page has it |

They come in that order; within it in the vocabulary's, and kinds it lacks last, as the package has them.

**The traits of the looks** are each an answer. Each is told before installing where its look, or the
vocabulary's least for it, says so. A kind that several looks found is there once: as the first of those that are told
before installing has it, or else as the first has it. So where its maker and a reviewer don't agree, the person never
reads the milder of the two. **A reader may tell a trait
earlier than its package does, and never later.**

### 8.2 · What the package shows by itself

*The way* for a processor is the first of `install` that is `ready-made`, has files for it and gives a bundle; *its
bundles* are those it gives. Asked for no Mac, both processors' count together, and of two sizes the larger.

| Kind | When | Details | `cannot` |
| --- | --- | --- | --- |
| `needs.newer-reader` | Every way was left out (§4) | | Always |
| `lacks.way` | Else, no processor has a way | | Always |
| `needs.processor` | A processor has a way | `macs`: that one, or `both`; `mac`: this Mac's, where it has none | Where this Mac's has none |
| `needs.macos` | There are bundles: the way's, or where there is none the package's | `macos`: the newest `minimumMacos` of them; `has`: this Mac's, where that is older | Where a processor has a way, and this Mac an older macOS |
| `needs.licence-text` | `mustAccept`, and no `texts` | | Always |
| `asks.licence` | `mustAccept`, and `texts` | `texts` | |
| `asks.first` | A version is there, and `release.askFirst` isn't null | `why`: that | |
| `comes-as.formats` | There are bundles, as for `needs.macos` | `formats`: each once, joined by a comma and a space | |
| `signed.how` | This Mac has a way | `level`: the least of its signing entries for this processor, in the order `none`, `ad-hoc`, `developer-id`, `notarized`; `bundles`: those that make it not known (§8.3) | |
| `takes.space` | This Mac has a way | `download`: its files for this processor; `installed`: its bundles, and the package's `data` that says its `bytes`; both in bytes | |

### 8.3 · Told already

Of what is told before installing, an answer is **known** where the person was told the same of the version that is there.
**The same** is the kind, a space, and the details in canonical JSON: what an installer writes down of each when it places
the plugin. Another word in a detail is another thing to tell. A kind that is asked `again` is never known. `signed.how` is
known where every bundle that Apple didn't check was there before, signed no better than now, on the same processor;
and where that is null.

**An installer asks for a yes to every such answer that isn't known**, in its sentence. **A release that has one never
installs by itself.** Whoever lets releases do so ([klang-feed/1 §5.6](../feed/klang-feed-1.md)) asks this of each revision
it may come over, as if the person had been told all of that one's.

## History

- 2026-12-25: `looked` (§3.11), `bytes` of a data folder (§3.6), and §8. An older reader ignores the fields.
- 2026-12-21: first draft.
