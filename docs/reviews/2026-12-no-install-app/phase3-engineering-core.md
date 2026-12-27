# Phase 3 core review — lockCore (3c13557) and the `locked` state (37e7a29)

By the engineering-reviewer agent; written down by the manager session (the
agent doesn't write repository files). Repros were scratch tests outside the
repo.

**Verdict: fix first (small).** The crypto is sound; nothing found loses or
leaks data as merged. M1 and M2 must be fixed before item 3, because item 3's
migration could turn M2 into a plaintext overwrite of locked data.

## Checks out

- PBKDF2-SHA256 at 600k, fresh 16-byte salt per wrap, iterations read from the
  envelope within bounds; changing a slot's count gives `wrongSecret` (no
  downgrade without the key).
- AES-KW-wrapped 256-bit AES-GCM data key; fresh 96-bit IV per save from
  `getRandomValues`; no `Math.random` in the lock path.
- AAD = sorted-key JSON of every field but `ciphertext`: added field or changed
  `generation` → `damaged`; swapped slots → `wrongSecret`.
- Recovery code: 15 random bytes → 24 Crockford characters (120 bits, unbiased);
  normalisation as specified. Phrases NFC, ≥ 8 code points.
- No key material in logs, the snapshot, the BroadcastChannel or localStorage;
  `exportKey` never called.
- Wrong phrase stays `locked`: no writes, no first run, no sample data.
- A pre-lock build (fe67321) sees `version: 1000` as `newer` → read-only.
- Newer `envVersion` → `newer` before asking for a secret; malformed → read-only.
- `lockNow` flushes first and refuses with `unsaved`; re-lock with a new key in
  another tab is caught by the key id; lock turned off elsewhere is followed.

## Major

**M1. Data that is no longer locked is reported as "damaged", even for a wrong
phrase** (`persist.ts:302-304`, `store.ts` `unlock`). Another tab turns the lock
off or clears storage; this tab's wrong phrase gives `damaged` and goes
read-only. Same root cause when another tab writes between `backend.unlock` and
`loadSnapshot` (`store.ts:762-776`). Fix: a non-envelope or null record returns
`changed`; `store.unlock` reloads and returns the real state.

**M2. Only the generation number stops a plaintext save landing on a locked
record** (`persist.ts:339-343`). If anything seals at the same generation (the
test helper does, `browser-lock.test.ts:62`), a stale tab's next save replaces
the locked record with plaintext. Fix: both backends refuse a record whose
`generation` isn't greater than the stored one; helper uses `generation+1`;
test "an envelope at the same generation is never overwritten by a plaintext
save".

## Minor

1. The data key is extractable (`lockCore.ts:388`, `:410`): use a
   non-extractable key for sealing; unwrap a temporary extractable copy only to
   re-wrap. Do it in item 3 with `changePhrase(current secret, new phrase)`.
2. Both slots are in the AAD, so damage to either makes the data unopenable
   with both secrets. Keep the binding; item 5's keep-aside and item 6 should
   keep the last good envelope. A phrase change must re-seal the payload.
3. Tagged JSON: an own `__proto__` key is dropped, array holes become `null`,
   `-0` becomes `0`. Build objects with `defineProperty`; add tests.
4. A non-plain value in the store would make every locked save fail; add a test
   sealing a fully generated demo store.
5. A change in an unlocked tab is lost silently when another tab re-locks with a
   new key (`holdNothingLocked` clears the notice, `store.ts:725`): keep
   `lostChange` for the lock screen.
6. `lockNow({force:true})` drops an unsaved change: auto-lock must not force;
   better, seal the pending change while the key is held and retry the save.
7. DAMAGED_MESSAGE says "Your phrase is right" after the recovery code was used:
   word it for either secret.
8. Iteration ceiling 50M ≈ 80 s on a phone if tampered: cap near 10M;
   `setIterationsForTests` should refuse < 600k outside tests; base64 adds 33%.

## What items 3–7 need

- Item 3: `turnOn(key)`, `rekey(key)`, `turnOff()` on the backend, writing with
  `generation+1`, then reading back and decrypting.
- Item 4: clear the React Query cache on lock and on any 423.
- Item 5: `clear()` doesn't reset `lockOn`/`key`; `startEmpty` throws while
  locked; "start over" needs `forget()`; keep-aside needs a second record key.
- Item 6: `seal`/`unlock` work on any payload.

## Numbers (Node; phones 5–15× slower)

`createLock` 83 ms; unlock 245 ms. 10,000 transactions (3.11 MB JSON): tagged
encode 37 ms, `seal` 130 ms, `openWithKey` 75 ms, 4.15 MB stored. Within the
spec's ≤ 2 s unlock.

## Follow-up (3e81d7f, 9cfc90c)

Fixed in 3e81d7f: M1 (`changed` instead of `damaged` when the record is no
longer locked), M2 (both backends refuse a record whose generation isn't above
the stored one), minors 3–8. Minor 1 (non-extractable data key) in 9cfc90c with
item 3. Still for item 5: `clear()` doesn't reset `lockOn`/the key; `startEmpty`
throws while locked. Open: if both the write and the restore write fail during
a turn-on/phrase change, the page relies on its next sync.
