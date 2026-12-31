# Run your own feed

A feed is a folder of files that Macs read over HTTPS, or from a shared disk. It offers plugins; whoever adds it can
install them and is told of newer ones. This page makes one, for a studio called Acme with a plugin called Gate, from
nothing to another Mac reading it.

You need a Mac, [these tools built](../README.md#building-it) and `klang-feed` on your path, and the plugin as you would
send it to somebody: a `.zip`, `.dmg` or `.pkg`.

**How it is safe.** Your *approval key* signs what the feed offers, and lies on your Mac alone. The *online key* signs
every day that this is still the latest word; it can take a plugin away and never add one, so it may lie on a server.
The *root key* names the other two and is used about once a year. Whoever holds the web server can change nothing that
a Mac would accept.

## 1 · Make the feed

```sh
mkdir acme-feed && cd acme-feed
klang-feed init --name "Acme" --bins 4
```

In a folder that has a `feed/feed.json` and no keys yet, it makes the keys for what lies there.

It asks for a passphrase for the root and approval keys (at least 12 characters, longer is better: whoever steals the
files can try as often as they like), makes the three keys in `~/.klang-feed/`, and says the feed's
**identity**: a long number that is this feed's name for ever, whatever its address. Copy the keys folder somewhere safe
now: without the root key nobody can ever change the feed's keys. [Keys](keys.md) has the rest, hardware keys too.

`--bins 4` counts bits: it sorts the plugins into 16 signed lists, which is right for up to some hundred plugins. It can't
be changed later. A feed for thousands leaves it out, and gets 256.

## 2 · Describe a plugin

```sh
klang-feed new acme/gate --file ~/Desktop/Gate-1.0.zip --picture ~/Desktop/gate-window.png
```

`acme/gate` is its id, publisher and plugin, and never changes. This opens the file and measures it: its bundles, the
processors and macOS they need, how they are signed. It then **loads each plug-in once**, to ask for the native IDs
projects know it by, so use it for plugins you would run. Pictures are made WebP with `cwebp` (`brew install webp`), or
bring them as `.webp`. A draft that is there already is never written over, unless the feed has all of it.

The draft is in `drafts/acme/gate/`. Open its `manifest.json`: everything that says `TO WRITE` waits for you (its
maker, a line about it, its licence). A licence that isn't an open one is `LicenseRef-` and a name of yours. List that name in
`feed/feed.json`, `"licences": ["LicenseRef-Acme"]`, which says that somebody has read it. `publishedAt` is today's day:
set it to the day the release came out.
[The format](../spec/package/klang-package-1.md#3--fields) has every field.

**Who serves the file?** Your feed does, as here, which takes the right to pass it on: the draft says `"basis": "own"`,
that it is yours. For a plugin whose maker has it in a GitHub release, name the address in place of that (no other address
is taken: what lies there can be told apart from what was approved, and doesn't move), and your feed carries
only its digest:

```sh
klang-feed new acme/gate --file ~/Downloads/gate.zip --url https://github.com/acme/gate/releases/download/v1.0/gate.zip
```

**Say what a person should know first.** Does it send usage or crash reports, look for new versions, need a sound library
that is had elsewhere? Look, and write it into the draft as `looked`, also where you found nothing (`"found": []`):

```json
"looked": [{ "by": "reviewer", "version": "1.0", "found": [
  { "kind": "sends.usage", "tell": "before-installing",
    "what": "Sends usage reports to its maker until you turn that off in its settings.",
    "details": { "when": "by-default", "off": "in-settings" } }
] }]
```

What is told before installing goes among `product.notes` as well, word for word, for programs that don't know `looked`.
[The kinds and their words](../packages/package/src/traits.json) are a list; `check` says what doesn't fit it. A new release
takes the look along with the version you looked at: look again, and change it.

### Its page

A package's page is made from a source of its own, so that you can make it better at any time without touching a package:

```sh
klang-feed page acme/gate
```

The first time, this writes `publishers/acme/gate/page/page.json` from the page the plugin has, with its pictures beside it. Change what you like in it, and say the same again: a draft of the
next package is built, with its words, pictures and sounds. `klang-feed check` tells where a package and its page's source went apart.

**Let people hear it.** An example is a few seconds of music without the plugin and with it, equally loud, that a person switches between; or, for an instrument, a phrase it plays:

```json
"sounds": [
  { "title": "Drums, gated", "listen": "The hiss between the hits is gone.",
    "play": { "sound": "drums.flac", "from": 0, "seconds": 9, "bpm": 96, "credit": "Ann Example (CC0)" },
    "set": ["Threshold=-24 dB"] },
  { "title": "Night drive", "listen": "A slow bass that opens with each bar.",
    "play": { "notes": "night-drive.mid", "credit": "Acme (CC0)" },
    "program": "Warm Bass", "set": ["Cutoff=420 Hz"] }
]
```

- **Music and notes lie beside `page.json`**, or a sound is `{ "url": "https://…", "sha256": "…" }`. Take what anyone may pass on, and say whose it is.
- **Notes are any MIDI file with one tempo.** `klang-feed notes phrase.mid` shows one as text, and `klang-feed notes phrase.txt --to phrase.mid` makes one of it.
- **`program` is a preset the plugin brings**, chosen first. `set` moves its controls, each in the plugin's own words. `klang-feed page acme/gate --controls` says what there is.
- `"plugin"` says which, where a package has several; `"asItIs": true` leaves a change in level that is what the plugin does; `"settings"` says in your words where its controls are.
- **What only its window can set**, such as a curve that is drawn, comes from settings that the plugin saved: `"state": "drawn.vst3.state"` is opened before `set`, and its name says for which format it is.
  `klang-feed page acme/gate --saves drawn.vst3.state` keeps what the plugin saves as it opens, for you to change. As no control says what such a state holds, `"settings"` has to. A sampler that keeps
  only where its samples are gets them with `"files": ["kick.wav"]`: they lie beside `page.json`, and at `/private/tmp/klang-example/kick.wav` while it is recorded, which is the place the state names. One at a time records on a
  Mac with such files. Nobody's own folders may be named in it.

Building **runs the plugin** and plays through it at the pace a DAW does. **A sound is made only where nothing was made of the same before**: the same music or notes, settings, what it opened and the plugin's file. So
better words cost nothing, and after a new release all of them are made anew. With `--no-recording` it runs nothing, and takes the sounds that there are. A loop is best: the tail of a reverb runs from its end into its beginning. How each was made lies beside the package, in
`examples.json`, and the package says exactly where the controls were, so that whoever has the plugin can start from there. A plugin has 4 at most, of 15 seconds and 2 MB a side.

A page may also say what the plugin is `goodFor` (`"Drum rooms that ring too long"`), and what its main `controls` do (`{ "name": "Hold", "does": "Keeps the gate open after a hit." }`). A picture may
have a `caption`. `klang-feed page acme/gate --window new.webp` takes one of a VST3's window as it opens, at twice its size where this Mac can.
Look at it before it takes the old one's place: a Mac without a graphics card draws no 3D.

Up to four videos go into its `links`, the best first:

```json
"videos": [
  { "url": "https://www.youtube.com/watch?v=aaaaaaaaaaa", "title": "Tightening a snare", "by": "Acme", "language": "en", "start": 42 }
]
```

They stay where they are. `title` is in your words, `language` is what is spoken (`null`: nothing), and `start` the second where it comes to the plugin. The daily check asks YouTube whether each is there and may
be shown elsewhere; one that isn't leaves the page by itself.

`"support": ["https://ko-fi.com/acme"]`, in the same `links`, says where the maker asks to be supported: up to four of the addresses that they name themselves.

## 3 · Add it

```sh
klang-feed add drafts/acme/gate --file ~/Desktop/Gate-1.0.zip     # --file only for one your feed serves
klang-feed check
```

It lies in `publishers/acme/gate/1/` now, and its file in `files/`. `check` says whether everything is well made. Remove
the draft when you like.

A `.klang-package` somebody sent you is added the same way: `klang-feed add Gate.klang-package`.

**Something in it is wrong?** Until it is approved, `publishers/acme/gate/1/` is yours to change or delete. Afterwards it
never changes: make the next revision.

## 4 · Approve

```sh
klang-feed approve
```

This says which plugins are new or updated, and what changed in them. It asks the web whether every link, file and licence is
right, opens the downloads, says what you accepted before, and then asks you: `yes`, `no` or `details`. On your yes it
signs, with the approval key.

**Read the details: your signature is what every Mac trusts**, and it covers every value, not only what the short form
names. There every value of a package that was never signed before is shown; `!` marks what changes which code runs, or from
where. `q` brings you back to the question. `--record <file>` keeps all of it, and how it ended. In a script, where nobody
is at a terminal, the details are what it prints.

It refuses while validation has doubts, and says which. Mend it; or accept a warning in `feed/decisions.json`
([below](#what-lies-in-the-folder)); or, where the web can't be asked, `--unchecked`.

In a git repository, an approval is made of what is committed: commit first, and commit the approval after.

An approval lasts six months. Approving again, with nothing changed, renews it.

## 5 · Publish

```sh
klang-feed publish --to ~/Sites/acme-feed
```

`--to` is the folder that is served: a web server's, a synced one, a checkout of a GitHub Pages branch, a shared disk.
Everything in it is meant for everybody. Before anything counts, the feed is read back from there as a Mac would.

**Publish every day.** What Macs install from is never older than eight days, so that nobody can hide from them that a
plugin was taken away. The daily run needs the online key alone, and changes nothing you approved. On a Mac, for
example, with `crontab -e`:

```
PATH=/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin
0 6 * * * cd ~/acme-feed && (~/klang-feed/bin/klang-feed validate --news; ~/klang-feed/bin/klang-feed publish --to ~/Sites/acme-feed) >> ~/acme-feed.log 2>&1
```

`PATH` names the folder that has `node` (`which node` says it), as cron knows none of yours. `validate` first, so that
what broke overnight is paused with it. Look at the log now and then, or run `status` from another machine: a feed that
nobody published for a week can't be installed from.

On a server or in a CI job, the key comes in the variable `KLANG_FEED_ONLINE_KEY` (the text of `online.pem`) from its
secret store. The job needs the feed's folder as it is now (it pulls first), its git history (`fetch-depth: 0` for GitHub's checkout) and
what `validate` wrote. Never let two machines publish at once: two on one disk wait for each other, and two on two
disks don't know of each other.

## 6 · Give it to people

Give them the **address** (`https://plugins.acme.example`) and the **identity** that `init` said, by a way they trust.
A program adding a feed shows the identity, so they can compare. In Klang that is Settings › Feeds: they give the address,
or the folder on your shared drive, compare, and press Add feed. Its plugins are then in the Store under your feed's name.

**For your own people only**, publish to a folder others can't open, or let your web server ask for a token. It gets one as
`Authorization: Bearer <token>` with each request, and should answer 401 without it. A reader sends it to your address alone and follows no
redirect with it, so serve the files there yourself. The token goes in Klang beside the address.

Then look at what they see:

```sh
klang-feed status --at https://plugins.acme.example
```

It reads the published feed as a Mac that never saw it, checks every signature and package, and says what is offered,
paused, waiting for an approval, or about to run out.

**Watch it from another machine.** A feed that nobody publishes any more looks well for a week. With `--within 26`, `status`
ends with 1 as soon as the daily publishing was left out, or an approval in the folder it is run in isn't out, or what was decided there more than
26 hours ago. Run it each hour in a
clone that is brought up to date first, somewhere that doesn't go down with what publishes, and have it tell you when it
fails twice in a row, as publishing takes some minutes.

## Later

**A new release**: `klang-feed new acme/gate --file ~/Desktop/Gate-1.1.zip` makes revision 2, with the words of the last
one. Without `--file` it is the last one again, for its words to be mended. Then add, approve, publish. A revision that was approved is never changed: whatever changes gets a new one.

**Something is wrong with a plugin**:

```sh
klang-feed pause acme/gate 2 --why "It crashes on macOS 15"      # can't be installed now; `resume` undoes it
klang-feed withdraw acme/gate 2 --why "It deletes presets"       # never again, that package or its files
klang-feed publish --to ~/Sites/acme-feed
```

A pause goes by when it began: `resume` ends those that this folder has, and with `--since <time>` one that is only published
yet. No other ends with it. `klang-feed status --at <where it is published>` shows them, each with its time.

Both count at once when you publish, without the approval key. The next approval makes a withdrawal last for ever, and
offers the revision before, unless that is withdrawn too. A withdrawal goes by digest, so it takes every revision that has
the same file. The files stay where they are published, as nobody can be made to forget one: no Mac installs them.

**A withdrawal that was a mistake**: `klang-feed approve --not-withdrawn <digest>`, once for each digest that `approve`
shows beside *withdrawn for ever*. They stand in `feed/decisions.json` too.

**A plugin leaves the feed**: delete `publishers/acme/gate/`, approve and publish. It is offered no more, and what is
installed stays. If it had a `floor`, keep that in `feed/decisions.json`: its revisions go on from there if it returns.

**The feed moves**: publish to the new place, and give people the new address. The identity stays, so Macs that know the
feed go on from what they had. The folder you publish to may be empty: nothing in the old place is needed.

**What is published was damaged**, or somebody wrote into it: `publish` refuses, and says what isn't as this feed signed
it, or lacks. Find out how that came; then `klang-feed publish --to … --repair` puts everything there anew. What was
paused or withdrawn there stays so. Where too little is left to tell, it asks whether this folder says all of it. Another feed's place is
never published over, not with `--repair` either: empty it first, if that is what you want.

**Two copies of the folder** drift apart, so keep one, or keep it in git and pull before you approve. `publish` refuses
from a copy that lacks an approval that is out, as it could bring back what the other one took away; so a job that publishes
daily pulls first. A pause that is out and that the copy knows nothing of goes on, and is told, also one
that the online key said before it was replaced: `klang-feed resume … --since <time>` ends it, if it was a thief's.

**The folder is lost, or only an old copy is left**: `klang-feed recover --from ~/Sites/acme-feed` (or the feed's address)
brings the copy up to what is published: approvals, packages, withdrawals, pauses. It takes the folder as it was right
after `init`, or any later one, so keep at least that one beside your keys. What was decided or added and never published
is gone; so is every `publisher.json`, which no Mac reads. `recover` says what else a person has to look at. Where the git
history is lost too, approve again before you publish.

**Validation** finds what breaks by itself: `klang-feed validate` asks again whether links work and makers' files are
still the ones you approved. A file that is gone, or another one than was approved, is paused at the next publishing by
itself, and offered again once a later run found it right. Everything else it finds is for you. Run it before the daily `publish`.

**What is in the files** takes a Mac. `validate --open` brings and opens them, and holds what the package says (each
bundle, its size, version, oldest macOS, processors, signature) against what is there; nothing of them runs. `approve` does
that by itself for what is new. `validate --try` then loads each plug-in in [the test host](../host/README.md), plays through
it, moves its controls and saves its settings, and holds it against the version people have: another sound, as it comes or with its
controls moved, a control or an ID that is gone, settings that open otherwise. **That runs their code as you**: on a Mac you can throw away, or for makers you
trust, and never on the Mac with your keys. It finds accidents, and nobody who means harm.

**What makers check their own plug-ins with** can be asked beside it: `validate --try --validators <folder>`, with
[`pluginval`](https://github.com/Tracktion/pluginval), Steinberg's `validator` from its
[VST3 SDK](https://github.com/steinbergmedia/vst3sdk) as `vst3-validator`, and
[`clap-validator`](https://github.com/free-audio/clap-validator) in that folder; Apple's `auval` is on every Mac. pluginval
asks at its strictness 5, at several sample rates and block sizes, and opens the window. What one of them says twice is in
the report. What people would lose work by **stops** a package: `works.crashes`, where it took its host down doing what hosts
do, and `works.sounds`, where it put out no numbers. What takes a person to judge **warns**: `works.answers`, where it never came to
an end, `works.window`, where it did so only with its window open, and `works.auval`, as Logic turns away what Apple's own check does. The rest
are notes, `works.formats`, and keep nothing back: every one of these finds something in plug-ins that people work with every day.
So is what no host does: settings made of random bytes, a sample rate such as 1234.57 Hz. A window that is drawn with OpenGL can't be
seen on a Mac without a screen, and that is said. A package has twelve minutes for
all of it; what there was no time for is said not to be known. For macOS to know an Audio Unit it is put into
`~/Library/Audio/Plug-Ins/Components` while it is asked, never over one of yours, so **this is only for a Mac you can throw away**.

What a Mac found stands in its report for as long as the package is the same, and what was held against the version before for
as long as people have that one. A Mac of the other kind, given the same `--reports` folder, adds what it finds. From one
that shares no folder with you, `klang-feed tried <report>…` takes over what was tried there.

**Installing by itself** is a question of its own. `klang-feed fit acme/gate` answers it from the report, once it has looked
into the files itself: every plug-in tried on that kind of Mac over the revision before, and found the same, signed by a team, with
no warning that somebody took as it is. Silence is the same as nothing: a plug-in that made no sound was compared with none. If so it writes `byItself` into `feed/decisions.json`, for the next approval to sign. `approve` refuses one that no
report shows.

**Plugins that the feed serves itself.** One by its licence takes a licence that lets anyone pass it on, and its matching
source beside it, whatever the licence is: a plugin can be built with something that asks for its source. One by its maker's
agreement says where that is kept. `validate` stops any other. Such files are large, so they can lie apart from the rest,
in a GitHub release that takes new files (not one that is immutable). After `approve`,
`GITHUB_TOKEN=… klang-feed upload --files <owner>/<name>@<tag>` puts there what the approval has the feed serve, each by its
digest. `publish` with the same `--files` asks GitHub whether each is there, by its digest; it puts nothing there and takes
nothing away, so a job that publishes needs no right to that repository. A new approval waits until all of them are there. One
that is out already is renewed whatever became of them, and what is missing is said: no such file keeps a pause from people. Macs
read them below `https://github.com/<owner>/<name>/releases/download/<tag>/`; `status` and `recover` take the same `--files`.

**Pages to browse.** `klang-feed pages` writes a page for each plugin and a list of them all, in `publishers/`, from the
manifests. They are for whoever looks at the folder, on GitHub say; no Mac reads them.

**Others send you packages.** With `"open": true` in `feed/feed.json`, `check` and `approve` ask more: each publisher has
a `publishers/<publisher>/publisher.json` that says who that is; a maker's package names that maker, and is signed by the
maker's own teams; every plugin has its page (`add` writes it, and `approve` the list), a picture, a category and a link
to its licence; its pictures take 2 MB at most and its sounds 4 MB, and hold nothing but
the picture or the sound; how each example was made lies beside it; one revision at a time waits for an
approval; a file that the feed serves is named in `hosted.json` by the address publishing takes it from (`from`), as no
proposal carries it; and nothing lies among the packages that is no part of one. `reserved` in `feed.json` lists names
that no publisher may have, or come close to, and `accounts` who keeps the feed, by their names on GitHub.

**An approval comes after the merge.** It names the commit it was made from, and a branch that is squashed becomes another one. So
merge what is to be approved, a new root too, pull, and approve then, as a proposal of its own. `approve` refuses what `origin`'s own
line hasn't yet, and `gate` an approval that couldn't be published.

**Whether a proposal may be merged**: `klang-feed gate --base main --head <commit> --author <name> --author-id <number>` holds one against the
feed as it is without it. Who may change what, what was approved, what the feed says of itself: all of that is read from
`--base`, and the proposal out of git as data. A publisher's folder is changed by its own accounts, a curator's by anyone;
one proposal is for one plugin; what was approved never changes, and nothing that was signed goes; everything but the packages
and the documents is changed by those who keep the feed. It always answers, also where it can't make sense of what was sent.
`--report` keeps what was found in full; `--to` keeps the verdict, and `klang-feed comment` writes one comment out
of one or several. [klang-plugins](https://github.com/klang-dpw/plugins/tree/main/.github) has the workflows for GitHub.

**New releases**: `klang-feed newer` says which plugins have one. `klang-feed newer acme/gate --to found.json` brings and measures
it, and loads it, as `new` does. `klang-feed take found.json acme/gate` makes the next revision of it. They are apart so that what
loads a stranger's plug-in never needs a right to write, and says nothing of another: `take` believes nothing but what a release
may change, from where the last one came.

A publisher says:

```json
{ "format": "klang-publisher/1", "name": "Acme", "curates": false, "website": "https://acme.example",
  "accounts": [{ "name": "acme-dev", "id": 1234 }], "teams": ["ABCDE12345"], "domain": null, "contact": "https://acme.example/security" }
```

`accounts` are the GitHub accounts that may change its folder, by the number that `https://api.github.com/users/acme-dev`
shows, as a name that is given up is anybody's. `formerly`, which may be left out, is what the publisher was called before. `curates` is for a publisher that has other people's
plugins, and so no team of its own. `domain` is one it showed to be its own, and when; `contact` is where a security
problem is told.

**The commit an approval came from.** Kept in a public git repository, with its address given to `init` as
`--repository`, an approval names the commit it was made from, and anybody can make it again and compare every digest.

**Once a year** the root is made again, before it ends (`status` says when): `klang-feed root next`, then `publish`.

## What lies in the folder

| | |
| --- | --- |
| `feed/feed.json` | What the feed is: its bins, repository, the `licences` you have read, and whether others send packages (`open`). The commands add its `identity`, and which approval is its last (`approved`): a folder that lacks either is damaged, and says so. `list` is the digest of `publishers/README.md` as it was made |
| `feed/decisions.json` | What you decided: paused, withdrawn, floors, warnings accepted. The commands write it; you may too |
| `feed/root/`, `feed/approvals/` | Everything that was ever signed. Keep it all: an approval is made on the one before |
| `publishers/<publisher>/<plugin>/<revision>/` | A package: `manifest.json`, `media/`, and `hosted.json` for files the feed serves |
| `files/` | Those files, by digest. They may be large; a feed's repository can leave them out and keep them elsewhere |
| `drafts/`, `reports/` | Yours alone, and in `.gitignore`: unfinished drafts, and what validation remembers |

To accept a warning as it is, until a day, add to `accepted` in `feed/decisions.json`:

```json
{ "id": "acme/gate", "check": "link.gone", "about": "https://acme.example/manual",
  "why": "The site moves this week", "by": "Kim", "until": "2027-02-01" }
```

`about` may be left out, for all of that check. It counts at once, for `approve` too.

## In a script

Every command ends with 0 when all is well, 1 when something is wrong, and 2 when something couldn't be asked (the web
didn't answer, say). `approve`, `root next` and `root sign` ask before they sign, and `--yes` answers beforehand;
`init --no-passphrase` makes keys without one. Neither is for a feed that others trust.
