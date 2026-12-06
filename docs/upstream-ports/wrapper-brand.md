# Wrapper name and links

T3's names and sites are its trademarks ([TRADEMARK.md](../../TRADEMARK.md)), so the web app, the desktop app, the local server and the `t3` command must present as Wrapper. Upstream hard-codes "T3 Code" in hundreds of strings, in every translation, and in links to its own sites.

## Options weighed

| Option                                                                                                    | Lines that differ from upstream                                                                                 | Verdict                                                                                                                              |
| --------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Edit each string and regenerate the catalogs (what earlier fork commits did for a few strings)            | About 500 source lines, plus about 280 entries in each of 11 web catalogs and 30 in each of 11 desktop catalogs | Rejected. Every upstream merge conflicts, and every new upstream string leaks the old name until someone notices.                    |
| Wrap `gt-react` behind a Vite alias and rename what it returns                                            | One module that re-implements each of GT's call shapes                                                          | Rejected. It misses plain strings, links and the desktop app.                                                                        |
| Extend upstream's own seam, `APP_BASE_NAME` in `apps/web/src/branding.ts`                                 | The same edits as the first option                                                                              | Rejected for bulk use. Upstream uses it in a handful of places only. New fork-owned copy should still use it.                        |
| **Rename as the apps are bundled** ([`scripts/lib/wrapper-brand.ts`](../../scripts/lib/wrapper-brand.ts)) | One fork-owned file, one line per bundle config                                                                 | **Chosen.** Source and catalogs stay as upstream wrote them, so merges stay clean and new upstream copy is renamed without any work. |

This is our own design: upstream has no white-label seam beyond `APP_BASE_NAME`. Its cost is that the plugin mirrors how GT computes a catalog key. The guard test proves that against every existing entry, so a GT upgrade that changes the key fails the test and the build instead of silently losing translations.

## How it works

`wrapperBrandPlugin()` runs first in the web build (`apps/web/vite.config.ts`, including dev and tests), in every desktop bundle (`apps/desktop/vite.config.ts`), and in the server bundle (`apps/server/vite.config.ts`), which is both the local server the desktop app runs and the `t3` command. The desktop packaging script applies the same table to what it writes itself. It rewrites first-party modules, never `node_modules`:

| Upstream text                                                    | Shipped as                      |
| ---------------------------------------------------------------- | ------------------------------- |
| `T3 Code` (also `T3-Code` in compounds and `T3%20Code` in links) | `Wrapper`                       |
| `T3 Connect`                                                     | `Wrapper Connect`               |
| `pingdotgg/t3code`                                               | `darknightdesigner/wrapper-run` |
| `app.t3.codes` and `nightly.app.t3.codes`                        | `app.wrapper.run`               |

GT finds a translation by a hash of its English message, so a renamed message would lose its translation. The plugin therefore also rewrites each translation catalog as it is bundled: it renames the text and moves the entry to the key GT computes for the renamed English. Three details keep that true:

- The plugin is listed before GT's compiler, which bakes those keys into the production build.
- A message's `context` (a note only translators read) is part of its key, so the plugin leaves contexts as written.
- It throws if an entry cannot be moved, which happens when one message both names the product and has a `context`. Name the product through a variable in that message.

Consequences to know:

- Source, tests and committed catalogs still say "T3 Code". That is intended. Do not hand-rename strings, and do not run the rename over the repo.
- Desktop and server unit tests run without the plugin and assert upstream's text. Web tests run with it; the plugin renames test files too, so their assertions follow.
- The server is renamed when it is bundled, so `vp run dev`, which runs the server from source, still prints T3 Code. Only contributors run it; the desktop app, `vp run dev:desktop` and the built `t3` command run the bundle. Triage is the one exception: its repository is edited by hand (below), so no run mode files on T3's repository.
- The server sends the shipped name to other programs too: the Codex client name and originator, the name MCP servers see when Wrapper signs in to them, the git author on commits it makes, and labels such as `Wrapper · <machine>` for linked environments. Both ends of a link are renamed, so they still match each other.
- Copied thread, prompt and pairing links open `app.wrapper.run`, and only links on that origin are recognised as thread links. Links copied from an older build on `app.t3.codes` are no longer recognised. The mobile apps are not built here and keep upstream's origin.
- Files the desktop app writes to disk carry the shipped name, so markers such as "Written by Wrapper" no longer match files an older build wrote as "Written by T3 Code". A `t3` launcher written by an older Wrapper build is therefore treated as someone else's and left alone, not refreshed. Legacy profile lookups likewise look for "Wrapper (Alpha)", as `DesktopUserData.ts` already did.
- A new bundle entry in `apps/desktop/vite.config.ts` or `apps/server/vite.config.ts` needs the plugin added to it.

## Hand edits

