// @effect-diagnostics nodeBuiltinImport:off - Reads the sources the apps bundle straight from disk.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { expect, it } from "vite-plus/test";

import { rebrand, rebrandCatalog } from "./wrapper-brand.ts";

const REPO_ROOT = NodePath.resolve(import.meta.dirname, "../..");
// What the web and desktop apps bundle: their own source and the workspace packages they import.
const SHIPPED_SOURCES = [
  "apps/web/index.html",
  "apps/web/src",
  "apps/desktop/src",
  "packages/client-runtime/src",
  "packages/contracts/src",
  "packages/provider-core/src",
  "packages/shared/src",
  "packages/ssh/src",
  "packages/tailscale/src",
];
// Copied into the web build as written, so the bundler never renames them.
const SHIPPED_AS_WRITTEN = ["apps/web/public"];
const CATALOG_DIRECTORIES = [
  "apps/web/src/i18n/translations",
  "apps/desktop/src/i18n/translations",
];
const T3_MARK = /T3\s+(?:Code|Connect|Chat)|t3\.(?:codes|chat|tools|gg)|pingdotgg/g;

// T3 marks the bundles may still hold. Each entry says where and why; keep the list short.
const ALLOWED: ReadonlyArray<{ readonly file: RegExp; readonly mark: RegExp }> = [
  // T3 Chat is T3's own product, named only where the switched-off Connect flow links an account.
  {
    file: /(?:components\/(?:clerk|cloud)\/|cloud\/managedRelayState\.ts|\/relay\/|\/relay\.ts|\/translations\/)/,
    mark: /^(?:T3\s+Chat|t3\.chat)$/,
  },
  // File format and extension identifiers, not links the app opens.
  { file: /contracts\/src\/t3ProjectFile\.ts$/, mark: /^t3\.codes$/ },
];

const sourceFiles = (path: string): ReadonlyArray<string> =>
  NodeFS.statSync(path).isDirectory()
    ? NodeFS.readdirSync(path).flatMap((child) => sourceFiles(NodePath.join(path, child)))
    : /\.(?:[cm]?[jt]sx?|html|webmanifest)$/.test(path) &&
        !/\.test\.|[\\/]translations[\\/]/.test(path)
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
  expect(marksLeftIn(SHIPPED_SOURCES, rebrand)).toEqual([]);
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
