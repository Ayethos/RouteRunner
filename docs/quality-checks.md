# JOYRYDE release checks

Run the manual Linux verification job on the candidate commit before starting
a paid build. No job starts a distribution build automatically. Codemagic
repeats the checks on its own checkout. Use Node 22.22.0 and the npm version
in package.json, then run the following from the repository root.

```sh
npm ci
npm run preflight
python3 scripts/release-check.py
node scripts/bench-storage.mjs
```

The database suite uses local PGlite fixtures. It checks fresh installs and a
pre-existing award record across the migration. The permission checks cover
RPC grants, closed private tables, audience, blocking, moderation, backup
isolation, token rotation, account deletion and award reconciliation. The
anonymous token-retirement call must remain available after logout. It takes
an opaque registration receipt and can only retire that registration.

The migration chain is authoritative. For a planned schema change, render
the resulting definitions locally with `node supabase/tests/rider-privacy.mjs
--print-routines`. After review use `--refresh-routines` to refresh the
signature, grant and body checksum manifest. Never edit applied migrations.
Keep generated function dumps out of version control.

## Ride data

The recording journal can rebuild from durable rows after process loss.
Archive changes write new detail keys first, then replace the summary index.
The first edit migrates inline rows. For a downgrade, run the archive's
restoreInline method on an idle device with the owner's current summaries
before installing an older client. Confirm sufficient storage. Do not remove
the original app to downgrade. Local awards count towards XP. Only the server
can confirm qualifying friendship counts or completed group contributions.
Confirmation shows a matching record, not independent proof of physical travel.

## Field checks still required

- Use two phones to test group departure, rejoining, blocking, chat latency,
  keyboard visibility, privacy boundaries and long network interruptions.
- Compare idle, chat, solo recording and locked group navigation on the same
  phone with the same brightness and route. Measure GPS gaps, bytes, heat
  and battery over an hour. Check map recentering and pin expiry after loss.
- Use a small iPhone with large text, VoiceOver, Reduce Motion, metric and US
  units. Check the recap stats, lobby controls, draft recovery and history.
- Compare short, medium and long loop matches in inner Brisbane, a river
  crossing, a coastal suburb and a regional town. Development diagnostics
  record duration, elapsed time, attempts, cancellations and matches only.
- Check clean installation and upgrading from build 49, scene launch, push
  opens, Apple login and recovery after killing the app during a recording.
