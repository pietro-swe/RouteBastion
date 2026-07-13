# Admin Auth Validation

**Date**: 2026-07-13
**Spec**: `.specs/features/admin-auth/spec.md`
**Diff range**: `main..HEAD` (branch `feat/admin-auth`, 28 commits, `af116c7..7802a5d`)
**Verifier**: independent sub-agent (author ≠ verifier), read-only over the real tree; mutations run in file-scoped scratch state and reverted via `git checkout --`.

**Verdict**: ✅ **PASS** — 22/22 ACs traced to spec-matching assertions; 7/7 mutants killed; all 4 gates green. One ⚠️ spec-precision gap flagged (AUTH-04), non-blocking.

---

## Task Completion

All 26 tasks (T1–T26) implemented and committed on `feat/admin-auth`. `.specs/STATE.md` records "Execute COMPLETO (todas as 26 tasks)". No blocked/partial tasks. Task boxes T9–T25 remain unchecked in `tasks.md` (author bookkeeping lag), but each task's code + tests are present and green in the diff.

---

## Gate Check

| Gate | Command | Result |
| ---- | ------- | ------ |
| contracts unit | `pnpm --filter @route-bastion/contracts test` | **58 passed** (4 files) |
| admin-api unit | `pnpm --filter admin-api test` | **87 passed** (13 files) |
| admin-api e2e/integration | `pnpm --filter admin-api test:e2e` (Testcontainers PG+Redis) | **60 passed** (8 files) |
| admin-ui unit | `pnpm --filter admin-ui test:unit -- run` | **101 passed** (30 files) |

- **Total**: 306 passed, 0 failed, 0 skipped. Matches author's claimed counts exactly (58 / 87 / 60 / 101).
- **Test Integrity**: auth is greenfield ("Nenhum teste de auth existe" — design Risks). All auth tests are net-new; no pre-existing tests deleted or weakened. Existing `admins`/`api-keys`/`customers` e2e suites were updated to authenticate (AD-008) — assertions were strengthened (added 401-without-token checks), not weakened.

---

## Spec-Anchored Acceptance Criteria

### P1 — Login e sessão (AUTH-01..13)

