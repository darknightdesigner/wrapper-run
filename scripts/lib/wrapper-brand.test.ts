// @effect-diagnostics nodeBuiltinImport:off - Reads the sources the apps bundle straight from disk.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { expect, it } from "vite-plus/test";

import {
  COMPARED_AS_WRITTEN,
  KEPT_AS_WRITTEN,
  rebrand,
  rebrandCatalog,
  rebrandModule,
} from "./wrapper-brand.ts";

const REPO_ROOT = NodePath.resolve(import.meta.dirname, "../..");
// What the web app, desktop app, local server and `t3` command can bundle: their own source and
// every workspace package.
const SHIPPED_SOURCES = [
  "apps/web/index.html",
  "apps/web/src",
  "apps/desktop/src",
  "apps/desktop/gnome-extension",
  "apps/server/src",
  ...NodeFS.readdirSync(NodePath.join(REPO_ROOT, "packages")).map((name) => `packages/${name}/src`),
];
// Copied into the web build as written, so the bundler never renames them.
const SHIPPED_AS_WRITTEN = ["apps/web/public"];
// Packaging copies these through the plain table (scripts/build-desktop-artifact.ts), not a bundle.
const PACKAGED_WITH_REBRAND = ["apps/desktop/gnome-extension/metadata.json"];
const CATALOG_DIRECTORIES = [
  "apps/web/src/i18n/translations",
  "apps/desktop/src/i18n/translations",
];
// T3's product names, also where markup splits them (`<strong>T3</strong> Code`, `T3{" "}Code`) or
// the T3 glyph stands for "T3" (`<T3Wordmark />` then `<span>Code</span>`); its sites, repository,
// GitHub App and store listings.
const T3_MARK = new RegExp(
  [
    String.raw`T3(?:<[^>]*>|\{\s*["'\x60]\s*["'\x60]\s*\}|\s|-|%20)+(?:Code|Connect|Chat)`,
    String.raw`<T3Wordmark\b[^>]*\/>(?:<[^>]*>|\{[^{}]*\}|\s)*(?:Code|Connect|Chat)`,
    String.raw`t3\.(?:codes|chat|tools|gg)`,
    "pingdotgg",
    String.raw`github\.com\/apps\/t3`,
    String.raw`(?:apps\.apple|play\.google)\.com`,
  ].join("|"),
  "g",
);
const T3_CHAT = /^(?:T3[\s\S]*Chat|t3\.chat)$/;

const ALLOWED: ReadonlyArray<{ readonly file: RegExp; readonly mark: RegExp }> = [
  // T3 Chat is T3's own product, named only where the switched-off Connect flow links an account.
  // A translation may name it only where its English message does.
  {
    file: new RegExp(
      `^(?:${[
        "apps/web/src/cloud/managedRelayState.ts",
        "apps/web/src/components/cloud/TunnelUsage.tsx",
        "apps/web/src/components/clerk/T3ChatUserProfilePage.tsx",
        "apps/web/src/components/clerk/T3ConnectUserProfilePage.tsx",
        "apps/web/src/components/clerk/useT3ChatLink.ts",
        "packages/client-runtime/src/relay/errorPresentation.ts",
        "packages/client-runtime/src/relay/managedRelay.ts",
        "packages/client-runtime/src/relay/managedRelayState.ts",
        "packages/contracts/src/relay.ts",
      ]
        .map((file) => file.replaceAll(".", "\\."))
        .join("|")})$`,
    ),
    mark: T3_CHAT,
  },
  // The t3.json schema id and the link in its description: a file format's identity, written into
  // the schema that editors read, not a link the app opens.
  { file: /contracts\/src\/t3ProjectFile\.ts$/, mark: /^t3\.codes$/ },
  // The GNOME extension's uuid, which GNOME keys its install and enabled state by.
  { file: /gnome-extension\/metadata\.json$/, mark: /^t3\.codes$/ },
  // Exception: GitHub App sign-in installs T3's own GitHub App until Wrapper registers its own.
  { file: /source-control-github\/src\/shared\/definition\.ts$/, mark: /^github\.com\/apps\/t3$/ },
];

const sourceFiles = (path: string): ReadonlyArray<string> =>
  NodeFS.statSync(path).isDirectory()
    ? NodeFS.readdirSync(path).flatMap((child) => sourceFiles(NodePath.join(path, child)))
    : /\.(?:[cm]?[jt]sx?|html|webmanifest)$/.test(path) &&
        !/\.test\.|\.testkit\.|\.fixture\.|[\\/](?:testkit|testUtils|translations)[\\/]/.test(path)
      ? [path]
      : [];

