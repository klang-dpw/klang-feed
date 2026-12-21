# Check a Mac

An installer that follows [klang-receipt/4](../spec/receipt/klang-receipt-4.md) writes down everything it places: a
receipt per plugin. `klang-verify` checks those against the world, without trusting the installer:

It comes with [klang-feed's releases](../README.md), and needs Node 24. In the folder you unpacked:

```sh
bin/klang-verify --receipts <the folder of receipts> --feed https://plugins.acme.example
```

The folder is where the installer keeps its receipts, each a `.json` file directly in it. `--library <folder>` looks in
another `Library` than your own, the folder that has `Audio/Plug-Ins` in it. `--feed` may be a folder too, such as a copy of a feed.

For each plugin it

1. makes the digest of everything on the disk again, and says what was changed or is gone;
2. reads the feed itself, with its signatures, and says whether the package is one it offers, and wasn't withdrawn or paused, and
   why it was;
3. fetches the maker's own files, opens them, and says whether what is on the disk is in them, and which files aren't.

The third step finds an installer that lies, and downloads every plugin once; `--quick` leaves it out. A plugin built on
your Mac from its source gives code nobody else can make, so it is held against its receipt alone, and that is said.

`✓` everything was checked and is right. `!` that too, but its feed has paused it, and says why. `–` something couldn't be checked,
and why. `✗` something is wrong. It ends with 1 when anything is wrong, else with 2 when something is paused or couldn't be
checked, else with 0. It changes nothing.

Plug-ins in your folders that no receipt names are listed: most Macs have some, which their makers' installers placed or
you did, and nothing here speaks for them. What a receipt says of how a plug-in is *signed*, and which native IDs it has,
isn't compared: that the files are the maker's own is the stronger answer. Give `--feed` once for each feed your plugins came from; a receipt names its feed by its identity, so
a wrong address can't pass for the right one.

## Is it the right feed?

`klang-verify` begins with the identity of each feed you named, 64 letters and digits. It proves that all of that feed is by the
same holders, and not whose it is. So compare it, once, with where its owner says it somewhere else than at that address: their
website, their repository, their program. Another identity is another feed, however alike it looks.

## What it can't tell you

- **Whether a plugin is harmless.** It says that yours is the maker's own, and what the feed's reviewers know of it.
- **What no receipt names.** An installer that writes no receipt for something hides it from the first three steps. If it is a
  plug-in in one of *your* plug-in folders, or in a folder in them, it is in the list at the end. The Mac's own, in
  `/Library/Audio/Plug-Ins`, where makers' installers put theirs, are not looked at, and nothing else on the Mac is.
- **Whether `klang-verify` itself was tampered with.** Get it from its own releases and not from the program you are checking,
  or [make it yourself](how-it-is-built.md) from the source.

## Something is wrong. What now?

Don't open it in your music program. Keep it, move it out of the plug-ins folder, and tell the feed's owner what `klang-verify` said.
A plugin that updated itself, or that you installed again from its maker, differs too, and that is no harm: which of the two it is
you know best.
