# Product spec: Ikid with no install (browser version as the real app)

Reviewed: branch `browser-app` at b5f7bf9 ( it contains the browser-app work: `client/src/demo/{persist,imports,backup}.ts`, `DemoBanner.tsx`).

## 1. Personas & jobs

- **Maya, 34, phone-first, non-technical.** Uses an iPhone and has never opened a terminal. *Jobs:* "Show me where my money went this month." "Can I afford X?" "Don't make me give my bank password to an app."
- **Dev & Sam, a household on a shared laptop and two phones.** *Jobs:* one budget they both see, statements from two banks, and nobody else in the house reading it on the shared laptop.
- **Priya, privacy-minded and semi-technical.** Already tried the demo. *Jobs:* "Prove nothing leaves my device." "Let me take my data with me, to the installed app or a new computer."

Maya is the design target. If Maya can do it, the others can.

## 2. Journeys: what exists, what's missing, where it hurts

| # | Step | Exists today | Missing / friction |
|---|---|---|---|
| 1 | **First visit** | Demo at `/demo/` with the "None of these numbers are real" banner (`DemoBanner.tsx:110`) | Nobody has said "this *is* the app". The landing page needs two equal doors: **Try with sample data** and **Use Ikid with my own money**. |
| 2 | **Demo → my data** | "Start with my own data →" wipes the sample data to an empty store (`DemoBanner.tsx:73`, `/api/demo/start-own`). There is a `confirm()` dialog. | A browser `confirm()` is the only onboarding. After it you land on an **empty dashboard with no next step**. You need a 3-step welcome: name/currency → "Add your first statement" → "Keep it safe". |
| 3 | **Set up a lock** | Nothing. `LoginScreen.tsx` is the server's login and is not used in the browser build. | Covered in §3. Don't ask for this at minute one. |
| 4 | **Install** | Manifest + service worker exist (`client/public/manifest.webmanifest`, `sw.js`, `lib/installable.ts`). The demo build strips the manifest on purpose (`vite.config.ts:42-59`), so **the own-data mode can't be installed right now**, because it runs at `/demo/`. | No install prompt UI and no per-platform instructions. **iOS trap:** a Home Screen web app gets *separate storage* from Safari. Data typed in a Safari tab does **not** show up in the installed icon. On iPhone, install has to happen **before** data entry. Otherwise the user moves it with a backup. |
| 5 | **First statement import** | CSV/PDF parsed in the tab, nothing uploaded (`imports.ts`). The duplicate flagging is the server's code. | A PDF can take ~18 s (DEMO.md), so it needs a progress state. Users don't know how to *get* a CSV from their bank: add "How do I download a statement?" links for the top banks. |
| 6 | **Daily use** | The full app, saved after each change, flushed when the tab is hidden (`store.ts:285-295`) | OK. Two tabs editing at once means the last one to save wins (DEMO.md), which is acceptable for v1. |
| 7 | **Coming back** | Data loads from IndexedDB | No lock means no "log in". The only "account" is *this browser on this device*, and nothing on screen says so. |
| 8 | **Backup** | Lossless JSON backup that an install can also restore (`backup.ts`). A strip appears when there's no backup or the last one is >30 days old (`DemoBanner.tsx:145-190`). | The file is **plaintext financial data** landing in Downloads or iCloud. It's a one-off download with no "where did it go?". A 30-day gap is too long for a store the browser can evict. |
| 9 | **New phone/computer** | Restoring a backup with "replace all" works | No "I have a backup" door on first run. It's buried in Settings. |
| 10 | **Forgot passphrase** | n/a | If the lock ships, the only way back in is the recovery key or a backup. |
| 11 | **Browser data cleared** | `StorageWarning` covers private mode and quota (`DemoBanner.tsx:195+`) | When storage was wiped, the app silently looks like a first visit. It should recognise "it looks like you've used Ikid before; restore your backup?" (keep a tiny marker in the backup filename/flow, or simply show the restore door prominently). |