const marksIn = (text: string) => [...text.matchAll(T3_MARK)];

const unexpectedMarks = (file: string, text: string): ReadonlyArray<string> =>
  marksIn(text)
    .filter(
      ([mark]) => !ALLOWED.some((allowed) => allowed.file.test(file) && allowed.mark.test(mark)),
    )
    .map(({ 0: mark, index }) => `${file}:${text.slice(0, index).split("\n").length}: ${mark}`);

const marksLeftIn = (roots: ReadonlyArray<string>, shipped: (text: string) => string) =>
  roots.flatMap((root) =>
    sourceFiles(NodePath.join(REPO_ROOT, root)).flatMap((path) =>
      unexpectedMarks(
        NodePath.relative(REPO_ROOT, path).replaceAll("\\", "/"),
        shipped(NodeFS.readFileSync(path, "utf8")),
      ),
    ),
  );

it("leaves no T3 product name or link in what the apps, server and t3 command ship", () => {
  const shipped = (source: string) => rebrandModule(source).replace(KEPT_AS_WRITTEN, "");
  expect(marksLeftIn(SHIPPED_SOURCES, shipped)).toEqual([]);
  expect(marksLeftIn(SHIPPED_AS_WRITTEN, (text) => text)).toEqual([]);
  expect(
    PACKAGED_WITH_REBRAND.flatMap((file) =>
      unexpectedMarks(file, rebrand(NodeFS.readFileSync(NodePath.join(REPO_ROOT, file), "utf8"))),
    ),
  ).toEqual([]);
});

it("renames the product in every translation without losing an entry", () => {
  for (const directory of CATALOG_DIRECTORIES) {
    const read = (name: string): Record<string, unknown> =>
      JSON.parse(NodeFS.readFileSync(NodePath.join(REPO_ROOT, directory, name), "utf8"));
    const english = read("en.json");
    const renamedEnglish = rebrandCatalog(english, english);
    const namesT3Chat = (message: unknown) =>
      /\bt3(?:\s+|\.)chat\b/i.test(JSON.stringify(message) ?? "");

    for (const name of NodeFS.readdirSync(NodePath.join(REPO_ROOT, directory))) {
      const catalog = read(name);
      const renamed = rebrandCatalog(catalog, english);

      expect(Object.keys(renamed)).toHaveLength(Object.keys(catalog).length);
      const unexpected = Object.entries(renamed).flatMap(([key, message]) =>
        marksIn(JSON.stringify(message))
          .map(([mark]) => mark)
          .filter((mark) => !(T3_CHAT.test(mark) && namesT3Chat(renamedEnglish[key])))
          .map((mark) => `${directory}/${name} ${key}: ${mark}`),
      );
      expect(unexpected).toEqual([]);
    }
  }
});

// Shipped triage prompts fetch this playbook and follow it when it differs from their own copy.
it("leaves no T3 product name or link in the triage playbook the app fetches", () => {
  const playbook = NodeFS.readFileSync(
    NodePath.join(REPO_ROOT, ".github/triage/PLAYBOOK.md"),
    "utf8",
  );
  expect(unexpectedMarks(".github/triage/PLAYBOOK.md", playbook)).toEqual([]);
});

it("ships each value the app reads back exactly as upstream wrote it", () => {
  const sources = SHIPPED_SOURCES.flatMap((root) =>
    sourceFiles(NodePath.join(REPO_ROOT, root)),
  ).map((path) => NodeFS.readFileSync(path, "utf8"));
  for (const value of COMPARED_AS_WRITTEN) {
    const holders = sources.filter((source) => source.includes(value));
    expect(holders, value).not.toHaveLength(0);
    for (const source of holders) {
      expect(rebrandModule(source).split(value)).toHaveLength(source.split(value).length);
    }
  }
});

it("renames whole product names in visible text only", () => {
  expect(rebrand("T3 Codex, T3 Codes, T3 Connector")).toBe("T3 Codex, Wrappers, T3 Connector");
  expect(
    rebrandModule('<Header context="T3 Code" />; gt({ id: "hi", context: "names T3 Code" })`Hi`'),
  ).toBe('<Header context="Wrapper" />; gt({ id: "hi", context: "names T3 Code" })`Hi`');
});