| Criterion (WHEN X THEN Y) | Spec-defined outcome | `file:line` + assertion | Result |
| ------------------------- | -------------------- | ----------------------- | ------ |
| AUTH-01 valid creds → access+refresh | 200 + both tokens | `auth.service.spec.ts:99` `expect(result).toEqual({accessToken,refreshToken})`; `test/auth.e2e-spec.ts:69-71` `expect(res.status).toBe(200)` + tokens `any(String)` | ✅ PASS |
| AUTH-02 invalid creds → 401 generic, no enumeration | 401, identical for unknown-email & wrong-pass | `test/auth.e2e-spec.ts:79` (wrong pass→401) & `:85` (unknown email→401, identical); `auth.service.spec.ts:114,127` both `InvalidCredentialsException` | ✅ PASS |
| AUTH-03 BLOCKED → 403 regardless of password | 403 | `auth.service.spec.ts:141` `toBeInstanceOf(AdminBlockedException)` + `:142` `verify not called`; `test/auth.e2e-spec.ts:93` `toBe(403)` | ✅ PASS |
| AUTH-04 pending password → reject + indicate invite link | reject **and** direct to invite | `auth.service.spec.ts:156` `toBeInstanceOf(PasswordCreationPendingException)`; `test/auth.e2e-spec.ts:101` `toBe(401)` | ⚠️ Spec-precision gap |
| AUTH-05 login attempts exceed limit → 429 | 429 | `test/auth.e2e-spec.ts:175` `expect(blocked).toBe(true)` (429 within 12 attempts) | ✅ PASS |
| AUTH-06 access expires + valid refresh → new access, rotate refresh | new access + rotated refresh, no re-login | `auth.service.spec.ts:174-177`; `session.store.e2e-spec.ts:36-38` `rotated.refreshToken != rt1`; `test/auth.e2e-spec.ts:113-114` 200 + `refreshToken not.toBe(rt1)`; `client.spec.ts:44` bearer attach | ✅ PASS |
| AUTH-07 refresh expired/invalid/revoked → reject + UI→/auth | reject + redirect | `session.store.e2e-spec.ts:47` reuse `not.toBeNull` + `:50-51` family revoked, `:58` unknown, `:90` absolute-expiry; `test/auth.e2e-spec.ts:120` reuse→401; `client.spec.ts:81` `assign("/auth")` | ✅ PASS |
| AUTH-08 authed 401 → ONE refresh+retry; fail → clear+/auth | single refresh, retry, then clear+redirect | `client.spec.ts:57-62` (401→refresh→retry, `x-rb-retry` bounds to one); `client.spec.ts:79-81` clears tokens + `assign("/auth")` | ✅ PASS |
| AUTH-09 unauth → /dashboard/* → /auth | redirect to `/auth` | `router/index.spec.ts:6` `resolveNavigation({requiresAuth:true},false)===routes.Login` | ✅ PASS |
| AUTH-10 authed → /auth → /dashboard | redirect to `/dashboard` | `router/index.spec.ts:14` `resolveNavigation({guestOnly:true},true)===routes.Dashboard` | ✅ PASS |
| AUTH-11 logout → revoke refresh server-side; UI clears+/auth | server revoke + client clear | `auth.service.spec.ts:216` `sessions.revoke("refresh-token-1")`; `session.store.e2e-spec.ts:66-67`; `test/auth.e2e-spec.ts:132,138` logout 204 → refresh 401; `stores/auth.spec.ts:56-59` logout revokes+clears | ✅ PASS |
| AUTH-12 boot with token → hydrate GET /auth/me; invalid→/auth | hydrate or fall to `/auth` | `test/auth.e2e-spec.ts:149-153` /me 200 w/ token, 401 without; `stores/auth.spec.ts:69` hydrate loads admin, `:79-81` clears on /me fail | ✅ PASS |
| AUTH-13 reload/reopen valid → stays logged in (localStorage) | persisted session survives reload | `stores/auth.spec.ts:45-46` tokens persisted to localStorage; `:62-70` fresh store hydrates from localStorage token | ✅ PASS (rehydration indirect) |

### P1 — Convite / set-password (AUTH-14..18)

| Criterion | Spec-defined outcome | `file:line` + assertion | Result |
| --------- | -------------------- | ----------------------- | ------ |
| AUTH-14 new admin → single-use invite token + TTL + email | token issued + email sent | `auth.service.spec.ts:254` `tokens.issue("invite",id,3600)` + `:259` `email.send` w/ set-password URL; `admins.service.spec.ts:81` sendInvite after create; `test/admins.e2e-spec.ts:212` email to created admin | ✅ PASS |
| AUTH-15 valid invite + policy pass → hash, pending=false, invalidate | passwordHash set, flag cleared, token consumed | `auth.service.spec.ts:290` `admins.setPassword(id,"new-argon-hash")`; `test/set-password.e2e-spec.ts:89` pending=false + `:94` login 200 | ✅ PASS |
| AUTH-16 invite expired/used/invalid → reject + resend | reject + resend path | `token.store.e2e-spec.ts:37-38` single-use, `:63-64` TTL expiry; `test/set-password.e2e-spec.ts:102` invalid→400, `:117` reuse→400; resend endpoint exercised `:72-75` | ✅ PASS |
| AUTH-17 invite email fails → admin persists + resendable | create not rolled back | `admins.service.spec.ts:101-102` error null/output not null when sendInvite rejects; `test/admins.e2e-spec.ts:224` 201 when email fails | ✅ PASS |
| AUTH-18 password < 12 → validation error w/ rule | 422 / validation error | `contracts/auth.spec.ts:24-30` min-12 + 11-char boundary reject; `test/set-password.e2e-spec.ts:129` short→422; `SetPasswordView.spec.ts:50` short blocked | ✅ PASS |

### P2 — Reset (AUTH-19..22)

| Criterion | Spec-defined outcome | `file:line` + assertion | Result |
| --------- | -------------------- | ----------------------- | ------ |
| AUTH-19 reset known→send token; unknown→identical (no enumeration) | identical response both ways | `test/reset-password.e2e-spec.ts:73-74` known→204+token, `:82-83` unknown→204 + `emails.sent` len 0; `auth.service.spec.ts:328-329` unknown → no issue/email | ✅ PASS |
| AUTH-20 valid reset + policy pass → update hash, invalidate token, revoke active refresh | new hash + all sessions revoked | `auth.service.spec.ts:344-345` `setPassword` + `revokeAllForAdmin`; `session.store.e2e-spec.ts:78-79`; `test/reset-password.e2e-spec.ts:104` relogin 200, `:109` old refresh→401 | ✅ PASS |
| AUTH-21 reset token expired/used/invalid → reject + clear message | reject | `auth.service.spec.ts:359` `TokenInvalidException`; `test/reset-password.e2e-spec.ts:117` invalid→400 | ✅ PASS |
| AUTH-22 reset requests exceed limit → 429 | 429 | `test/reset-password.e2e-spec.ts:135` `expect(blocked).toBe(true)` | ✅ PASS |

**Status**: ✅ 22/22 ACs covered with spec-matching assertions. 1 ⚠️ spec-precision gap (AUTH-04, below). No uncovered ACs.

### Spec-precision gap detail

- **AUTH-04 — "indicate the invite link"**: The spec requires the pending-password login to *reject **and** indicate use of the invite link*. The **reject** half is solidly covered (unit asserts the distinct `PasswordCreationPendingException`; e2e asserts `401`). The **"indicate invite link"** half is not asserted by value: `test/auth.e2e-spec.ts:96-102` checks only `res.status === 401`, which is indistinguishable at the HTTP boundary from an AUTH-02 invalid-credentials 401. The differentiating message (`"Use the invite link to set your password before signing in"`, `password-creation-pending.exception.ts:4`) is never asserted, so a regression that dropped/blurred the invite guidance would not be caught by tests. Non-blocking (security outcome intact) but flagged.

---

## Discrimination Sensor

Depth: **P0-full** (auth/data-integrity critical path → ≥5 behavior-level mutations across all layers). Each mutation applied file-scoped, tested against the covering suite, then reverted via `git checkout -- <file>`.

| # | File:line | Mutation | Covering test | Killed? |
| - | --------- | -------- | ------------- | ------- |
| M1 | `auth.service.ts:35` | login `BLOCKED` check → `"NEVER_MATCHES"` (blocked admin passes) | `auth.service.spec.ts` "rejects a blocked admin (AUTH-03)" | ✅ Killed |
| M2 | `auth.service.ts:61` | refresh drops `\|\| status==="BLOCKED"` re-check | `auth.service.spec.ts` "revokes and rejects when admin became blocked (AUTH-03)" | ✅ Killed |
| M3 | `jwt-auth.guard.ts:38` | missing-token `throw` → `return true` (guard lets anon in) | `jwt-auth.guard.spec.ts` "no Authorization header (401)" + "non-Bearer scheme (401)" (2 killed) | ✅ Killed |
| M4 | `router/index.ts:31` | `requiresAuth && !isAuthenticated` → `&& false` (no redirect) | `router/index.spec.ts` "redirects to login … (AUTH-09)" | ✅ Killed |
| M5 | `client.ts:69-70` | drop `clearTokens()` + `redirectToLogin()` on refresh-fail | `client.spec.ts` "clears tokens and redirects when refresh fails (AUTH-08)" | ✅ Killed |
| M6 | `token.store.ts:43` | `redis.getdel` → `redis.get` (token not single-use) | `token.store.e2e-spec.ts` "single-use: second consume fails" + `set-password.e2e-spec.ts` "reusing invite token fails" (2 killed) | ✅ Killed |
| M7 | `session.store.ts:27` (Lua) | reuse guard `sess.currentHash ~= ARGV[1]` → `false` (reuse undetected) | `session.store.e2e-spec.ts` "detects reuse … revokes family (AUTH-07)" + `auth.e2e-spec.ts` "replaying old refresh rejected" (2 killed) | ✅ Killed |

**Result**: 7/7 mutations killed (11 distinct test failures observed across the two-mutation e2e run). No surviving mutants. The suite discriminates against BLOCKED-bypass, guard bypass, router bypass, session-clear omission, non-single-use tokens, and reuse-detection removal — the highest-risk auth behaviors.

---

## Edge Cases (spec §Edge Cases)

- [x] Concurrent refresh reuse → rotate + detect reuse, revoke chain: `session.store.e2e-spec.ts:41-52` (sequential replay + atomic Lua as the concurrency mechanism). ✅ *(true concurrent race not directly exercised; reuse-detection outcome tested by proxy — acceptable)*
- [x] Password reset invalidates all prior sessions: `session.store.e2e-spec.ts:71-82` + `test/reset-password.e2e-spec.ts:86-110`. ✅
- [~] Email provider unavailable → token persists + resendable: covered for **invite** (`test/admins.e2e-spec.ts:224`, AUTH-17); for **reset**, `auth.service.ts:146` swallows delivery failure but no test asserts the reset token still persists on send failure. ⚠️ partial (low risk)
- [~] URL token single-use / HTTPS / not logged: single-use fully tested; "not logged" not asserted (observability concern, hard to unit-test). ⚠️ partial (low risk)
- [x] Malformed/expired access without valid refresh → 401 + UI→/auth: `jwt-auth.guard.spec.ts:73-88` + `client.spec.ts:65-82`. ✅
- [x] BLOCKED admin with active refresh → refresh rejected (status re-evaluated): `auth.service.spec.ts:192-209` (revoke + AdminBlockedException). ✅

---

## Code Quality

| Principle | Status |
| --------- | ------ |
| Minimum code, no scope creep | ✅ mirrors existing `admins` module pattern (controller/service/repo, Result tuples, nestjs-zod) |
| Surgical changes / only required files | ✅ new `auth`, `infra/cache`, `infra/email` modules; existing suites touched only for AD-008 auth wiring |
| Matches existing patterns/style | ✅ opaque-token reuse from `api-key-token.ts`; env schema extension; ky hook pattern |
| Spec-anchored outcome check (asserted values match spec) | ✅ (1 ⚠️ precision gap on AUTH-04 invite-link message) |
| Per-layer coverage: domain 1:1 ACs; routes happy+edge+error (401/403/429/400/422) | ✅ all status codes asserted at e2e |
| Every test maps to a spec AC / edge case / Done-when — no unclaimed tests | ✅ tests carry AUTH-NN / AD-008 tags |
| Documented guidelines followed | ✅ `AGENTS.md`, `apps/admin-api/docs/CODING-STANDARDS.md` (errors-as-value, no coverage thresholds → strong defaults applied) |

---

## Requirement Traceability (recommended spec.md status update)

All AUTH-01..22 move **Implementing → ✅ Verified**. (spec.md left unmodified by the Verifier — read-only pass; author may apply.)

| Requirement | New Status |
| ----------- | ---------- |
| AUTH-01..03, 05..22 | ✅ Verified |
| AUTH-04 | ✅ Verified (reject) — ⚠️ precision gap on invite-link message assertion |

---

## Summary

**Overall**: ✅ Ready

**Spec-anchored check**: 22/22 ACs matched spec outcome · 1 spec-precision gap flagged (AUTH-04)
**Sensor**: 7/7 mutations killed (P0-full depth)
**Gate**: 306 passed (contracts 58 · admin-api unit 87 · e2e 60 · admin-ui 101), 0 failed, 0 skipped

**What works**: End-to-end auth — login (401/403/429), refresh rotation with reuse-detection + family revocation, logout revocation, `/auth/me` hydration, invite→set-password onboarding (single-use, TTL, resilient to email failure), password reset with no-enumeration + session revocation, JWT global guard, router + ky-hook UI guards. All discriminated by the test suite.

**Issues found**:
1. AUTH-04 (Minor) — the "indicate the invite link" outcome is not asserted by value; pending-login is only checked for `401`, indistinguishable from AUTH-02 at the boundary. Add a body-message assertion (e2e or controller) to lock the invite-link guidance.
2. Edge cases "reset-token-persists-on-email-failure" and "token not logged" are not asserted (low risk).

**Next steps**: Accept as PASS. Optionally harden AUTH-04 with a message-value assertion in a follow-up test task. No production-code fixes required.
