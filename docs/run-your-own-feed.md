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

It asks for a passphrase (for the root and approval keys), makes the three keys in `~/.klang-feed/`, and says the feed's
**identity**: a long number that is this feed's name for ever, whatever its address. Copy the keys folder somewhere safe
now: without the root key nobody can ever change the feed's keys. [Keys](keys.md) has the rest, hardware keys too.

`--bins 4` is right for up to some hundred plugins, and can't be changed later; a feed for thousands leaves it out.

## 2 · Describe a plugin

```sh
klang-feed new acme/gate --file ~/Desktop/Gate-1.0.zip --picture ~/Desktop/gate-window.png
```

`acme/gate` is its id, publisher and plugin, and never changes. This opens the file and measures it: its bundles, the
processors and macOS they need, how they are signed. It then **loads each plug-in once**, to ask for the native IDs
projects know it by, so use it for plugins you would run. Pictures are made WebP with `cwebp` (`brew install webp`), or
bring them as `.webp`.

The draft is in `drafts/acme/gate/`. Open its `manifest.json`: everything that says `TO WRITE` waits for you (its
maker, a line about it, its licence). A licence that isn't an open one is `LicenseRef-` and a name of yours; list it
under `licences` in `feed/feed.json`, which says that somebody has read it.
[The format](../spec/package/klang-package-1.md#3--fields) has every field.

**Who serves the file?** Your feed does, as here, which takes the right to pass it on: the draft says `"basis": "own"`,
that it is yours. For a plugin whose maker has it on GitHub, name the address in place of that, and your feed carries
only its digest:

```sh
klang-feed new acme/gate --file ~/Downloads/gate.zip --url https://github.com/acme/gate/releases/download/v1.0/gate.zip
```

## 3 · Add it

```sh
klang-feed add drafts/acme/gate --file ~/Desktop/Gate-1.0.zip     # --file only for one your feed serves
klang-feed check
```

It lies in `publishers/acme/gate/1/` now, and its file in `files/`. `check` says whether everything is well made. Remove
the draft when you like.

A `.klang-package` somebody sent you is added the same way: `klang-feed add Gate.klang-package`.

## 4 · Approve

```sh
klang-feed approve
```

This shows what is new or changed, line by line, asks the web whether every link, file and licence is right, and then
asks you. **Read it: your signature is what every Mac trusts.** On your yes it signs, with the approval key.

It refuses while validation has doubts, and says which. Mend it; or accept a warning in `feed/decisions.json`
([below](#what-lies-in-the-folder)); or, where the web can't be asked, `--unchecked`.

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
0 6 * * * /usr/local/bin/klang-feed publish --feed ~/acme-feed --to ~/Sites/acme-feed
```

On a server or in a CI job, the key comes in the variable `KLANG_FEED_ONLINE_KEY` (the text of `online.pem`) from its
secret store. Never let two runs publish at once.

## 6 · Give it to people

Give them the **address** (`https://plugins.acme.example`) and the **identity** that `init` said, by a way they trust.
A program adding a feed shows the identity, so they can compare. Then look at what they see:

```sh
klang-feed status --at https://plugins.acme.example
```

It reads the published feed as a Mac that never saw it, checks every signature and package, and says what is offered,
paused, waiting for an approval, or about to run out.

## Later

**A new release**: `klang-feed new acme/gate --file ~/Desktop/Gate-1.1.zip` makes revision 2, with the words of the last
one. Then add, approve, publish. A revision that was approved is never changed: whatever changes gets a new one.

**Something is wrong with a plugin**:

```sh
klang-feed pause acme/gate 2 --why "It crashes on macOS 15"      # can't be installed now; `resume` undoes it
klang-feed withdraw acme/gate 2 --why "It deletes presets"       # never again, that package or its files
klang-feed publish --to ~/Sites/acme-feed
```

Both count at once when you publish, without the approval key. The next approval makes a withdrawal last for ever, and
offers the revision before, unless that is withdrawn too.

**Validation** finds what breaks by itself: `klang-feed validate` asks again whether links work and makers' files are
still the ones you approved. What it finds of a file pauses it at the next publishing. Run it before the daily `publish`.

**The commit an approval came from.** Kept in a public git repository, with its address given to `init` as
`--repository`, an approval names the commit it was made from, and anybody can make it again and compare every digest.
Commit before you approve, and commit the approval after.

**Once a year** the root is made again, before it ends (`status` says when): `klang-feed root next`, then `publish`.

## What lies in the folder

| | |
| --- | --- |
| `feed/feed.json` | What the feed is: its bins, repository, and the `licences` you have read |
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

`about` may be left out, for all of that check.
