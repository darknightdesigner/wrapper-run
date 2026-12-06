# Wrapper name and links

T3's names and sites are its trademarks ([TRADEMARK.md](../../TRADEMARK.md)), so the web and desktop apps must present as Wrapper. Upstream hard-codes "T3 Code" in hundreds of strings, in every translation, and in links to its own sites.

## Options weighed

| Option                                                                                                    | Lines that differ from upstream                                                                                 | Verdict                                                                                                                              |
| --------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Edit each string and regenerate the catalogs (what earlier fork commits did for a few strings)            | About 500 source lines, plus about 280 entries in each of 11 web catalogs and 30 in each of 11 desktop catalogs | Rejected. Every upstream merge conflicts, and every new upstream string leaks the old name until someone notices.                    |
| Wrap `gt-react` behind a Vite alias and rename what it returns                                            | One module that re-implements each of GT's call shapes                                                          | Rejected. It misses plain strings, links and the desktop app.                                                                        |
| Extend upstream's own seam, `APP_BASE_NAME` in `apps/web/src/branding.ts`                                 | The same edits as the first option                                                                              | Rejected for bulk use. Upstream uses it in a handful of places only. New fork-owned copy should still use it.                        |
| **Rename as the apps are bundled** ([`scripts/lib/wrapper-brand.ts`](../../scripts/lib/wrapper-brand.ts)) | One fork-owned file, one line per bundle config                                                                 | **Chosen.** Source and catalogs stay as upstream wrote them, so merges stay clean and new upstream copy is renamed without any work. |

This is our own design: upstream has no white-label seam beyond `APP_BASE_NAME`. Its cost is that the plugin mirrors how GT computes a catalog key. The guard test proves that against every existing entry, so a GT upgrade that changes the key fails the test and the build instead of silently losing translations.

## How it works

`wrapperBrandPlugin()` runs first in the web build (`apps/web/vite.config.ts`, including dev and tests) and in every desktop bundle (`apps/desktop/vite.config.ts`). The desktop packaging script applies the same table to what it writes itself. It rewrites first-party modules, never `node_modules`:

| Upstream text                                                    | Shipped as                      |
| ---------------------------------------------------------------- | ------------------------------- |
| `T3 Code` (also `T3-Code` in compounds and `T3%20Code` in links) | `Wrapper`                       |
| `T3 Connect`                                                     | `Wrapper Connect`               |
| `pingdotgg/t3code`                                               | `darknightdesigner/wrapper-run` |

GT finds a translation by a hash of its English message, so a renamed message would lose its translation. The plugin therefore also rewrites each translation catalog as it is bundled: it renames the text and moves the entry to the key GT computes for the renamed English. Three details keep that true:

- The plugin is listed before GT's compiler, which bakes those keys into the production build.
- A message's `context` (a note only translators read) is part of its key, so the plugin leaves contexts as written.
- It throws if an entry cannot be moved, which happens when one message both names the product and has a `context`. Name the product through a variable in that message.

Consequences to know:

- Source, tests and committed catalogs still say "T3 Code". That is intended. Do not hand-rename strings, and do not run the rename over the repo.
- Desktop unit tests run without the plugin and assert upstream's text. Web tests run with it; the plugin renames test files too, so their assertions follow.
- Files the desktop app writes to disk carry the shipped name, so markers such as "Written by Wrapper" no longer match files an older build wrote as "Written by T3 Code". A `t3` launcher written by an older Wrapper build is therefore treated as someone else's and left alone, not refreshed. Legacy profile lookups likewise look for "Wrapper (Alpha)", as `DesktopUserData.ts` already did.
- A new bundle entry in `apps/desktop/vite.config.ts` needs the plugin added to it.

## Hand edits

A rename alone would be wrong in these places:

| Where                                                                                                                 | Change                                                                                                                                                                                            | Why                                                                                                                                                                                    |
| --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/shared/src/cliRelease.ts`, and the two messages in `apps/server/src/cli/update.ts` that name the repository | Release repository is `darknightdesigner/wrapper-run`                                                                                                                                             | The server shares it, and `t3 update` or a remote install would otherwise replace Wrapper's server with T3's. This switches those updates off for now: see "For the owner to confirm". |
| `apps/web/src/legalLinks.ts`                                                                                          | Privacy link opens `docs/user/telemetry.md` in this repository                                                                                                                                    | Wrapper has no privacy policy page, and T3's policy is not Wrapper's. A stopgap: see "For the owner to confirm".                                                                       |
| `apps/web/src/components/InstallT3Commands.tsx`, and the two catalog entries it no longer uses                        | Shows only the command to run                                                                                                                                                                     | Wrapper hosts no installer. T3's installer installs T3 Code.                                                                                                                           |
| `packages/ssh/src/tunnel.ts`                                                                                          | Download failure no longer suggests T3's installer                                                                                                                                                | Same.                                                                                                                                                                                  |
| `apps/web/src/components/ui/standalone-page.tsx`                                                                      | Shows `APP_BASE_NAME` as the sidebar does                                                                                                                                                         | The T3 wordmark is a trademark.                                                                                                                                                        |
| `apps/web/src/components/T3Wordmark.tsx`                                                                              | Draws a neutral icon                                                                                                                                                                              | Same. Wrapper has no glyph yet. The component keeps its upstream name so its call sites are untouched.                                                                                 |
| `apps/web/src/components/settings/MobileAppSettingsRow.tsx`                                                           | Store buttons open `MOBILE_APP_URL`                                                                                                                                                               | They opened T3 Code's store listings.                                                                                                                                                  |
| `apps/web/public/manifest.webmanifest`                                                                                | Names the installable web app Wrapper                                                                                                                                                             | Files in `public` are copied as written, so the plugin never sees them.                                                                                                                |
| `packages/shared/src/themePalettes.ts`                                                                                | Theme label "T3 Chat" is "Rose"                                                                                                                                                                   | T3 Chat is T3's product. The theme id stays `t3-chat`.                                                                                                                                 |
| `scripts/build-desktop-artifact.ts`                                                                                   | Applies the table to the packaged `package.json` (macOS permission prompts, description), the DMG background text and the GNOME extension; homepage is `wrapper.run` and the publisher is Wrapper | These are written by packaging, not by a bundle.                                                                                                                                       |

The desktop updater needed no edit. Its feed is written at package time from `T3CODE_DESKTOP_UPDATE_REPOSITORY` or `GITHUB_REPOSITORY`, so a build made in this repository's CI reads this repository's releases, and a local build has no feed and does not update.

## For the owner to confirm

Choices made so the app shows no T3 mark. Each is easy to change:

- **"Wrapper Connect"** for T3 Connect. The feature is switched off, so the name only shows if a string leaks.
- **"Rose"** for the "T3 Chat" theme label, after its colour and its sibling themes (Grove, Ocean, Ember, Iris).
- **A neutral window icon** where chat rows drew the T3 glyph, until Wrapper has a glyph.
- **Updates are off until Wrapper publishes releases.** `darknightdesigner/wrapper-run` has no releases, so pointing the release repository there turns three things off rather than repointing them: `t3 update`, setting up an SSH remote (it downloads the `t3` archive from releases and now fails with "Could not download"), and the mobile app's release check. That is the intended trade: none of them can install T3's build.
- **The mobile app buttons** in Settings > About open `wrapper.run/mobile`, as the welcome page does. They opened T3 Code's App Store and Google Play listings.
- **The privacy link.** It opens `docs/user/telemetry.md` in this repository because Wrapper has no policy page. That page is upstream's text: it describes T3 Code's telemetry, which this fork ships switched off. It needs a real Wrapper policy, or the link and the "usage data Wrapper collects" copy beside it should go.
- **Publisher "Wrapper" and homepage `wrapper.run`** in the packaged desktop app, matching `run.wrapper.desktop.metainfo.xml`.

## Not done

These still show T3 to a person and each needs a decision:

- **The server.** It is not renamed. Text it authors still says T3 Code: provider and policy errors, git author names, the CLI, agent instructions and MCP tool descriptions. Its triage flow files reports on T3's repository. Renaming it needs an audit first: some of those strings are identities sent to providers (the Codex client name, MCP OAuth client name), and agent-facing text needs the evals in `evals/`.
- **The hosted app origin.** `DEFAULT_HOSTED_APP_URL` in `packages/shared/src/connectAuth.ts` is still `app.t3.codes`, so thread, prompt and pairing links copied from a desktop build open T3's site. Building with `VITE_HOSTED_APP_URL=https://app.wrapper.run` makes the links the app writes use Wrapper's origin with no source change, but pasted links are still recognised by the old origin. The origin is how the server, the mobile apps and universal links recognise a thread link, so the default has to change everywhere together.
- **GitHub App sign-in.** `packages/source-control-github/src/shared/definition.ts` installs T3's own GitHub App, which the server is tied to. After the rename the app reads "Wrapper for GitHub" but the link opens T3's app, and `T3AppIcon.tsx` draws T3's icon beside it. It needs Wrapper's own GitHub App, or the sign-in hidden.
- **Commands that run T3's npm package**: `npx t3 triage`, `sudo npx t3 browser setup`, and the `t3@version` update commands. Wrapper publishes no npm package.
- **Artwork.** App icons and favicons in `assets/` and `apps/web/public`, the app icon `T3AppIcon.tsx` draws, and the wordmark drawn in the DMG backgrounds, are still T3's.
- **Docs the app links to.** The FAQ, workflows, troubleshooting and telemetry pages now open in this repository, where they are upstream's text and still say T3 Code.
- **"T3" on its own** ("T3 home", "T3 server", "the T3 team"), in about 75 English strings.

## Left as upstream has it

- Internal identifiers: `@t3tools/*`, `t3code:` storage keys, `T3CODE_*` variables, the `t3` command, theme ids, lint rule names, the `t3.json` schema id.
- "T3 Chat" inside the Connect account-linking flow, which is switched off. It is T3's own product, so renaming it would be false.
- Licence and attribution text.

## The guard

[`scripts/lib/wrapper-brand.test.ts`](../../scripts/lib/wrapper-brand.test.ts) renames the source the two apps can bundle (their own, the GNOME extension, and every workspace package except its server half) and every catalog, then fails if it finds one of T3's product names, its sites (`t3.codes`, `t3.chat`), its repository, its GitHub App or a store listing. It knows only those patterns, so a new kind of T3 link needs a new pattern. It runs in Wrapper CI. After an upstream merge it fails when upstream adds a link to a T3 site the table does not cover: decide where that link should go, then add a table row or a hand edit. It does not check what the packaging script writes or the artwork. Its allow-list holds T3 Chat, the `t3.json` schema id with the link in its description, and the two open decisions above (the GitHub App and the hosted app origin), and should stay that short.
