# Upstream T3 Port Log

This directory tracks daily upstream scans and selective provider ports from `pingdotgg/t3code` into `darknightdesigner/wrapper-run` (per ADR-0053).

## Rules

1. **Deterministic risk classification:** Risk is assigned by code in `scripts/upstream-t3-port/classifier.ts`, never by an agent's subjective judgment.
   - **High risk (`high`):** Auth, permissions/policy, server orchestration core, shared contracts, persistence/migrations, and root build/release manifests or workflows.
   - **Low risk (`low`):** Changes scoped strictly to `apps/server/src/provider/`, `packages/provider-*`, `packages/effect-acp/`, or `packages/effect-codex-app-server/`.
   - **Skip (`skip`):** Web UI screens, UI SDK primitives, branding, marketing, mobile, and Clerk auth files.
   - **Mixed provider + UI:** Automatically promoted to `high` so provider fixes are never silently dropped or mixed with UI regressions.
2. **PRs only at first:** Every port opens a pull request for human review. Auto-merge stays disabled until a narrow category is measured safe over time.
3. **Skill governance:** `.agents/skills/upstream-t3-port/SKILL.md` changes only through reviewed pull requests.
4. **Full audit trail:** Each run appends a JSON summary line to `docs/upstream-ports/log.jsonl`, writes a readable Markdown summary to `docs/upstream-ports/runs/YYYY-MM-DD.md`, and advances `docs/upstream-ports/state.json`.

## Running locally

```bash
node scripts/upstream-t3-port/scan.ts --markdown
node scripts/upstream-t3-port/scan.ts --json --max 50
```
