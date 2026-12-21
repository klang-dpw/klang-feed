# Keys

A feed has three kinds of key ([klang-feed/1 §1](../spec/feed/klang-feed-1.md)). Each can do one thing, so losing one
is never losing all.

| Key | Signs | Used | Whoever steals it can | Kept |
| --- | --- | --- | --- | --- |
| **root** | Which keys count | Once a year, and when a key changes | Replace every key | Off the Mac: a hardware key, or a disk in a safe |
| **approval** | What the feed offers | At every approval | Offer anything, until you replace it | A hardware key, or a file with a passphrase |
| **online** | The day's word: still the latest, and what is taken away | Every day, by a machine | Take plugins away; never add or change one | The machine's secret store |

`klang-feed init` makes all three as files in `~/.klang-feed/<identity>/`, readable by you alone, the first two under
one passphrase. That is enough for a studio. `KLANG_FEED_KEYS` names another folder, and `--key <file>` another file for
one command.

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
klang-feed root next --approval new-approval.pub.pem     # or --online; takes the root key
klang-feed approve                                       # signs everything again with the new key
klang-feed publish --to …
```

Macs follow by themselves: the new root is signed by the old one. What the old approval key signed stops counting with
that publishing.

The new key can be made by `openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256` (root and approval) or
`openssl genpkey -algorithm ed25519` (online); `openssl pkey -in key.pem -pubout` gives its public half.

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