### Bugs a real user would hit (exist on the branch today)

1. **A version bump erases real data.** `loadSnapshot()` returns `null` when `snap.version !== SNAPSHOT_VERSION` (`store.ts:278`), and the app then regenerates the store. For the demo that's fine. For someone's own money it is silent data loss on deploy. This **blocks release**. We need migrations, or at minimum: refuse to overwrite, keep the old snapshot, and offer a backup download.
2. **`/app/` and `/demo/` would share one database.** IndexedDB, `navigator.storage.persist()` and quota are scoped **per origin, not per path**. `DB_NAME = "ikid"` (`persist.ts:57`), so a separate `/app/` path on the same origin reads and writes the *same* record as `/demo/`. Opening the demo after setting up the app would load your real data under the "None of these numbers are real" banner, or the demo's Reset logic could get near it. Use different DB names per build, or better, a separate origin (`app.<domain>`, which ONLINE-PLAN.md already reserves).
3. **The origin is shared with every other github.io project.** `damare42.github.io` gives every Pages repo of that account the same origin, so any of them can read the same IndexedDB. Real data must not live there. Ship the app only on the custom domain (`CUSTOM-DOMAIN.md`).
4. **Existing own-data users live at `/demo/`.** Moving the real app means a "Move to the new address" flow (backup → restore). Origins can't read each other's storage.

## 3. Critique of the proposed direction

1. **Separate installable app path: yes, but use a separate *origin*, not a path.** See bugs 2–3. Keep `/demo/` non-installable. That decision is well argued in MOBILE.md.
2. **Encrypted vault as "login": right idea, wrong order.** The top risk for this product is **losing data**, not someone snooping on it. A passphrase adds a brand-new way to lose everything (forgetting it). Recommendation:
   - v1: an **optional "App lock"**, offered *after* the first import, not at first launch. Passphrase plus a **mandatory recovery key** that the user must save or print before the lock turns on. Auto-lock after N minutes idle. It protects against the shared-laptop case, which is what the owner means by "safely log in".
   - Passkey/biometric unlock via WebAuthn PRF: **later**. Support is uneven across browsers and authenticators, and a passkey synced to another ecosystem confuses people. It's also a convenience layer that only makes sense once the passphrase flow is solid.
   - Don't call it "login". There's no account. Calling it that sets up "reset my password" expectations we can't meet.
3. **Durability:** `persist()` already exists (`persist.ts:142`). Keep it. "Install on iOS" is right, but the framing is wrong: the user must install **first** (separate storage). File System Access auto-backup is Chromium-desktop-only, so it's **v1.1**. v1 gets a better reminder cadence instead.
4. **Multi-device through the user's own cloud folder: fine for later.** QR peer-to-peer pairing is over-built: it needs signalling, and WebRTC with no server isn't realistic. Cut it. "Backup on one device, restore on the other" is the honest v1 story. Name it a *move*, not a *sync*.
5. **Store and desktop apps later: agree.**

**Backups and encryption:** when the lock is on, backups must be encrypted with the same passphrase. Otherwise the lock is theatre, because the plaintext copy sits in iCloud. That breaks "restores into an install" until the server learns to read encrypted backups, so the encrypted format belongs in `EXPORT-FORMAT.md` before shipping.

## 4. Minimal lovable v1 vs later

**v1 ("Ikid in your browser"):**
- A separate origin, installable, with the custom-domain app separate from the demo.
- Snapshot migration so data is never silently discarded (blocker).
- A welcome flow with three doors: *Try with sample data* · *Start fresh* · *I have a backup*.
- Platform-aware install guidance: iPhone means "Add to Home Screen first, then add your data".
- First import with bank how-to links.
- "Keep it safe" step right after the first import: download the first backup and request persistence. Then reminders at 7 days, or 14 at most, and also after each import ("New transactions since your last backup").
- An optional App lock with a recovery key, plus encrypted backups when it's on.
- A "Where is my data?" panel: shows whether this device's storage is kept, last backup date, size, and an "Erase from this device" button.

