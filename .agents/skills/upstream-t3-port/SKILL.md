---
name: upstream-t3-port
description: Daily upstream T3 Code provider-fix port workflow using fixed deterministic risk rules, PR-only delivery, and structured port logging.
---

# Upstream T3 Port Agent

Use this skill during daily upstream sync runs to inspect new commits in `pingdotgg/t3code` and open a reviewed pull request for safe provider fixes in `darknightdesigner/wrapper-run`.

This skill file must only be modified through a reviewed pull request.

## Fixed Rules

1. **Never downgrade risk:** The classifier in `scripts/upstream-t3-port/classifier.ts` is the source of truth. Auth, permissions, orchestration core, contracts, database/migrations, and build/release files are always `high` risk.
2. **Never pull UI screen changes:** `apps/web/` screens, UI SDK components, styling, and branding belong to Wrapper. Skip pure UI commits; if a commit mixes provider and UI changes, treat it as `high` risk and only port the provider portion if it stands cleanly on its own.
3. **Every port opens a PR:** Never push directly to `main` and never enable auto-merge.
4. **Always log decisions:** Record what was ported, what was skipped, and why in `docs/upstream-ports/log.jsonl`, `docs/upstream-ports/runs/YYYY-MM-DD.md`, and `docs/upstream-ports/state.json`.

## Procedure

1. Start from a clean `main` branch and create `port/upstream-YYYY-MM-DD`.
2. Run the deterministic scanner:
   ```bash
   node scripts/upstream-t3-port/scan.ts --json --max 500
   ```
   Check `truncated` in the output; if true, advance in batches with `--base <headSha>` so no commits are missed. Local runs also include `cleanApply` from `git merge-tree`.
3. Review every commit with `recommendedAction: "port-pr"` (`low` risk supported-provider fixes) first.
   - Unsupported provider packages (`provider-opencode`, `provider-pi`, `provider-cursor`, `provider-muse`, `provider-kiro`, `provider-fx`) are automatically skipped.
   - Cherry-pick or port clean, self-contained provider fixes one commit at a time (`git cherry-pick -x <sha>` when `upstream` is fetched locally).
   - For `review-pr` (`high`/`medium` risk touching provider code, orchestration adapters, or generated protocol schemas), do NOT silently include them in a routine port PR. Either list them in the daily report for human triage or open a separate clearly labeled review PR.
4. Verify before committing:
   - Run `./node_modules/.bin/vp run --filter @t3tools/shared --filter t3 typecheck`
   - Run `./node_modules/.bin/vp lint --report-unused-disable-directives`
   - Run relevant provider unit tests under `apps/server/src/provider/`, `packages/provider-core/`, `packages/provider-acp/`, and `packages/effect-acp/`
5. Update the port log and state:
   - Run `node scripts/upstream-t3-port/scan.ts --record-log --head <last-reviewed-sha>`
   - Annotate `docs/upstream-ports/runs/YYYY-MM-DD.md` with which commits were ported, which were skipped, and why.
6. Open a pull request against `main` summarizing:
   - Upstream range reviewed (`baseSha..headSha`)
   - Commits ported (with upstream SHAs and test verification results)
   - High/medium risk commits flagged for human review
   - Commits skipped and why