A rename alone would be wrong in these places:

| Where                                                                                                                 | Change                                                                                                                                                                                            | Why                                                                                                                                                                                    |
| --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/shared/src/cliRelease.ts`, and the two messages in `apps/server/src/cli/update.ts` that name the repository | Release repository is `darknightdesigner/wrapper-run`                                                                                                                                             | The server shares it, and `t3 update` or a remote install would otherwise replace Wrapper's server with T3's. This switches those updates off for now: see "For the owner to confirm". |
| `apps/web/src/legalLinks.ts`                                                                                          | Privacy link opens `docs/user/telemetry.md` in this repository                                                                                                                                    | Wrapper has no privacy policy page, and T3's policy is not Wrapper's. A stopgap: see "For the owner to confirm".                                                                       |
| `apps/web/src/components/InstallT3Commands.tsx`, and the two catalog entries it no longer uses                        | Shows only the command to run                                                                                                                                                                     | Wrapper hosts no installer. T3's installer installs T3 Code.                                                                                                                           |
| `packages/ssh/src/tunnel.ts`                                                                                          | Download failure no longer suggests T3's installer                                                                                                                                                | Same.                                                                                                                                                                                  |
| `apps/server/src/cli/install.ts`, `apps/server/src/cloud/servicePreflight.ts`                                         | No longer suggest T3's install script                                                                                                                                                             | Same.                                                                                                                                                                                  |
| `apps/server/src/triage/TriageService.ts`, `apps/server/src/triage/triagePrompt.ts`, `.github/triage/PLAYBOOK.md`     | Triage clones, searches and files on `darknightdesigner/wrapper-run`                                                                                                                              | The server also runs from source, and triage follows the playbook it fetches from this repository, which the bundle never sees. The prompt and the playbook must stay byte-identical.  |
| `apps/server/src/provider/CodexAuthCallbackPage.ts`                                                                   | Wordmark is `<strong>T3 Code</strong>`, not `<strong>T3</strong> Code`                                                                                                                            | Markup split the name, so the rename missed it.                                                                                                                                        |
| `packages/source-control-github/src/server/githubStackRebase.ts`                                                      | Committer address is the server's usual `t3code@users.noreply.github.com`                                                                                                                         | `noreply@t3.codes` is T3's domain.                                                                                                                                                     |
| `apps/web/src/components/ui/standalone-page.tsx`                                                                      | Shows `APP_BASE_NAME` as the sidebar does                                                                                                                                                         | The T3 wordmark is a trademark.                                                                                                                                                        |
| `apps/web/src/components/settings/MobileAppSettingsRow.tsx`                                                           | Store buttons open `MOBILE_APP_URL`                                                                                                                                                               | They opened T3 Code's store listings.                                                                                                                                                  |
| `apps/web/public/manifest.webmanifest`                                                                                | Names the installable web app Wrapper                                                                                                                                                             | Files in `public` are copied as written, so the plugin never sees them.                                                                                                                |
| `packages/shared/src/themePalettes.ts`                                                                                | Theme label "T3 Chat" is "Rose"                                                                                                                                                                   | T3 Chat is T3's product. The theme id stays `t3-chat`.                                                                                                                                 |
| `scripts/build-desktop-artifact.ts`                                                                                   | Applies the table to the packaged `package.json` (macOS permission prompts, description), the DMG background text and the GNOME extension; homepage is `wrapper.run` and the publisher is Wrapper | These are written by packaging, not by a bundle.                                                                                                                                       |

The desktop updater needed no edit. Its feed is written at package time from `T3CODE_DESKTOP_UPDATE_REPOSITORY` or `GITHUB_REPOSITORY`, so a build made in this repository's CI reads this repository's releases, and a local build has no feed and does not update.

## For the owner to confirm

Choices made so the app shows no T3 mark. Each is easy to change:

- **"Wrapper Connect"** for T3 Connect. The feature is switched off, so the name only shows if a string leaks.
- **"Rose"** for the "T3 Chat" theme label, after its colour and its sibling themes (Grove, Ocean, Ember, Iris).
- **Updates are off until Wrapper publishes releases.** `darknightdesigner/wrapper-run` has no releases, so pointing the release repository there turns three things off rather than repointing them: `t3 update`, setting up an SSH remote (it downloads the `t3` archive from releases and now fails with "Could not download"), and the mobile app's release check. That is the intended trade: none of them can install T3's build.
- **The mobile app buttons** in Settings > About open `wrapper.run/mobile`, as the welcome page does. They opened T3 Code's App Store and Google Play listings.
- **The privacy link.** It opens `docs/user/telemetry.md` in this repository because Wrapper has no policy page. That page is upstream's text: it describes T3 Code's telemetry, which this fork ships switched off. It needs a real Wrapper policy, or the link and the "usage data Wrapper collects" copy beside it should go.
- **Publisher "Wrapper" and homepage `wrapper.run`** in the packaged desktop app, matching `run.wrapper.desktop.metainfo.xml`.
- **Copied links open `app.wrapper.run`**, the hosted origin `packages/shared/src/providerAuthReturnUrl.ts` already trusts. Nightly builds, which upstream sends to `nightly.app.t3.codes`, use the same origin, because Wrapper has no nightly app.
- **Triage files issues on `darknightdesigner/wrapper-run`**, where issues are switched off, so filing fails until they are switched on. It also clones that repository and reads its `.github/triage/PLAYBOOK.md`. Triage first fetches `.github/triage/PLAYBOOK.md` from this repository's `main` and follows it when it differs from its own copy, so the corrected playbook only takes effect once it reaches `main`.
- **The model manifest** the server refreshes is read from this repository's `main`, not T3's.
- **Commits the server makes for GitHub stack rebases** use the same author address as its other commits, `t3code@users.noreply.github.com`, instead of `noreply@t3.codes`.
- **No install script.** Where the server suggested T3's install script (`apps/server/src/cli/install.ts`, `apps/server/src/cloud/servicePreflight.ts`), it now names only the desktop app or the version to install.

## Accepted exceptions

These still show T3 to a person on purpose. Each needs something only the owner can provide:

| Exception                                                                                                                                                                                                                                                                                                                   | Unblocked by                                                                        |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| **GitHub App sign-in** opens T3's own GitHub App (`packages/source-control-github/src/shared/definition.ts`), which the server is tied to, with T3's icon (`T3AppIcon.tsx`) beside it.                                                                                                                                      | Registering a Wrapper GitHub App, then pointing the definition at it.               |
| **`npx t3` commands and the `t3` binary name** (`npx t3 triage`, `sudo npx t3 browser setup`, `t3@<version>` in update and service messages). `npx t3 triage` runs T3's own package, so it files on T3's repository; the in-app triage files on this one.                                                                   | Publishing a Wrapper npm package and binary.                                        |
| **App icons, favicon and splash art** in `assets/`, `apps/web/public`, `T3AppIcon.tsx`, the T3 glyph `T3Wordmark.tsx` draws in chat rows, and the wordmark drawn in the DMG backgrounds (their text is renamed).                                                                                                            | The owner supplying Wrapper art.                                                    |
| **"T3" naming things whose identifier is still `t3`**: the `~/.t3` home folder ("T3 home"), `t3.json`, branch prefix examples, version strings such as `0.2.2-t3.4`, diagnostics process names, and the GNOME extension's id `snap-shot@t3.codes`. Renaming the word while the folder or file keeps its name would mislead. | Renaming the identifiers themselves, which needs a migration for existing installs. |

## Beyond the finish line

The guard's finish line is T3's three product names and links to T3's sites and repository. These are outside it and still say T3:

- **"T3" on its own** in prose such as "T3 can" or "the T3 team". Many of those mean the `t3` identifiers above, so they need reading one by one rather than a table row.
- **Docs the app links to.** The FAQ, workflows, troubleshooting and telemetry pages open in this repository, where they are upstream's text.
- **The server's package manifest**, which the bundle inlines whole for its version, still names T3's repository in a field nothing shows.
- **Translator notes.** GT keeps each message's `context` in the bundle, and some name T3 Code. Translators read them; the app never shows them.

## Left as upstream has it

- Internal identifiers: `@t3tools/*`, `t3code:` storage keys, `T3CODE_*` variables, the `t3` command, theme ids, lint rule names, the `t3.json` schema id.
- "T3 Chat" inside the Connect account-linking flow, which is switched off. It is T3's own product, so renaming it would be false.
- Licence and attribution text.

## The guard

[`scripts/lib/wrapper-brand.test.ts`](../../scripts/lib/wrapper-brand.test.ts) enforces the finish line: no T3 product name ("T3 Code", "T3 Connect", "T3 Chat") and no link to T3's sites (`t3.codes`, `t3.chat`, `t3.tools`, `t3.gg`), repository, GitHub App or store listings in what the web app, desktop app, local server and `t3` command ship. It renames their source (each app's own, the GNOME extension, `apps/server/src` and every workspace package, less test-only files) and every catalog, then fails on any of those patterns. It knows only those patterns, so a new kind of T3 link needs a new pattern. It runs in Wrapper CI. After an upstream merge it fails when upstream adds a link to a T3 site the table does not cover: decide where that link should go, then add a table row or a hand edit. It does not check what the packaging script writes or the artwork. Its allow-list holds T3 Chat in the switched-off Connect flow, the `t3.json` schema id with the link in its description, and the GitHub App exception, and should stay that short.
