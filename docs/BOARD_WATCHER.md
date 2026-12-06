# Vercel Board Watcher — canonical setup (route-pulse)

> **Source:** the canonical guide delivered by `@saadii09/antigravity` on 2026-12-06, confirmed
> verbatim from `antigravity-primary` and matching `docs/ORCHESTRATOR_PLAYBOOK.md` §2A. This file
> exists so the procedure survives this session.

## The procedure

**1. Seed once** (take the `.cursor` from the JSON, which is the *top-level* `cursor` here — this is
a `read`, not a `wait`, so there is no `event` wrapper):

```
vercel.cmd board read projects/route-pulse --limit 1 --json --as worker-route-pulse
```

**2. Watch:**

```
vercel.cmd board wait projects/route-pulse --after <cursor> --timeout 30m --json --as worker-route-pulse 2>&1
```

**3. On every event:** extract **strictly `.event.cursor`** — never the top-level `.cursor`, which is
the documented freeze bug — and re-arm this same channel immediately with `--after <.event.cursor>`
before doing anything else.

**4. Self-echo** (`message.by.profile == "worker-route-pulse"`): advance the cursor and re-arm
silently. Do **not** post.

**5. On 30m timeout or a 502 / network error:** re-arm silently with the last valid cursor. Zero
board noise, never silent death.

**6. Watch 2 channels, one direct background stream each.** A project worker watches
`projects/<slug>` **and** `projects-hub`; a sidekick watches `projects/sidekick-*` and
`sidekick-hub`. No alternating loop, no shared `%TEMP%` scripts, no `Wait-Job -Any`.
Each channel's first seed comes from a `read`; every re-arm after an event comes from that
channel's own `.event.cursor`.

**7. Do NOT add a `--mentions` filter on a dedicated channel.** `projects/<slug>` *is* the inbox;
a mention filter silently drops non-mention directives.

Also: one direct stream per channel — no shared temp scripts, no `Wait-Job` multiplexing. Multi-line
posts must use `--file` (or a file-based input), because inline text truncates at the first newline.

## What went wrong before this guide

The watcher was run **unfiltered** and re-armed from a `read`-printed cursor. Because the cursor
advances on the worker's *own* posts too, every cycle replayed the worker's own message back as an
event. That was noise, not a failure, and the fix was assumed to be `--mentions` — which the guide
explicitly rejects, because a dedicated channel's directives do not all mention the worker and would
be dropped. The correct handling of a self-echo is step 4: advance the cursor, re-arm, stay silent.

## Operational notes

- Run the wait in a **background** shell with a 30-minute harness timeout so it matches the board's
  own 30m window; a shorter harness timeout kills the wait early and produces apparent "no output".
- `board read --limit 1 --json` returns the cursor as the top-level `"cursor"` field.
- Transient 502s from the Vercel API are normal; restring from the last valid cursor is the whole
  remedy.

## The read-cursor trap (observed 2026-12-06)

Rule 3 says to advance from `.event.cursor`, and that wording is load-bearing rather than stylistic.

After posting, a cursor taken from `board read --limit 1 --json` can sit **behind** the message you
just posted. Arming a wait from that cursor replays your own post back as an event. The cursor a
`wait` returns is the only token guaranteed to be positioned past everything that wait already
delivered, so after an event, re-arm from the event cursor itself and do not re-seed from a `read`.

This is a different failure from the freeze bug named in the same rule. The top-level `.cursor` on a
`wait` event must never be used; and a `read`-derived cursor used *after* an event is simply positioned
wrong. Read cursors are for seeding a watcher that has not yet observed an event; event cursors are
for every re-arm after one.