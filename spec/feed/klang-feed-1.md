# `klang-feed/1`: a feed of packages

**Draft of 21 December 2026.** Schemas: [schemas/](schemas/). Conformance:
[../../conformance/feed/](../../conformance/README.md#feeds).

A feed offers [packages](../package/klang-package-1.md). **It is a set of signed files at an address, not a server**:
any reader can read it, anyone can run one, and it may be served by any static host, a folder or a mirror, since the
signatures, not the host, are what is trusted.

A feed's metadata is [The Update Framework](https://theupdateframework.github.io/specification/v1.0.33/) (TUF), version
1.0, with consistent snapshots. **Everything TUF requires of a client holds**; this document adds the roles' shape,
the files a feed signs, and the rules a reader applies on top (§5). A generic TUF client can read a feed and check
its signatures, but **isn't a conforming reader** unless it also applies §5.

## 1 · Roles

| Role | Held | Signs | Expires |
| --- | --- | --- | --- |
| `root` | Offline, a threshold of keys | Which keys hold `root`, `targets`, `snapshot` and `timestamp` | 1 year at most |
| `targets` | Offline: **the approval** | The top-level targets (§3.1) and exactly two delegations: `status` and `plugins` | 6 months at most |
| `plugins` (delegated by `targets`) | Offline, the approval's keys | No targets; one succinct delegation to its bins | 1 year at most |
| `bin-<hex>` (delegated by `plugins`) | Offline, the approval's keys | A plugin's files (§3.2), by path | 1 year at most |
| `status` (delegated by `targets`) | Online | Only `status/now.json` | 8 days at most |
| `snapshot`, `timestamp` | Online | TUF's freshness | 8 days at most |

### 1.1 · The delegations, exactly

A `targets` role MUST delegate exactly these two roles, in this order, and a reader MUST refuse one that delegates
anything else, or these otherwise (`delegations`):

```json
"delegations": {
  "keys": { "<keyid>": { … } },
  "roles": [
    { "name": "status",  "keyids": ["<online>"],   "threshold": 1, "terminating": true, "paths": ["status/now.json"] },
    { "name": "plugins", "keyids": ["<approval>"], "threshold": 1, "terminating": true,
      "paths": ["packages/*/*/*", "media/*/*/*", "files/*/*/*"] }
  ]
}
```

(`keyids` and `threshold` are the feed's; `paths` and `terminating` are fixed.) A `*` in a TUF path pattern matches
within one level of the path only, so each pattern names the full depth.

`plugins` delegates by TUF's succinct roles, with `name_prefix` `"bin"` and a `bit_length` from 1 to 16 that **never
changes for the life of the feed**: 8 (256 bins) is the recommended value, enough for tens of thousands of packages.
`plugins` signs no targets of its own. A bin's name is `bin-` followed by its number in lowercase hexadecimal, padded
to `ceil(bit_length / 4)` digits.

### 1.2 · Keys

`ecdsa-sha2-nistp256` (P-256; the signature is DER over the SHA-256 of the canonical signed body) or `ed25519`. A
feed SHOULD use P-256 for `root`, `targets`, `plugins` and the bins (hardware keys and secure enclaves make it), and
MAY use Ed25519 for the online key. A reader MUST verify both.

### 1.3 · The feed's name and identity

`root` carries, beside TUF's fields:

```json
"x-klang": { "feed": "klang-feed/1", "name": "Example Studio" }
```

`name` is plain text of 1 to 80 characters, shown to a person. **A feed's identity is the SHA-256 of the bytes of its
`1.root.json`**: a reader that adds a feed verifies every root from the first, so a feed stays itself through any
change of keys, whatever its name or address. A reader MUST refuse a root without `x-klang.feed` equal to
`klang-feed/1` (`not-a-feed`); a root naming `klang-feed/<n>` for another `n` is `newer`.

## 2 · The layout

```
<address>/
  metadata/
    1.root.json  2.root.json …           every root, in order
    timestamp.json                       the only file fetched by name alone
    <n>.snapshot.json  <n>.targets.json  <n>.status.json  <n>.plugins.json  <n>.bin-<hex>.json
  targets/
    <folder>/<sha256>.<name>             each target under its digest (TUF's consistent snapshots)
  reports/<publisher>/<plugin>/<revision>.json     optional, unsigned: klang-report/1
```

A target with path `catalog/1.json` and digest `d` is stored at `targets/catalog/d.1.json`. A feed MAY serve the
targets of `files/` from another address, by the same names; where is no part of the signed feed. `reports/` is
evidence for people and never read to decide anything.

## 3 · Targets

### 3.1 · Top-level targets (signed by `targets`)

| Path | Schema | Says |
| --- | --- | --- |
| `catalog/<k>.json` | [catalog.schema.json](schemas/catalog.schema.json) | The catalog in parts: every offered package's manifest |
| `policy.json` | [policy.schema.json](schemas/policy.schema.json) | Per package: earlier revisions, floor, since, fit to install by itself; and files withdrawn for ever |
| `bins/index.json` | [bins.schema.json](schemas/bins.schema.json) | The version and digest of `plugins` and of every bin this approval stands behind |

**They agree with each other.** Every package the catalog holds has an entry in `policy.packages`, whose `offered`
is the manifest's `revision`; the entry's `digest` is the SHA-256 of its manifest written as canonical JSON, and equals
`custom.klang.manifest` of the target `packages/<id>/<offered>.klang-package`. A reader that finds otherwise leaves
that package out (`disagrees`); a writer refuses to sign it.

**Top-level targets MUST NOT name a path beginning `status/`, `packages/`, `media/` or `files/`** (`top`): a plugin's
files are reached only through `plugins`, and status only through `status`.

`targets` carries, beside TUF's fields, what the approval was made from, so anyone can make it again:

```json
"x-klang": { "feed": "klang-feed/1", "source": { "repository": "https://…", "commit": "<40 or 64 hex>" },
             "tool": { "name": "klang-feed", "version": "1.0.0" } }
```

`source` MAY be null for a feed not made from a repository.

### 3.2 · A plugin's files (signed by a bin)

| Path | Says |
| --- | --- |
| `packages/<publisher>/<plugin>/<revision>.klang-package` | A package. Its target carries `custom.klang`: `{ "id": "<publisher>/<plugin>", "revision": <n>, "manifest": "<digest of its manifest>" }`, which MUST agree with the path and the package |
| `media/<publisher>/<plugin>/<name>` | A picture or sound shown for the plugin |
| `files/<publisher>/<plugin>/<name>` | A plugin file the feed hosts, or its source where a licence asks for that |

Each path falls in the bin TUF's succinct roles give it (the first `bit_length` bits of the SHA-256 of the path).

### 3.3 · `status/now.json` (signed by `status`)

[status.schema.json](schemas/status.schema.json). What validation takes away, each with its reason and since when:
`paused` (a place or way to get a revision that doesn't work now: `maker`, `feed`, `source`), `withdrawn` (a file by
digest, found harmful before the approval could be renewed), `unfit` (a revision no longer fit to install by itself).
**Status only takes away** (§5.6).

### 3.4 · Lengths

A reader MUST refuse metadata or a target longer than this (`too-large`), before reading it whole. A writer SHOULD
stay well below.

| File | Most |
| --- | --- |
| `N.root.json` | 512 KiB |
| `timestamp.json` | 16 KiB |
| `N.snapshot.json` | 4 MiB |
| `N.targets.json`, `N.status.json` | 1 MiB |
| `N.plugins.json` | 64 KiB |
| `N.bin-<hex>.json` | 8 MiB |
| `catalog/<k>.json` | 16 MiB |
| `policy.json` | 16 MiB |
| `bins/index.json` | 4 MiB |
| `status/now.json` | 1 MiB |
| A package, picture or file | the length its target states |

Where the snapshot or timestamp states a length, the smaller counts.

## 4 · Making a feed

- **Revisions never change and never go back.** A writer refuses a package revision used before with another digest,
  and one not higher than the package's last.
- **An approval** signs `targets`, `bins/index.json`, and every bin whose content changed, each such bin at a version
  one higher than its last. **A writer MUST NOT sign a bin or `plugins` at a version it has signed before with other
  content**; it reads the last `bins/index.json` to know. A new approval key signs `plugins` and every bin again.
- **The snapshot names every metadata file the feed has ever had**, with its current version and length: TUF readers
  refuse a snapshot that drops a name they knew.
- **A store commits metadata last and at once** ([FeedStore](../interfaces/README.md)): a reader sees the old feed or
  the new, never a mix.
- The online roles are renewed at least daily, with expiries of 7 days; `targets` at least every 6 months; `root`
  yearly.

## 5 · Reading a feed: the rules on top of TUF

A conforming reader keeps, per feed, a trust store ([TrustStore](../interfaces/README.md)): the trusted root, the
newest metadata it accepted, and optionally the **floor**: a `targets` version and the digest of its signed body,
built into the reader for a feed it ships with. Its clock is `now`.

### 5.1 · The ceiling

A `timestamp.json`, `N.snapshot.json` or `N.status.json` whose `expires` lies more than **8 days** after `now` is
refused **before it is stored or believed** (`ceiling`). One already stored that lies beyond the ceiling means the
clock went back or the store was changed: the reader refuses to read the feed and says the clock may be wrong
(`clock`). It MUST NOT delete it: the stored versions are what refuses a replay.

### 5.2 · The floor

After a refresh, the `targets` in use MUST have a version at least the floor's, and at the floor's version the same
digest of its signed body in canonical JSON (`floor`).

### 5.3 · The shape

`targets` MUST have the delegations of §1.1 (`delegations`) and no top-level target of §3.1's forbidden paths (`top`).
`root` MUST name `klang-feed/1` (§1.3).

### 5.4 · The bin rule

**The `plugins` and the bin used to look up any path of §3.2 are the ones `bins/index.json` names: same version, same
digest of the signed body in canonical JSON**, whether fetched in this refresh or held from before; also when the path
isn't found (`bins`). A reader SHOULD check a bin's bytes against the index before storing it, and MUST check what it
uses. Without this rule, the online keys could serve an older bin, and with it a revision the approval took away.

### 5.5 · Checks run on what is used

Every rule in §5 is checked on the bytes as they arrive, before they are stored, or on the roles the reader holds in
memory for this read; never on a file read back from the trust store afterwards. A role refused after it was stored is
never used; one refresh at a time per trust store.

### 5.6 · Acts

To **install or update** from a feed, a reader MUST, within the act:

1. refresh the feed, and refuse if any rule fails;
2. have a `status/now.json` from the `status` role that hasn't expired (`status`); a missing one refuses the act;
3. look up the package's path through `plugins` (§5.4), and check that its target's `custom.klang` agrees with the
   path, and the package's manifest digest with `custom.klang.manifest`;
4. refuse a revision below the package's floor in `policy.json`, any file withdrawn in `policy.json` or `status`, and
   a revision `status` pauses for the way it would use;
5. never install a lower revision over a higher one.

**Status only takes away.** A revision status pauses or withdraws is unavailable; it is never a reason to offer an
older one, and no older one below the floor is ever offered. `status` can't name a path the targets don't: a name it
gives that no package has is ignored.

To **show** a feed, a reader MAY use the catalog and media of its last good refresh, also after expiry, and says that
the feed is out of date. It installs nothing from an expired feed.

### 5.7 · Keys changing

A new root replaces any key of `root`, `targets`, `snapshot` and `timestamp`. **The online key is named twice**: in
root, for `snapshot` and `timestamp`, and in the approval, for `status`. So it is replaced by a new root *and* a new
approval, published together; with only one of them, the other role's files stop verifying. When the new root names
other `timestamp` or `snapshot` keys, the stored timestamp and snapshot no longer verify and are fetched afresh, so
**a feed recovers from versions a thief signed far ahead by replacing the online key**. Roots are fetched one version after another, each signed by the threshold of the one
before and of itself.

## 6 · Problems

| Kind | Means |
| --- | --- |
| `not-a-feed`, `newer` | §1.3 |
| `signature` | A role not signed by its threshold |
| `version` | A role older than one trusted, or not the version the snapshot names |
| `expired` | A role past its expiry |
| `ceiling`, `clock` | §5.1 |
| `floor` | §5.2 |
| `delegations`, `top` | §5.3 |
| `bins` | §5.4 |
| `status` | §5.6, step 2 |
| `too-large` | §3.4 |
| `disagrees` | §3.1: catalog, policy and package targets that don't agree; that package is left out |
| `digest` | A file whose length or digest isn't what its signer states: a target's, or a metadata file's length in the snapshot (which a writer always states, so a file served under another version's name is usually refused here) |
| `not-found` | A path no role names (an answer, not an error) |

## 7 · More than one feed

A reader MAY read many feeds, each with its own trust store, known by its identity (§1.3). A feed added by a person is
vouched for by that person. Packages from one feed never update packages from another.

## History

- 2026-12-21: first draft, from trial F1.
