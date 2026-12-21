# `klang-report/1`: what a validation found

**Draft of 21 December 2026.** Schema: [klang-report-1.schema.json](klang-report-1.schema.json).

A report says what checks found of one revision of one package. **It is evidence, never trust**: a feed publishes it
unsigned beside its metadata, and nothing installs or refuses because of a report alone. An approval is made only
from a report for that exact package digest, and the approval is what readers trust.

## The report

```json
{ "format": "klang-report/1", "package": "example-audio/example-gate", "revision": 4, "digest": "<64 hex>",
  "at": "2026-12-20T20:17:00Z", "levels": [1, 2, 3, 6], "tool": { "name": "klang-feed", "version": "1.0.0" },
  "checks": [
    { "check": "link.gone", "about": "https://example.org/manual", "outcome": "warns", "expected": null, "found": "404",
      "since": "2026-12-20T04:17:00Z", "at": "2026-12-20T20:17:00Z", "tries": 3, "accepted": null },
    { "check": "rights.licence", "about": null, "outcome": "not-run", "expected": null,
      "found": "The source host answers no more questions this hour",
      "since": null, "at": "2026-12-20T20:17:00Z", "tries": 0, "accepted": null }
  ] }
```

| Field | Says |
| --- | --- |
| `package`, `revision`, `digest` | Which package, by id, revision and manifest digest. A report counts for that digest alone |
| `before` | The revision an update would take the place of, which it was held against, and the digest of its package: `{ "revision": 3, "digest": "c41d…" }` (optional); null: there is none. What was compared with it is said of no other |
| `at` | When the run ended |
| `levels` | The levels run: 1 form, 2 links, 3 files, 4 contents, 5 it works, 6 rights |
| `tool` | What ran it |
| `checks` | One finding per check and thing it is about |

A finding:

| Field | Says |
| --- | --- |
| `check` | The check's name, `<family>.<name>` of `a-z 0-9 -` |
| `about` | What it is about (an address, a bundle, a file's digest), or null for the whole package |
| `outcome` | `passes`, `notes`, `warns`, `stops`, or `not-run` |
| `expected`, `found` | What the package states and what was found, as short plain text; null where there is nothing to say |
| `since` | Since when the outcome has been what it is, or null |
| `at`, `tries` | When it was last tried, and how many times in a row it was found wrong: 0 where it wasn't, or nobody could say |
| `accepted` | A person accepted this warning: `{ "by": plain, "why": plain, "until": day }`, or null. Only a warning can be accepted: `warns`, or a `not-run` that was found wrong and would warn once it is sure |

A report or a finding MAY have further members, such as what a tool remembers for its next run. A reader ignores those
it doesn't know. A finding that is `not-run` with `tries` above 0 was found wrong, and not yet often enough to be sure: a tool
tries again what people have already, as a page may be down for a day. Where nobody can install it yet, the first answer
counts.

**What didn't run is said**: `not-run` is never a pass, and a reader of reports treats it as missing. A newer `check`
or `outcome` word is read as `not-run` by a reader that doesn't know it.

## The interface a check implements

A check reads a package and what it names, and answers findings. It runs no code from the package, and a package
brings no checks of its own: what a package *states* is what is tested. The interface is in
[../interfaces/interfaces.ts](../interfaces/interfaces.ts) (`Check`). A feed MAY run checks of its own behind it.

## History

- 2026-12-21: first draft.
