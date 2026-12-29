# `klang-feed/1`: a feed of packages

**Draft of 21 December 2026.** Schemas: [schemas/](schemas/). [Conformance](../../conformance/README.md#feeds).

A feed offers [packages](../package/klang-package-1.md). **It is a set of signed files at an address, not a server**:
any reader can read it, anyone can run one, and it may be served by any static host, a folder or a mirror, since the
signatures, not the host, are what is trusted.

A feed's metadata is [The Update Framework](https://theupdateframework.github.io/specification/v1.0.33/) (TUF), version
1.0, with consistent snapshots. **Everything TUF requires of a client holds**; this document adds the roles' shape,
the files a feed signs, and the rules a reader applies on top (§5). A generic TUF client can read a feed and check
its signatures, but **isn't a conforming reader** unless it also applies §5.

## 1 · Roles

| Role | Held | Signs | A writer lets it last |
| --- | --- | --- | --- |
| `root` | Offline, a threshold of keys | Which keys hold `root`, `targets`, `snapshot` and `timestamp` | 1 year at most |
| `targets` | Offline: **the approval** | The top-level targets (§3.1) and exactly two delegations: `status` and `plugins` | 6 months at most |
| `plugins` (delegated by `targets`) | Offline, the approval's keys | No targets; one succinct delegation to its bins | 1 year at most |
| `bin-<hex>` (delegated by `plugins`) | Offline, the approval's keys | A plugin's files (§3.2), by path | 1 year at most |
| `status` (delegated by `targets`) | Online | Only `status/now.json` | 8 days at most |
| `snapshot`, `timestamp` | Online | TUF's freshness | 8 days at most |

A reader holds a role to its own `expires` (TUF), and only the online roles to a longest time besides (§5.1).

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

`plugins` delegates by TUF's succinct roles, with `name_prefix` `"bin"` and a `bit_length` from 1 to 14 that **never
changes for the life of the feed**: 8 (256 bins) is the recommended value, enough for tens of thousands of packages.
`plugins` signs no targets of its own; a reader MUST refuse one that does, or whose delegation is otherwise
(`delegations`). **`status` and the bins delegate nothing**: one that does is refused alike. A writer signs `status` with the online key that signs `snapshot` and `timestamp`; a reader needn't
check that they are the same. A bin's name is `bin-` followed by its number in lowercase hexadecimal, padded
to `ceil(bit_length / 4)` digits.

### 1.2 · Keys

P-256 (`keytype` `ecdsa`, `scheme` `ecdsa-sha2-nistp256`, the public key in PEM; the signature is DER, over the SHA-256
of the [signed body](../README.md#conventions)) or Ed25519 (`ed25519` for both, the public key in hexadecimal). A
feed SHOULD use P-256 for `root`, `targets`, `plugins` and the bins (hardware keys and secure enclaves make it), and
MAY use Ed25519 for the online key. A reader MUST verify both. A key's id is the SHA-256 of the key's canonical form, as
TUF recommends. Whoever signs a root that another prepared MUST make each id again: one key under another's id would be
shown as the one, and sign as the other.

### 1.3 · The feed's name and identity

`root` carries, beside TUF's fields:

```json
"x-klang": { "feed": "klang-feed/1", "name": "Example Studio" }
```

`name` is plain text of 1 to 80 characters, shown to a person. **A feed's identity is the SHA-256 of the bytes of its
`1.root.json`**: a reader that adds a feed verifies every root from the first, so a feed stays itself through any
change of keys, whatever its name or address. A reader MUST refuse a root whose
`consistent_snapshot` isn't `true` (`malformed`), or without `x-klang.feed` equal to
`klang-feed/1` (`not-a-feed`); a root naming `klang-feed/<n>` for another `<n>` of 1 to 6 digits is `newer`. Every
root is held to this as it arrives, the first and each later one, before anything it names is read.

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
  feed.json                                        optional, unsigned: hints for adding the feed (interfaces)
```

Every target gives its length and one digest, its SHA-256; one
that gives otherwise is `malformed` when it is used, and spoils no other target of its role. One with path `catalog/1.json` and digest `d` is stored at `targets/catalog/d.1.json`. A feed MAY serve the
targets of `files/` from another address, each there by the last part of its name alone (`<sha256>.<name>`), which its digest
makes one file's, so that a place without folders will do; where is no part of the signed feed. `reports/` and `feed.json` are
never read to decide anything.

## 3 · Targets

**Each JSON target is checked against its schema** before anything in it is used; members the schema doesn't name are
ignored. One that isn't JSON or doesn't fit is `malformed`; one whose `format` names another number is `newer`, and so
is one whose optional `requires`, a list of words, holds a word the reader doesn't know (version 1 defines none): so a
later writer can say what an older reader may not skip. All three of §3.1 must be there, with `catalog/1.json` the first part (`missing`). A catalog part whose `part` isn't its `<k>`, or an id that the catalog holds twice, is
`malformed`.

### 3.1 · Top-level targets (signed by `targets`)

| Path | Schema | Says |
| --- | --- | --- |
| `catalog/<k>.json`, `<k>` 1, 2, 3 … without leading zeros | [catalog.schema.json](schemas/catalog.schema.json) | The catalog in parts: every offered package's manifest |
| `policy.json` | [policy.schema.json](schemas/policy.schema.json) | Per package: the revision offered, earlier ones still good, floor, since when, optionally since when the feed has had the plugin (`first`), fit to install by itself; and files withdrawn for ever |
| `bins/index.json` | [bins.schema.json](schemas/bins.schema.json) | The version and digest of `plugins` and of every bin this approval stands behind |

**They agree with each other.** Every package the catalog holds has an entry in `policy.packages`, whose `offered`
is the manifest's `revision`; the entry's `digest` is the SHA-256 of its manifest written as canonical JSON, and equals
`custom.klang.manifest` of the target `packages/<id>/<offered>.klang-package`. A reader that finds otherwise, or that
can't read the manifest as [klang-package/1](../package/klang-package-1.md), leaves that package out, and a writer refuses
to sign it.

**What a feed offers** is every package of the catalog that so agrees, whose offered revision isn't below its floor,
and whose manifest and package file nothing withdraws (§5.6). A paused or unfit one, or one with a withdrawn file, is still offered to look at,
with what is wrong. **Looking needs no fresh status**: where the status can't be used, for whatever reason, a reader still
shows the feed, without what the policy and the statuses it saw before withdrew, and says that it doesn't know the
newest. It installs nothing then (§5.6).

**Top-level targets MUST NOT name a path beginning `status/`, `packages/`, `media/` or `files/`** (`top`): a plugin's
files are reached only through `plugins`, and status only through `status`.

`targets` carries, beside TUF's fields, what the approval was made from, so anyone can make it again:

```json
"x-klang": { "feed": "klang-feed/1", "source": { "repository": "https://…", "commit": "<40 or 64 hex>" },
             "tool": { "name": "klang-feed", "version": "1.0.0" } }
```

`source` MAY be null for a feed not made from a repository. `notWithdrawn` MAY list digests that a status withdrew and
that whoever approves says were withdrawn wrongly (§4).

### 3.2 · A plugin's files (signed by a bin)

| Path | Says |
| --- | --- |
| `packages/<publisher>/<plugin>/<revision>.klang-package` | A package. Its target carries `custom.klang`: `{ "id": "<publisher>/<plugin>", "revision": <n>, "manifest": "<digest of its manifest>" }`, which MUST agree with the path and the package |
| `media/<publisher>/<plugin>/<sha256>.<ending>` | A picture or sound of the package, as a file by itself: the entry of the same name in a package |
| `files/<publisher>/<plugin>/<sha256>.<archive>` | A file of a way `ready-made` that the feed hosts, or a `permission`'s `source`, by the digest and archive its manifest gives |

In `media/` and `files/`, `<sha256>` is the target's own digest; otherwise it is `disagrees`. A path of another form than
these three is looked up nowhere: it is not found. Each path falls in the bin TUF's succinct roles give it (the first `bit_length` bits of the SHA-256 of the path).

### 3.3 · `status/now.json` (signed by `status`)

[status.schema.json](schemas/status.schema.json). What validation takes away, each with its reason and since when:
`paused` (a place to get a revision from that doesn't
work now, §5.6: `way` is `maker`, `feed`, `package` or `source`), `withdrawn` (a file by
digest, found harmful before the approval could be renewed), `unfit` (a revision no longer fit to install by itself).
`gone`, which MAY be absent: at most 2,000 addresses of pages that packages name and that
have not answered for a week, each with `since`. It is said anew in every status, and an address that answers again is not in it.
**Status only takes away** (§5.6).

### 3.4 · Lengths

A reader MUST refuse metadata or a target longer than this (`too-large`), before holding it whole. A writer SHOULD
stay well below. **A length its signer states is another matter**: the timestamp states the snapshot's, the snapshot
every other metadata file's, a target its own; a file of another length than stated, longer or
shorter, is `digest`.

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

## 4 · Making a feed

- **Revisions never change and never go back.** A writer refuses a package revision used before with another digest,
  and one not higher than the package's last.
- **A withdrawal by status goes into the next approval's policy**, which makes it last for ever (§5.6). Until one has it, **a
  writer MUST go on saying it in every status**, also over a later approval whose policy lacks the digest, and SHOULD tell the
  person publishing. It ends only where the person approving says, digest by digest, that the withdrawal was wrong:
  `x-klang.notWithdrawn` of that approval's `targets`, so that it is signed. Every approval since the one that is out
  counts for this, published itself or not. While the approval stays the same, a writer
  MUST also go on saying what the last status called unfit.
- **What lies where a feed is published is anybody's word** until its signature holds: a writer goes on from its versions,
  and from what its status says, only as far as the feed's own keys signed them. What an online key signed that the
  newest root has replaced counts for no version. What it withdrew or paused of the feed's own packages SHOULD be said on,
  as it only takes away, and told, so that a person looks at it (§5.7).
- **The last word is the newest status that lies there by the online key that counts now**, by its version, whichever the
  timestamp leads to. A writer MUST go on from that one: whoever may write to the place, or by mistake, can put an older
  one back without any key.
- **An approval follows the one that is out.** A writer MUST refuse to publish over an approval that isn't among those
  the new one was made on, compared by their signed bodies and not by their numbers: another copy of the feed's folder
  can have counted as far, and would take back what it never knew of. It SHOULD look for approvals and roots signed by its
  keys that lie there and that it doesn't know, whatever the timestamp says; and it MUST NOT leave a root of a later
  number there that isn't the feed's, as a reader asks for the next root by its number and would stop at it.
- **An approval** signs `targets`, `bins/index.json`, and every bin whose content changed, each such bin at a version
  one higher than its last. **A writer MUST NOT sign a bin or `plugins` at a version it has signed before with other
  content**; it reads the last `bins/index.json` to know. A new approval key signs `plugins` and every bin again.
- **The snapshot names every metadata file the feed has ever had**, with its current version and length: TUF readers
  refuse a snapshot that drops a name they knew.
- **A store commits metadata last and at once** ([FeedStore](../interfaces/README.md)): a reader sees the old feed or
  the new, never a mix.
- **The versions of the online roles never fall for anyone**, as long as their key is the same. A writer SHOULD give each the greater of one more than the
  last it can see and the time in seconds since 1970, so that a feed published to a new, empty place goes on for the
  Macs that read it before.
- The online roles are renewed at least daily, with expiries of 7 days; `targets` at least every 6 months; `root`
  yearly.

## 5 · Reading a feed: the rules on top of TUF

A conforming reader keeps, per feed, a trust store ([TrustStore](../interfaces/README.md)): the trusted root, the
newest metadata it accepted, and optionally the **floor**: a `targets` version and the digest of its signed body,
built into the reader for a feed it ships with. Its clock is `now`. **A clock earlier than the reader's own
build is wrong**: it reads nothing (`clock`). A reader that has never read a feed, and has
no floor for it, can be shown any
approval that hasn't expired by whoever holds the online key: that is why a reader ships with a floor for its own feed,
and why an approval lasts six months at most.

**A refresh** reads, in this order: the next roots, the timestamp, the snapshot and `targets`, as TUF says;
`bins/index.json`; and `status/now.json`. Any fault up to the index fails the refresh. **A fault of the status fails no
refresh, only the acts of §5.6**, with its kind; a status that can be used is remembered at once, whatever the refresh
was for. The catalog, the policy, `plugins`, the bins and a plugin's files are read when they are needed.
A reader may ask for any of these sooner, and side by side; it believes and stores each only in this order.

### 5.1 · The ceiling

A `timestamp.json`, `N.snapshot.json` or `N.status.json` whose `expires` lies more than **8 days** after `now` is
refused **before it is stored or believed** (`ceiling`); exactly 8 days is allowed. One already stored that
lies beyond the ceiling, and that the keys trusted now still sign, means the clock went back or the store was changed:
the reader says the clock may be wrong (`clock`):
a stored timestamp or snapshot so fails the refresh, a stored status the acts. **New roots are followed before the
stored timestamp and snapshot are judged so, and `targets` before the stored status**, so replacing the online key also
ends what a thief had stored. A reader MUST NOT delete a stored file beyond the ceiling: the stored versions are what
refuses a replay. A file has expired when `now` is its `expires` or later (`expired`).

### 5.2 · The floor

The `targets` in use MUST have a version at least the floor's, and at the floor's version the same
[digest of its signed body](../README.md#conventions) (`floor`).

### 5.3 · The shape

`targets` MUST have the delegations of §1.1 (`delegations`) and no top-level target of §3.1's forbidden paths (`top`).
`root` MUST name `klang-feed/1` (§1.3).

### 5.4 · The bin rule

**The `plugins` and the bin used to look up any path of §3.2 are the ones `bins/index.json` names: same version, same
[digest of the signed body](../README.md#conventions)**, whether fetched in this refresh or held from before; also when
the path isn't found (`bins`). A reader keeps the delegated roles it accepted, and where the snapshot names the version
it holds, uses that one without fetching it, as TUF clients do: so the rule matters for held bins most of all. A reader checks a bin it fetches
against the index before storing it, and always the one it uses. Without this rule, the online keys could serve an older bin, and with it a revision the approval took away.

### 5.5 · Checks run on what is used

Every rule in §5 is checked on the bytes as they arrive, before they are stored, or on the roles the reader holds in
memory for this read, before anything they name is used; never on a file read back from the trust store afterwards. A role refused after it was stored is
never used; one refresh at a time per trust store.

### 5.6 · Acts

To **install or update** a package `<id>` at revision `<n>` from a feed, the files of one of its ways come from one
**place**, for the processor of the Mac:

| Place | The way | It has the place when |
| --- | --- | --- |
| `maker` | `ready-made` | Every file for this processor has a `url` |
| `feed` | `ready-made` | A bin names every file for this processor, under `files/<id>/` |
| `package` | `ready-made` | Every file for this processor is carried in the package |
| `source` | `source` | Always |

A reader MUST, within the act and in this order:

1. refresh the feed, and refuse if any rule fails;
2. read `status/now.json` through the `status` role. A role past its expiry is `expired`; one that signs no
   `status/now.json` is `status`; any other fault is of its own kind. All refuse the act;
3. refuse a revision lower than the one installed from this feed (`older`), unless a person chose to go back to it. (A
   copy from anywhere else is replaced only after a yes, §7);
4. refuse a revision below the package's `floor` in `policy.json` (`below-floor`); and one that is neither its `offered`
   nor among its `earlier`, or of a package the policy doesn't name (`not-offered`);
5. look up `packages/<id>/<n>.klang-package` through `plugins` (§5.4); a path no bin names is `not-found`;
6. check the target's `custom.klang` against `<id>` and `<n>`, fetch the package, read it as
   [klang-package/1](../package/klang-package-1.md), and check that its manifest's digest is `custom.klang.manifest`
   and that it names `<id>` and `<n>`. Anything else, a package the reader refuses among it, is `disagrees`;
7. refuse it where a withdrawal names the package file's digest, its manifest's digest, or the digest of any file or
   `permission.source` of any of its ways, one the reader leaves out among them (`withdrawn`). **One harmful file withdraws the whole revision**, whichever
   way would be used;
8. take the first way, in the package's order, that the reader can use, that has the place (and, `ready-made`, files
   for this processor); where there is none, `no-way`;
9. refuse it where the status pauses `<id>` at `<n>` for that place (`paused`).

Every file it then fetches or takes from the package has the size and digest the manifest gives, before it is opened;
else the act fails (`digest`).

After `no-way` or `paused` a reader MAY try another place; which it tries first is its own choice.

**The withdrawals that count** are those of `policy.json`, those of the status, and those of every status the reader
accepted since the approval in use: **a reader remembers them**, and what those statuses called `unfit`, so the online key can't take
either back. A newer
approval (a higher version of `targets`) ends what was remembered, as it had the chance to withdraw for ever.

**An update installs by itself** only when besides all this (`ask` otherwise: a person may still install it):

- `policy.json` has an entry in the package's `byItself` whose `revision` is `<n>`, whose `from` holds the installed
  revision and whose `for` holds this processor;
- neither the status nor one remembered names `<id>` at `<n>` `unfit`;
- the package's `release.askFirst` is null and its `licence.mustAccept` is false;
- the way isn't `source`.

**Status only takes away.** A revision status pauses or withdraws is unavailable; it is never a reason to offer an
older one. What it names that no package has is ignored, and so is a `way` the reader doesn't know.

**A page that is `gone`** SHOULD NOT be offered as a package's website, manual or video. A licence or a source at such an address MUST still
be shown, and MAY be with a word that it didn't answer: whoever has the online key must not be able to hide a package's terms.

To **show** a feed, a reader MAY use the catalog and media of its last good refresh, also after expiry, and says that
the feed is out of date. It installs nothing from an expired feed.

### 5.7 · Keys changing

A new root replaces any key of `root`, `targets`, `snapshot` and `timestamp`. **The online key is named twice**: in
root, for `snapshot` and `timestamp`, and in the approval, for `status`. So it is replaced by a new root *and* a new
approval, published together; with only one of them, the other role's files stop verifying. When the new root names
other `timestamp` or `snapshot` keys, the stored timestamp and snapshot no longer verify and are fetched afresh, so
**a feed recovers from versions a thief signed far ahead by replacing the online key**. Roots are fetched one version after another, each signed by the threshold of the one
before and of itself. A reader MUST follow at least 256 new roots in one refresh.

## 6 · Problems

**A reader refuses where any check fails.** It answers with the kind of a check that failed; where several fail, any of
their kinds is a right answer, and the one of this order the best: for each file as it arrives (each root, the
timestamp, the snapshot, targets, then the delegated roles and targets as they are needed), that it is there, its
ceiling of length, its stated length and digest, its form, its signature, its version, its expiry, then the rules of
§5. The steps of §5.6 are in their order always. (The vectors have one
fault each.) What a root says of itself (§1.3) counts only once its signatures hold: nobody else may say that a feed is
`newer`.

A failure of the network is no answer about the feed: a reader says that it couldn't read it, and keeps what it holds.

| Kind | Means |
| --- | --- |
| `not-a-feed`, `newer` | §1.3, §3 |
| `clock` | §5, §5.1: the clock is earlier than the reader's build, or a stored file lies beyond the ceiling |
| `missing` | What must be there isn't: the timestamp, a file another names, a role the snapshot doesn't name, a target of §3.1 |
| `too-large` | §3.4: longer than its ceiling |
| `digest` | A file whose length or digest isn't what its signer states |
| `ceiling` | §5.1 |
| `malformed` | Not JSON, not of the form TUF or its schema gives, a target with another digest than one SHA-256, a root without consistent snapshots |
| `signature` | A role not signed by its threshold |
| `version` | A role older than one trusted, not the version the snapshot names, or a snapshot that drops a name |
| `expired` | A role at or past its expiry |
| `floor` | §5.2 |
| `delegations`, `top` | §1.1, §3.1, §5.3 |
| `bins` | §5.4 |
| `status`, `older`, `below-floor`, `not-offered`, `not-found`, `disagrees`, `withdrawn`, `no-way`, `paused`, `ask` | §5.6 |

## 7 · More than one feed

A reader MAY read many feeds, each with its own trust store, known by its identity (§1.3). A feed added by a person is
vouched for by that person. Packages from one feed never update packages from another: what one feed
placed, another feed's package or a sent file replaces only after the person said yes, also where the ids are the same.

## History

- 2026-12-21: first draft.
- 2026-12-29: `policy.json` may say when a plugin came to the feed (`first`).
