# Wrapper name and links

T3's names and sites are its trademarks ([TRADEMARK.md](../../TRADEMARK.md)), so the web and desktop apps must present as Wrapper. Upstream hard-codes "T3 Code" in hundreds of strings, in every translation, and in links to its own sites.

## Options weighed

| Option                                                                                                    | Lines that differ from upstream                                  | Verdict                                                                                                                              |
| --------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Edit each string and regenerate the catalogs (what earlier fork commits did for a few strings)            | About 500 source lines and 450 lines in each of 22 catalog files | Rejected. Every upstream merge conflicts, and every new upstream string leaks the old name until someone notices.                    |
| Wrap `gt-react` behind a Vite alias and rename what it returns                                            | One module, but it re-implements GT's call shapes                | Rejected. Misses plain strings and links, and breaks on GT upgrades.                                                                 |
| Extend upstream's own seam, `APP_BASE_NAME` in `apps/web/src/branding.ts`                                 | The same edits as the first option                               | Rejected for bulk use. Upstream uses it in a handful of places only. New fork-owned copy should still use it.                        |
| **Rename as the apps are bundled** ([`scripts/lib/wrapper-brand.ts`](../../scripts/lib/wrapper-brand.ts)) | One fork-owned file, one line per bundle config                  | **Chosen.** Source and catalogs stay as upstream wrote them, so merges stay clean and new upstream copy is renamed without any work. |

This is our own design: upstream has no white-label seam beyond `APP_BASE_NAME`.

## How it works

`wrapperBrandPlugin()` runs first in the web build (`apps/web/vite.config.ts`, including dev and tests) and in every desktop bundle (`apps/desktop/vite.config.ts`). It rewrites first-party modules, never `node_modules`:

| Upstream text      | Shipped as                      |
| ------------------ | ------------------------------- |
| `T3 Code`          | `Wrapper`                       |
| `T3 Connect`       | `Wrapper Connect`               |
| `pingdotgg/t3code` | `darknightdesigner/wrapper-run` |
| `app.t3.codes`     | `app.wrapper.run`               |

GT finds a translation by a hash of its English message, so a renamed message would lose its translation. The plugin therefore also rewrites each translation catalog as it is bundled: it renames the text and moves the entry to the key GT computes for the renamed English. The plugin has to be listed before GT's compiler, which bakes those keys into the production build. It throws if an entry cannot be moved (a message that names the product and also has a GT `context`); name the product through a variable in that message.

Consequences to know:

- Source, tests and committed catalogs still say "T3 Code". That is intended. Do not hand-rename strings, and do not run the rename over the repo.
- Desktop unit tests run without the plugin and assert upstream's text. Web tests run with it; the plugin renames test files too, so their assertions follow.
- The server is not renamed. Text it authors (errors, provider status, agent instructions, MCP tool descriptions, the triage flow that files issues on T3's repository) still says T3 Code. Agent-facing text needs the evals in `evals/` before it changes.
- Files the desktop app writes to disk carry the shipped name, so markers such as "Written by Wrapper" no longer match files an older build wrote as "Written by T3 Code".

## Hand edits

These are the only places edited by hand, because a rename alone would be wrong:

| Where                                            | Change                                                         | Why                                                                                                           |
| ------------------------------------------------ | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `packages/shared/src/cliRelease.ts`              | Release repository is `darknightdesigner/wrapper-run`          | The server shares it, and `t3 update` or a remote install would otherwise replace Wrapper's server with T3's. |
| `apps/web/src/legalLinks.ts`                     | Privacy link opens `docs/user/telemetry.md` in this repository | Wrapper has no privacy policy page. T3's policy does not describe Wrapper.                                    |
| `apps/web/src/components/InstallT3Commands.tsx`  | Shows only the command to run                                  | Wrapper has no installer script. T3's installer installs T3 Code.                                             |
| `packages/ssh/src/tunnel.ts`                     | Download failure no longer suggests T3's installer             | Same.                                                                                                         |
| `apps/web/src/components/ui/standalone-page.tsx` | Shows `APP_BASE_NAME` as the sidebar does                      | The T3 wordmark is a trademark.                                                                               |
| `apps/web/src/components/T3Wordmark.tsx`         | Draws a neutral icon                                           | Same. Wrapper has no glyph yet. The component keeps its upstream name so its call sites are untouched.        |
| `packages/shared/src/themePalettes.ts`           | Theme label "T3 Chat" is "Rose"                                | T3 Chat is T3's product. The theme id stays `t3-chat`.                                                        |

The desktop updater needed no edit. Its feed is written at package time from `T3CODE_DESKTOP_UPDATE_REPOSITORY` or `GITHUB_REPOSITORY`, so a build made in this repository's CI reads this repository's releases, and a local build has no feed and does not update.

## Left as upstream has it

- Internal identifiers: `@t3tools/*`, `t3code:` storage keys, `T3CODE_*` variables, the `t3` command, theme ids, lint rule names, the `t3.json` schema id.
- "T3 Chat" inside the Connect account-linking flow, which is switched off. It is T3's own product, so renaming it would be false.
- Licence and attribution text.
- App icons and favicons in `assets/` and `apps/web/public`. They are still T3's artwork and need Wrapper artwork.
- Phrases that use "T3" alone ("T3 home", "T3 server").

## The guard

[`scripts/lib/wrapper-brand.test.ts`](../../scripts/lib/wrapper-brand.test.ts) renames every source file the two apps bundle and every catalog, then fails if a T3 product name or link is left. After an upstream merge it fails when upstream adds a link to a T3 site the table above does not cover: decide where that link should go, then add a table row or a hand edit. Its allow-list holds the two exceptions above and should stay that short.
