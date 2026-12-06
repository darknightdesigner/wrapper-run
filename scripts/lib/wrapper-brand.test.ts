// @effect-diagnostics nodeBuiltinImport:off - Reads the sources the apps bundle straight from disk.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { expect, it } from "vite-plus/test";

import { rebrandCatalog, rebrandModule, TRANSLATOR_NOTE } from "./wrapper-brand.ts";

const REPO_ROOT = NodePath.resolve(import.meta.dirname, "../..");
// What the web and desktop apps can bundle: their own source and every workspace package, less
// the packages' `src/server` halves, which only the server loads and the rename does not reach.
const SHIPPED_SOURCES = [
  "apps/web/index.html",
  "apps/web/src",
  "apps/desktop/src",
  "apps/desktop/gnome-extension",
  ...NodeFS.readdirSync(NodePath.join(REPO_ROOT, "packages")).map((name) => `packages/${name}/src`),
];
// Copied into the web build as written, so the bundler never renames them.
const SHIPPED_AS_WRITTEN = ["apps/web/public"];
const CATALOG_DIRECTORIES = [
  "apps/web/src/i18n/translations",
  "apps/desktop/src/i18n/translations",
];
// T3's product names, sites, repository, GitHub App and store listings.
const T3_MARK =
  /T3(?:\s+|-|%20)(?:Code|Connect|Chat)|t3\.(?:codes|chat|tools|gg)|pingdotgg|github\.com\/apps\/t3|(?:apps\.apple|play\.google)\.com/g;

// T3 marks the bundles may still hold. Each entry says where and why; keep the list short.
const ALLOWED: ReadonlyArray<{ readonly file: RegExp; readonly mark: RegExp }> = [
  // T3 Chat is T3's own product, named only where the switched-off Connect flow links an account.
  {
    file: /(?:components\/(?:clerk|cloud)\/|cloud\/managedRelayState\.ts|\/relay\/|\/relay\.ts|\/translations\/)/,
    mark: /^(?:T3(?:\s+|-|%20)Chat|t3\.chat)$/,
  },
  // The t3.json schema id and the link in its description: a file format's identity, written into
  // the schema that editors read, not a link the app opens.
  { file: /contracts\/src\/t3ProjectFile\.ts$/, mark: /^t3\.codes$/ },
  // Open decision: GitHub App sign-in installs T3's own GitHub App, which the server is tied to.
  { file: /source-control-github\/src\/shared\/definition\.ts$/, mark: /^github\.com\/apps\/t3$/ },
  // Open decision: copied thread and pairing links still use T3's hosted app. The origin is a
  // contract with the server, the mobile apps and their universal links, so it cannot be renamed
  // in the client bundles alone. See docs/upstream-ports/wrapper-brand.md.
  { file: /shared\/src\/connectAuth\.ts$/, mark: /^t3\.codes$/ },
];

const sourceFiles = (path: string): ReadonlyArray<string> =>
  NodeFS.statSync(path).isDirectory()
    ? NodeFS.readdirSync(path).flatMap((child) => sourceFiles(NodePath.join(path, child)))
    : /\.(?:[cm]?[jt]sx?|html|webmanifest)$/.test(path) &&
        !/\.test\.|[\\/]translations[\\/]|[\\/]src[\\/]server[\\/]/.test(path)
      ? [path]
      : [];

const unexpectedMarks = (file: string, text: string): ReadonlyArray<string> =>
  text
    .split("\n")
    .flatMap((line, index) =>
      (line.match(T3_MARK) ?? [])
        .filter(
          (mark) => !ALLOWED.some((allowed) => allowed.file.test(file) && allowed.mark.test(mark)),
        )
        .map((mark) => `${file}:${index + 1}: ${mark}`),
    );

const marksLeftIn = (roots: ReadonlyArray<string>, shipped: (text: string) => string) =>
  roots.flatMap((root) =>
    sourceFiles(NodePath.join(REPO_ROOT, root)).flatMap((path) =>
      unexpectedMarks(
        NodePath.relative(REPO_ROOT, path).replaceAll("\\", "/"),
        shipped(NodeFS.readFileSync(path, "utf8")),
      ),
    ),
  );

it("leaves no T3 product name or link in what the web and desktop apps ship", () => {
  const shipped = (source: string) => rebrandModule(source).replace(TRANSLATOR_NOTE, "");
  expect(marksLeftIn(SHIPPED_SOURCES, shipped)).toEqual([]);
  expect(marksLeftIn(SHIPPED_AS_WRITTEN, (text) => text)).toEqual([]);
});

it("renames the product in every translation without losing an entry", () => {
  for (const directory of CATALOG_DIRECTORIES) {
    const read = (name: string): Record<string, unknown> =>
      JSON.parse(NodeFS.readFileSync(NodePath.join(REPO_ROOT, directory, name), "utf8"));
    const english = read("en.json");

    for (const name of NodeFS.readdirSync(NodePath.join(REPO_ROOT, directory))) {
      const catalog = read(name);
      const renamed = rebrandCatalog(catalog, english);

      expect(Object.keys(renamed)).toHaveLength(Object.keys(catalog).length);
      expect(unexpectedMarks(`${directory}/${name}`, JSON.stringify(renamed))).toEqual([]);
    }
  }
});
