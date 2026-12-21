# Keys

A feed has three kinds of key ([klang-feed/1 §1](../spec/feed/klang-feed-1.md)). Each can do one thing, so losing one
is never losing all.

| Key | Signs | Used | Whoever steals it can | Kept |
| --- | --- | --- | --- | --- |
| **root** | Which keys count | Once a year, and when a key changes | Replace every key | Off the Mac: a hardware key, or a disk in a safe |
| **approval** | What the feed offers | At every approval | Offer anything, until you replace it | A hardware key, or a file with a passphrase |
| **online** | The day's word: still the latest, and what is taken away | Every day, by a machine | Take plugins away, and show a new Mac an older approval that hasn't ended ([below](#the-online-key-was-stolen)); never add or change one | The machine's secret store |

`klang-feed init` makes all three as files in `~/.klang-feed/<identity>/`, readable by you alone, the first two under
one passphrase. That is enough for a studio. `KLANG_FEED_KEYS` names another folder, and `--key <file>` another file for
one command. A key file that others on the Mac can read is refused.

**The passphrase is what protects a stolen file.** It is stretched only a little (PBKDF2, 2048 rounds, what every tool
that reads such a file takes), so make it long: five random words, not one clever one.

## A key on hardware

A feed takes any key that signs with ECDSA on P-256 over SHA-256, as a YubiKey's PIV slot does. In place of a `.pem`
file, `--key` (or `approval.pem` itself) may be a small JSON file that names the public key and a program:

```json
{ "public": "-----BEGIN PUBLIC KEY-----\n…\n-----END PUBLIC KEY-----\n",
  "sign": ["/usr/local/bin/my-signer", "--slot", "9c"] }
```

The program gets the bytes to sign on its standard input, and writes the signature (DER) to its standard output.

**The first approval makes one signature for each bin** and two more: 18 with `--bins 4`, 258 without. A key that
wants a touch for every one is no use there. Choose a touch policy that remembers for some seconds (`cached` on a
YubiKey) when the key is made: it can't be changed after. Later approvals sign only what changed.

## A key is lost, stolen or replaced

```sh
klang-feed root next --new approval      # or --new online: makes the key, and a root that names it. Takes the root key
klang-feed approve                       # signs everything again with the new key
klang-feed publish --to …
```

It shows what the new root says and asks before it signs. The new key lies where the old one did, and the old one beside
it under another name. A machine that publishes needs a new online key too, in its secret store.

Macs follow by themselves: the new root is signed by the old one. What the old approval key signed stops counting with
that publishing. So whoever holds the new one is shown everything in the feed at their first approval, and not only what
changed: what the old key said yes to may have been a thief's.

A key you made elsewhere, on hardware say, is named by its public half: `root next --approval <public key>` or `--online
<public key>`. Put the key, or the JSON file above, at `~/.klang-feed/<identity>/approval.pem` yourself.

### The online key was stolen

It can't sign an approval, so it can offer nothing you never approved. But until a Mac hears of the new root, a thief who
also holds the web server can go on publishing without your last withdrawals: a Mac that heard of them remembers them,
and a new one doesn't, for as long as the approval of that time lasts (six months at most). So replace the key at once;
and approve, which makes every withdrawal so far part of the approval itself. A thief may also have signed versions so high
that nothing can follow them, and `publish` says so: the new key ends that too. If they write into the published place
again with the old key, `publish --repair` passes over it.

**A lost root key can't be replaced.** The feed goes on until its root ends, a year at most, and then everybody has to
add a new feed. Keep a second copy, or have several people hold one each.

## Several people

A root may take, say, two of three people. Its holders sign one after another:

```sh
klang-feed root next --key kim.pem      # begins it: feed/root/next.json
klang-feed root sign --key sam.pem      # the next one signs; with enough, it counts
```

To have several from the start, or change how many it takes, the root's keys and threshold are given to the library
(`composeRoot` of `@klang-feed/feed/write`): the command makes roots of one key.
