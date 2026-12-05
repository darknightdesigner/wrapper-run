# Upstream T3 Port Log

This directory tracks daily upstream scans and selective provider ports from `pingdotgg/t3code` into `darknightdesigner/wrapper-run` (per ADR-0053).

## Rules

1. **Deterministic risk classification:** Risk is assigned by code in `scripts/upstream-t3-port/classifier.ts`, never by an agent's subjective judgment.
   - **High risk (`high`):** Auth, permissions/policy, server orchestration core (including `orchestration-v2/Adapters/`, surfaced as `review-pr`), shared contracts, persistence/migrations, and root build/release manifests or workflows.
   - **Medium risk (`medium` / `review-pr`):** Supported provider changes that touch generated protocol schemas (`_generated/`, `effect-acp`/`effect-codex-app-server` generators) or other non-high-risk server/shared files.
   - **Low risk (`low` / `port-pr`):** Changes scoped strictly to supported provider paths (`apps/server/src/provider/`, `packages/provider-core/`, `packages/provider-acp/`, `packages/provider-acp-registry/`, `packages/provider-testing/`, `packages/effect-acp/`, `packages/effect-codex-app-server/`).
   - **Skip (`skip`):** Web UI screens, UI SDK primitives, branding, marketing, mobile, unsupported upstream providers (`provider-opencode`, `provider-pi`, `provider-cursor`, `provider-muse`, `provider-kiro`, `provider-fx`), and Clerk auth files.
   - **Mixed provider + UI:** Automatically promoted to `high` so provider fixes are never silently dropped or mixed with UI regressions.
2. **PRs only at first:** Every port opens a pull request for human review. Auto-merge stays disabled until a narrow category is measured safe over time.
3. **Skill governance:** `.agents/skills/upstream-t3-port/SKILL.md` changes only through reviewed pull requests.
4. **Full audit trail:** Each run appends a JSON summary line to `docs/upstream-ports/log.jsonl`, writes a readable Markdown summary to `docs/upstream-ports/runs/YYYY-MM-DD.md`, and advances `docs/upstream-ports/state.json`.

## Running locally

```bash
node scripts/upstream-t3-port/scan.ts --markdown
node scripts/upstream-t3-port/scan.ts --json --max 50
```
