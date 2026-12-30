# How it is built

## Who owns what

Each thing has one owner, and everything else asks it. Edges go one way:

```
cli/klang-verify ─┐
cli/klang-feed ───┼─→ packages/verify ─→ packages/feed ─→ packages/package
                  └──────────────────────────↑
```

| Owner | What it alone knows |
| --- | --- |
| `package/manifest`, `package/file` | What a package may say, and how it lies in its ZIP |
| `package/media`, `/flac`, `/webp`, `/midi` | Which pictures, sounds and notes a package may have, and what a file's own head says it is |
| `package/links` | Which pages a package sends people to |
| `package/placing` | What a way places on one Mac, and where |
| `package/traits` | Which kinds of trait there are, in `traits.json`: how each is worded, and how early it is told at the least |
| `package/answers` | Whether a plugin may go on a Mac, and what the person must know first. Nobody else has such a rule |
| `feed/tuf` | TUF. The only file that knows `tuf-js` and its models |
| `feed/feed` | What a feed offers and allows: every rule of klang-feed/1 §5, once |
| `feed/write/approval`, `/online`, `/root` | What each role's signed body says. They compose; they hold no key and read no clock |
| `feed/write/follow` | What an approval may never take back of those before it |
| `feed/write/published` | What is out now, as far as this feed's own keys signed it, and whether by the newest |
| `feed/write/publish` | In which order a feed goes out, and that it is read back first |
| `verify/open`, `/contents` | How a stranger's archive is opened, and what is taken out of it |
| `verify/signing`, `/measure`, `/program` | What a bundle is, by Apple's word and its own bytes |
| `klang-feed/folder` | Where everything in a feed's folder lies, and that its roots and approvals are signed |
| `klang-feed/changes`, `/facts` | What a person sees before they sign |
| `klang-feed/open` | What a feed asks of packages that others send: who they are from, their pages, no strays |
| `klang-feed/names` | Which names could pass for one another |
| `klang-feed/pauses` | Which published pauses a folder doesn't know of: `publish` goes on with them, `recover` writes them down |
| `klang-feed/pages` | What people read of a plugin where the folder is browsed |
| `klang-feed/recover` | How an old copy of the folder is brought up to what is published |
| `klang-feed/doubt` | What keeps something from being approved |
| `klang-feed/fit` | Whether a release may install by itself, from its report alone |
| `klang-feed/proposal` | Who may change what in an open feed, by the paths alone |
| `klang-feed/gate`, `/review`, `/verdict` | One proposal held against the feed without it; how closely a person has to look; what is said of it |
| `klang-feed/bot` | New releases: found by what may write nothing, taken by what believes little of that |
| `klang-feed/bring` | Where a plugin's file comes from: the folder, or its address |
| `klang-feed/page` | What a plugin's page is made from, and which of its sounds have to be made anew |
| `klang-feed/examples` | How a sound example is made: music or notes through the plugin, both sides equally loud |
| `klang-feed/examples/midi` | Notes: from any MIDI file, as the feed has them, and as text |
| `klang-feed/new` | A plugin's draft: begun, taken along to a new release, added to and kept |
| `klang-feed/host` | The test host: what it is asked, and how it can fail |
| `klang-feed/approve` | What an approval is made of, and making one again |
| `klang-feed/validate/opened`, `/contents`, `/works` | Makers' files opened for as long as they are looked at; what is in them; whether they work, and as before |
| `klang-feed/validators`, `/validate/formats` | The validators that makers use, run with an end to each; and what of their words is told |
| `klang-feed/validate/macs` | What of all that Macs found still counts, and how two kinds of Mac make one report |
| `klang-feed/words` | Cuts what others wrote to what fits |
| `klang-feed/work` | Folders to work in, gone afterwards |
| `klang-feed/validate/report` | What a finding means: news, a pause, a reason to refuse |

## The contracts

`FeedSource`, `FeedStore`, `TrustStore`, `Signer` and `Check` are interfaces, in
[`spec/interfaces/interfaces.ts`](../spec/interfaces/interfaces.ts), and a test holds `packages/feed` to that file. A new
place to read from, publish to, or keep a key is a new implementation, and changes nothing else. A source and a store are
never trusted: what they give is checked by signature and digest.

## Rules

- **The specification comes first.** What a reader does is written in `spec/`, tried by a vector in `conformance/`, and
  then code. A rule in the code alone is a bug.
- **Two readers.** `conformance/readers/reference/` shares no code with `packages/`. A change to what is accepted
  changes both.
- **Nothing downloaded is run**, but by `klang-feed new`, `newer`, `page`, `validate --try` and `gate --try`, in the test host, and with `--validators` by the makers' own validators. They say so.
- **What ran beside a stranger's code is that code's word**: it can speak against a plugin, and never for it.
- **Fail closed.** What can't be checked is refused, and says why with one of the kinds the specification lists.
- **The same input gives the same bytes**: packages, approvals and vectors can be made again by anyone.
- Dependencies: `tuf-js`, `@tufjs/models` and `zod`, pinned. Another one needs a reason.
- Tests run on the source (`node --conditions=source --test`), with real archives, real signatures and temporary
  folders. They reach nothing outside the Mac.
