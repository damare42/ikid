# Security Policy

## Reporting a vulnerability

**Please do not open a public issue for security problems.**

Report privately via GitHub's [Security Advisories](https://github.com/damare42/ikid/security/advisories/new)
("Report a vulnerability" on the Security tab). If that isn't available to you,
email the address on the repository owner's GitHub profile.

Please include: what you found, how to reproduce it, and what an attacker could
achieve. A proof of concept helps a lot.

**Response:** I aim to acknowledge within 5 working days and to ship a fix or a
mitigation plan within 30 days for anything exploitable. This is a small
project maintained in spare time — I'd rather set an honest expectation than a
flattering one. You'll be credited in the advisory unless you'd prefer not.

## Supported versions

Security fixes land on `main` first and ship in the next release. Only the
latest release and `main` are supported; there are no patch releases for older
versions.

| Version | Supported |
| --- | --- |
| `main` (unreleased) | ✅ |
| 0.7.x | ✅ (fixes arrive in the next release) |
| < 0.7 | ❌ |

**Fixed on `main` since 0.7.0, not yet released:** a local install now
answers on this computer only and refuses other websites and devices (it
listened on the network before), and restoring a database file checks it
first and keeps a safety copy. If you run an installed copy, run it from
`main` until the next release. Ikid in a browser
(`https://www.moneychecked.com/app/`) is always built from `main`.

## Threat model — what ikid is and isn't

ikid is **local-first**: it runs on your machine (or a server you control) and
stores everything in SQLite files on that machine. **Ikid in a browser**
(`/app/` on the project site) keeps everything in that browser's storage on
that device instead; the site serves only the app's code. There is no
ikid-operated backend holding data, no cloud account, and no third-party
analytics. See `docs/PRINCIPLES.md`.

**In scope**

- Authentication and session handling (scrypt password hashing, session
  cookies, rate limiting, lockout)
- Cross-account data leakage — one signed-in user reaching another user's data
- Privilege escalation (a `user` gaining `admin` capability)
- Injection, path traversal, or SSRF in the import pipeline (CSV/PDF parsing)
- XSS in any rendered transaction/merchant/notes field
- Anything that causes user financial data to leave the machine (or, in the
  browser app, the browser)
- Reaching a local install from another device or website (it should answer
  on this computer only unless `HOST` is set)
- App lock in the browser app: reading locked data or a locked backup without
  the unlock phrase or recovery code
- Supply-chain issues in shipped dependencies

**Out of scope**

- Attacks requiring an already-compromised host or OS account. If someone has
  your filesystem, they have the SQLite files; ikid does not defend against
  that and does not claim to.
- Physical access to an unlocked machine
- Denial of service against your own single-user instance
- Vulnerabilities in Ollama (optional, user-installed, runs locally)
- What App lock says on screen it doesn't cover (Settings → App lock → "What
  App lock doesn't do"), such as someone who controls the site changing its
  code, or malware and extensions in your browser
- Missing hardening in a deployment that ignores `docs/DEPLOY-ONLINE.md` (for
  example, exposing the app to the internet without HTTPS or without
  `IKID_REQUIRE_AUTH=1`)

## Security properties you can rely on

- **Passwords** are hashed with scrypt at **N=65536, r=8, p=2** (64 MB of
  memory per hash — memory hardness is what makes GPU cracking expensive),
  with a 16-byte random salt per account. Verification is timing-safe, and
  plaintext passwords are never stored or logged. Cost parameters are recorded
  with each hash, so credentials created by older versions keep working and are
  transparently re-hashed at the next successful login.
- **Sessions** are 32-byte random tokens in `HttpOnly; SameSite=Strict`
  cookies — unreadable from JavaScript. `IKID_SECURE_COOKIES=1` adds `Secure`
  for HTTPS deployments.
- **Login** is rate limited two ways: 5 failures → 30s lockout **per account**,
  and 30 requests per 5 minutes **per address** on `/api/auth`. The first stops
  someone hammering one password box; the second stops one guess being sprayed
  across many usernames, which the per-account lockout alone doesn't see. The
  rest of the API is capped at 300 requests/minute per address (`/api/health`
  is exempt so healthchecks can't be throttled). Limits are per-process and in
  memory — honest for a single-instance self-host, and cleared by a restart.
- **Isolation** is physical: each account is its own SQLite database file, and
  every request is bound to the signed-in account, so a query cannot cross
  accounts. Admins can manage accounts but cannot read another account's
  financial data.
- **Network:** a local install listens on `127.0.0.1` only. It refuses
  requests whose `Host` isn't a local name or `IKID_ORIGIN` (blocking DNS
  rebinding), and CORS allows only exact localhost origins or `IKID_ORIGIN`.
  Docker sets `HOST=0.0.0.0` together with `IKID_REQUIRE_AUTH=1`.
- **Restoring a database file** first checks that it's a sound Ikid database
  (SQLite header, `integrity_check`, the expected tables), and keeps a
  never-overwritten safety copy of the current one before replacing it.
- **Errors** never leak stack traces, file paths, or credentials to the client
  (covered by tests in `server/src/tests/errors.test.ts`).
- **Analytics**, when enabled, record feature events only — never amounts,
  merchants, categories, or any transaction content. Event names are validated
  against a strict slug pattern, so arbitrary text can't be smuggled in.
- **Uploads:** statements are parsed in memory. A database file being
  restored is written to a temporary file whose name Ikid makes up, checked,
  and always deleted. An uploaded filename is only ever a label, never part of
  a filesystem path, so a crafted name cannot traverse directories or
  overwrite files. Statements are capped at 25 MB and
  database files at 200 MB.
- **Rendering** goes through React's default escaping — there is no
  `dangerouslySetInnerHTML`, `innerHTML`, or `eval` anywhere in the codebase,
  so a malicious merchant name or memo in a statement cannot execute.

### Verified by tests

These properties aren't just claims — the suite fails if they regress:

| Property | Test |
| --- | --- |
| scrypt cost meets OWASP-equivalent settings | `password-upgrade.test.ts` |
| Old password hashes still verify (no lockout) | `password-upgrade.test.ts` |
| Errors never leak stack traces or credentials | `errors.test.ts` |
| Session cookie is HttpOnly + SameSite=Strict | `auth.test.ts` |
| Analytics reject non-slug event names | `usage.test.ts` |
| Admin can't demote/disable the last admin | `accounts.test.ts` |
| A local install answers on this computer only; rebinding and foreign origins refused | `network.test.ts` |
| A bad database file is refused and a safety copy is kept | `db-restore.test.ts` |

Run them with `npm test`.

## Deploying safely

If you host ikid for more than yourself, follow `docs/DEPLOY-ONLINE.md`. The
non-negotiables:

- `IKID_REQUIRE_AUTH=1` — never run a networked instance in open mode
- HTTPS in front of it, with `IKID_SECURE_COOKIES=1` and `IKID_TRUST_PROXY=1`
- Turn off open sign-ups in Admin unless you intend a public instance
- Back up the data volume somewhere encrypted — backups contain real financial
  data and password hashes
