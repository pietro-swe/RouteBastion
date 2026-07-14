# LESSONS — auto-maintained by scripts/lessons.py

> Machine-owned. Do NOT hand-edit. Changes are overwritten on the next `lessons.py` write.
> Canonical state lives in `.specs/lessons.json`. Edit lessons only via the script.
> promote_threshold=2 distinct features · window_days=45 · quarantine_threshold=2

## Confirmed (load these at Specify/Design)

Corroborated across multiple features. Safe to apply as guidance.

_none_

## Candidates (under observation — do NOT load as guidance yet)

Seen once or not yet corroborated. Tracked, not trusted.

### L-001 — When a spec requires a distinct user-facing signal (e.g. 'reject AND indicate the invite link'), assert the differentiating response body/message, not only the shared HTTP status — two error paths that both return 401 are indistinguishable at the status level.
- signal: `spec_precision_gap` · recurrence: 1 feature(s) · scope: `admin-api/e2e;auth;error-responses` · harmful: 0
- features: admin-auth
- evidence: test/auth.e2e-spec.ts:96-102 (AUTH-04) (admin-api/e2e;auth;error-responses)
- last seen: 2026-07-13T18:59:31Z

## Quarantined (failed when applied — ignore)

A confirmed lesson that recurred alongside failure. Kept for the maintainer to review.

_none_
