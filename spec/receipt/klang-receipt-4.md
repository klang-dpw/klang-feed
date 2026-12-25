# `klang-receipt/4`: what was placed, and the bundle digest

**Draft of 21 December 2026.** Schema: [klang-receipt-4.schema.json](klang-receipt-4.schema.json).
[Conformance](../../conformance/README.md#bundle-digests).

When an installer places a plugin from a package, it writes one receipt for it. The receipt is the only ground for
taking anything away again, and **what a verifier reads to check a Mac**: every placed item, by digest, against the
package and the feed it came from. So its form, the bundle digest, and what may be taken from an archive are public.

Where receipts lie, and what they are called, is the installer's choice; `klang-verify` reads every `.json` file directly
in the folder it is given. Versions 1 to 3 were never published. A reader refuses them.

## 1 · The receipt

```json
{ "format": "klang-receipt/4",
  "from": { "feed": "<feed identity, or null>", "id": "example-audio/example-gate", "revision": 4,
            "digest": "<package digest>", "signedBy": null },
  "name": "Example Gate", "maker": "Example Audio", "version": "1.2.0",
  "of": ["<digest of each file it was placed from>"],
  "named": ["<every digest a feed withdraws this revision by>"],
  "components": [{ "format": "VST3", "nativeId": "abcdef019182faeb54696c7267743132" }],
  "plugins": { "VST3:abcdef019182faeb54696c7267743132": "Example Gate" },
  "signing": [{ "bundle": "Example Gate.vst3", "level": "notarized", "sealed": true, "team": "ABCDE12345", "name": null }],
  "installedAt": "2026-12-21T09:30:00Z",
  "items": [
    { "root": "plugins", "place": "VST3/Example Gate.vst3", "sha256": "<bundle digest>" },
    { "root": "library", "place": "Audio/Presets/Example Audio/Gate/Warm.vstpreset", "sha256": "<file digest>" }
  ],
  "x-local": {} }
```

| Field | Says |
| --- | --- |
| `from.feed` | The feed's identity ([klang-feed/1 §1.3](../feed/klang-feed-1.md#13--the-feeds-name-and-identity)); null for a file a person sent |
| `from.id`, `from.revision`, `from.digest` | The package, by id, revision and manifest digest. In a sent file the id is the sender's claim |
| `from.signedBy` | The team of the maker's signature on the package (`klang-signature/1`), or null |
| `name`, `maker`, `version` | As the package said, to show |
| `of` | The digests of the files the items were taken from |
| `named` | Every digest whose withdrawal takes this revision away ([klang-feed/1 §5.6](../feed/klang-feed-1.md), step 7): the package's, its file's, and those of every file and source it names, for any Mac. A later feed withdraws a file without saying of which revision it was, so a receipt has to |
| `components` | What a host knows the plugin by: `{ format, nativeId }`, the native ID written as the package writes it |
| `plugins` | Which of the package's plugins each component is, by `<format>:<nativeId>` |
| `signing` | How each bundle's code was found signed on this Mac; `name` is whose Developer ID it is, where the installer looked |
| `installedAt` | A time |
| `items` | Everything placed: `root` is `plugins` (the person's `Library/Audio/Plug-Ins`, with a bundle in the folder of its format: `Components` for AU, `VST3`, `CLAP`) or `library` (the person's `Library`); `place` a path below it with no empty, `.` or `..` part; `sha256` the bundle digest of a bundle (§2), the SHA-256 of a file; `wasHere: true` where the same item lay there before the installer came |
| `x-local` | The installer's own record (kept versions, the person's choices); no part of this specification, ignored by verifiers |

## 2 · The bundle digest, version 1

A bundle is a folder. Its digest is the SHA-256 of a text built by walking the folder:

1. List each folder's entries. Leave out every regular file named `.DS_Store`, and the regular file `Contents/CodeResources`
   directly in the bundle's `Contents` (where a stapled notarization ticket is written: stapling changes no code).
   Write each name in Unicode NFC, as disks differ in how they keep it, and sort the names by UTF-16 code units (not
   by code points: U+1F600 comes before U+FB01).
2. For each entry in that order, with `path` the path from the bundle's top, its names in NFC joined by `/`, in UTF-8:
   - a symbolic link: the line `L <path> <target>`, `target` exactly as the link holds it;
   - a folder: the line `D <path>`, then its entries, recursively;
   - a file: the line `F <path> <x> <sha256>`, `x` is `x` if any execute bit is set and `-` otherwise, `sha256` the
     file's digest.
   Each line ends with a line feed (`0x0A`).
3. The digest is the SHA-256 of the lines in order.

A bundle that holds anything else (a pipe, a socket, a device), a name or link target that isn't UTF-8 or holds a line
feed, or two names that are one in NFC, has no digest, and is never placed.

Nothing else counts: not times, owners, other permission bits, extended attributes (the quarantine mark among them),
or resource forks. So the same bundle has the same digest on every Mac, before and after macOS has looked at it.

## 3 · What may be taken from an archive

An installer, and a verifier making the same digests, takes the bundles and data folders a way names from its
files like this:

- **ZIP**: extracted with the platform's archive tool (`ditto -x -k`). **Disk image**: attached read-only, unbrowsed,
  with nothing opened by itself, and its top-level entries copied except those beginning with `.` and links; one that
  asks for a licence is opened only where the package says `mustAccept` and the person said yes. **Installer package**:
  expanded (`pkgutil --expand-full`), **never installed**: no script in it runs. A file found inside, outside any bundle, whose name ends in `.zip`,
  `.dmg` or `.pkg` (in any capitals) is opened the same way, at most
  two levels deep; one that lies deeper is a file like any other. **Each archive is opened into a new folder that no
  archive's files lie in**, as a link among them could lead out. All that is opened for a way together is at most
  32 GiB, 500,000 entries and 64 archives; beyond any of them the way fails.
- **A bundle is found by its name**: a folder of that name, character for character in NFC,
  anywhere in the opened files with no folder above it whose name ends, in any capitals, in `.component`, `.vst3`, `.clap`, `.app`,
  `.framework`, `.bundle` or `.plugin`. Found more than once, those whose `Contents` holds no `MacOS`, as the disk folds names, are for
  another system and left aside, unless none has it. All that remain must have the same bundle digest, else the way fails.
- **A link inside a bundle must be relative and stay inside the bundle at every step**, followed from the bundle's own top
  and never through what lies around it: one that leads out of it, also on the way, or nowhere, fails the way.
- **A bundle must be to macOS what it is to its readers.** One whose `Contents` holds another name than `Info.plist` that
  begins with `Info` and ends with `plist`, as the disk folds names, or whose `Info.plist` is written neither as XML nor in
  the binary form, can't be written out as XML, names its program by anything but text, or has `NSExecutable`, or `CFBundleExecutable`, `AudioComponents`, `LSMinimumSystemVersion`,
  `CFBundleShortVersionString` or `CFBundleVersion` followed by `-` or `~`, which macOS reads in place of the plain ones,
  fails the way.
- **Nothing beside the bundles runs.** A data file that begins as a program (Mach-O, or one for several processors) or
  with `#!` fails the way; the others are placed without an execute bit.
- **A bundle is signed as its package says**, for every processor the way's `signing` speaks of that the opened files
  are for: no less than its `level`, `sealed` where that says so, and by its `team`; and where the package has a maker's
  signature, by that team ([klang-package/1 §7](../package/klang-package-1.md#7--the-makers-signature)). All of the
  program's code counts, also for processors nobody asked about. Otherwise the way fails. Where the package says
  `notarized` and Apple can't be asked, the way waits.
- **An installer marks what Apple notarized as downloaded** (`com.apple.quarantine`), so that macOS goes on asking whether
  that still stands. Of any other bundle it says so to the person, who decides.
- **A data folder** is the folder, no more inside a bundle than a bundle is, whose path is the way's `from` or ends in `/` and it, part for part in NFC. Found more
  than once, all must hold the same files by the same paths and digests, else the way fails. A link in it is left out; its regular
  files are placed below `to`, each by its own digest, leaving out `.DS_Store`.
- **The same package** is one whose receipt has the same `from.feed` and the same `from.id`, and `from.feed` isn't null: a
  sent file's id is only its sender's claim. **A plugin an act replaces** is the same package's, or another the person
  said yes to replacing.
- **Nothing of the person's is overwritten.** A file that lies already at a data file's place is replaced only where the
  receipt of a plugin this act replaces lists it, without `wasHere`, and its digest is still the one recorded. Any other
  stays as it is, and the new receipt doesn't list it (or lists it with `wasHere`, where it is the same file).
- **A folder's name is the author's claim.** Where a data folder exists already and no receipt of the same package lists
  a file in it, the installer asks first and names it, unless the package comes from a feed: there whoever approves it
  sees every folder it names.
- A bundle of another origin is replaced only after the person said yes, and is moved to the Trash.
- **An installer never writes into the folders it keeps its own records, keys and copies in**, whatever a package is
  called. It judges that by where a place ends: links the person made on the way there (presets kept on another disk)
  are followed, and nothing it places is such a link.
- Nothing else is taken. Nothing an archive says about where it wants to go is followed.

## 4 · Checking a Mac

A verifier (this repository's is `klang-verify`) reads the receipts, and for each:

1. computes again the digest of every item where it lies, and reports any that differ or are gone;
2. reads the feed named in `from.feed` (as a conforming reader of [klang-feed/1](../feed/klang-feed-1.md)) and finds
   the package `from.id` at `from.revision` with digest `from.digest`, among the offered or earlier revisions, and
   whether it, or any digest in `of` or `named` or that the package itself names, is withdrawn;
3. fetches the files the package names (checked by digest), takes their contents as §3 says, and checks that each
   item's digest is one the package's files give for that place. A bundle built from source gives no digest anyone else
   can make: it is reported as `built here`, and its digest is checked by step 1 alone.

A receipt from a sent file (`from.feed` null) is checked by steps 1 and 3 against the package, if the person still has
it.

## History

- 2026-12-21: first draft.