**Later:** passkey/biometric unlock; automatic backups to a chosen folder (Chromium); a cloud-folder "move between devices" flow; signed desktop and Capacitor apps.

**Cut:** QR P2P pairing; anything that looks like sync.

## 5. Copy & terminology

| Concept | Call it | Avoid |
|---|---|---|
| Demo | **Sample data** / "Try with sample data" | demo mode, seed, regenerate |
| Real browser app | **Ikid** (just the app). Setting: "Stored on this device" | browser version, own-data mode |
| Lock | **App lock** · "Unlock Ikid" · "Lock now" | login, account, sign in, vault, encryption key |
| Passphrase | **Unlock phrase** (suggest 4 random words) | password (implies reset) |
| Recovery key | **Recovery code**: "The only way back in if you forget your unlock phrase. We can't reset it because we never see it." | — |
| Backup | **Backup file** · "Save a backup" · "Restore from backup" | export, JSON, ikid-export |
| Multi-device | **Move to another device** | sync |
| Storage warning | "Ikid keeps your data only on this device. If you clear your browser data, it's gone unless you have a backup." | IndexedDB, site data, eviction |

Replace the `confirm()` dialogs with real dialogs. On iOS, `confirm()` reads like a system warning.

## 6. Trust & data-loss risks (ranked)

1. **Silent wipe on app update** (`store.ts:278`). *Mitigation:* versioned migrations; never overwrite an unreadable snapshot; tests.
2. **Data typed in Safari never reaches the Home Screen app, or iOS evicts it.** *Mitigation:* detect iOS outside standalone mode before data entry and push install first; show `persisted()` status.
3. **No backup when the browser clears storage, the device is lost, or there's a new phone.** *Mitigation:* the first backup is part of onboarding; reminders after imports and on a 7–14 day cadence; a restore door on first run.
4. **Forgotten unlock phrase.** *Mitigation:* the lock is opt-in; the recovery code must be confirmed (re-type the last 4 characters) before the lock turns on; warn that an unencrypted backup is the other way in.
5. **Real data visible under the demo, or demo reset going near it** (shared origin). *Mitigation:* separate origin or DB name.
6. **Plaintext backup in cloud folders, data readable on a shared laptop.** *Mitigation:* App lock + encrypted backups + auto-lock.
7. **Two tabs, last one to save wins.** *Mitigation:* warn "Ikid is open in another tab" (BroadcastChannel already exists, `store.ts:192`).
8. **A compromised host serves malicious JS.** It's the same trust as any web app. *Mitigation:* strict CSP, no third-party scripts (PRINCIPLES rule 1), publish build hashes.

## 7. Success criteria (no telemetry)

`client/src/lib/track.ts` posts feature keys to `/api/track`, which goes to a local file on an install (`server/src/routes/track.ts`). In the browser build it's stubbed to go nowhere (`demo/stubs.ts:59`). **Keep it that way.** Measure without collecting:

- **Moderated usability tests (5–8 non-technical people, on their own phones):** ≥80% get from the landing page → installed → first statement imported → first backup saved in **<10 minutes with no help**. ≥80% can correctly answer "where is your data stored?" and "what happens if you clear your browser?".
- **Recovery drill:** 100% of testers restore onto a second device from their backup. 0 data losses across an app update in the test matrix (automated: old-snapshot fixtures load after a version bump).
- **On-device, user-visible only:** a "Your Ikid" panel showing days since last backup and whether storage is kept. Nothing is ever transmitted.
- **Voluntary signals:** GitHub issues and discussions tagged `lost-data` (target 0), opt-in feedback links, and static-host request counts for the app shell (the host already sees these, so no new collection).
- **Support load:** fewer than 1 in 10 issues about install or storage after v1 ships.
