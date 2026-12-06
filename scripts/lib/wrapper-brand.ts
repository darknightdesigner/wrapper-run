// @effect-diagnostics nodeBuiltinImport:off - Bundler plugins run before an Effect runtime exists.

import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

// Source keeps upstream's copy and links so merges stay clean; the shipped app must not carry T3's
// marks or send people to T3's repository (TRADEMARK.md). See docs/upstream-ports/wrapper-brand.md.
const BRAND: ReadonlyArray<readonly [RegExp, string]> = [
  // Translations inflect and compound the name ("T3 Codes", "T3-Code-Server"); links encode its space.
  // The name must end there, so a longer word such as "T3 Codex" is not half renamed.
  [/\bT3(?:\s+|-|%20)Code(?=s?\b)/g, "Wrapper"],
  [/\bT3(\s+|-|%20)Connect(?=s?\b)/g, "Wrapper$1Connect"],
  [/\bpingdotgg\/t3code\b/g, "darknightdesigner/wrapper-run"],
  // Wrapper has one hosted app, so T3's stable and nightly origins both become it.
  [/\b(?:nightly\.)?app\.t3\.codes\b/g, "app.wrapper.run"],
];
// GT hashes a message together with its `context`, a note only translators read. Left as written,
// a message that does not itself name the product keeps the key its translations are stored under.
// Only GT's own notes match: a `context` key of `gt({ … })` or `msg({ … })`, or prop of `<T …>`.
const TRANSLATOR_NOTE =
  /(?:\b(?:gt|msg)\(\s*\{[^{}]*?\bcontext:|<T\s[^<>]*?\bcontext=)\s*(?:"[^"\n]*"|'[^'\n]*'|`[^`]*`)/;
// Text the app writes to disk and later reads back to recognise its own files. Renamed, files an
// earlier build wrote would look foreign, so each ships exactly as upstream wrote it.
export const COMPARED_AS_WRITTEN: ReadonlyArray<string> = [
  "Written by T3 Code: runs the desktop app's bundled t3 CLI.",
];
const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export const KEPT_AS_WRITTEN = new RegExp(
  [TRANSLATOR_NOTE.source, ...COMPARED_AS_WRITTEN.map(escapeRegExp)].join("|"),
  "g",
);

const CATALOG_FILE = /[\\/]i18n[\\/]translations[\\/][^\\/]+\.json$/;
const SOURCE_FILE = /\.[cm]?[jt]sx?$/;
const DEPENDENCY_FILE = /[\\/]node_modules[\\/]/;
const CATALOG_FORMATS = ["MESSAGE_TREE", "JSX"] as const;

type Catalog = Readonly<Record<string, unknown>>;

export function rebrand(text: string): string {
  return BRAND.reduce((renamed, [theirs, ours]) => renamed.replace(theirs, ours), text);
}

/** Renames the product in a module's source, leaving translator notes and compared text as written. */
export function rebrandModule(code: string): string {
  const kept = code.match(KEPT_AS_WRITTEN) ?? [];
  return code
    .split(KEPT_AS_WRITTEN)
    .map((rest, index) => rebrand(rest) + (kept[index] ?? ""))
    .join("");
}

const sortedKeys = (_key: string, value: unknown) =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
    : value;

interface JsxChild {
  readonly c?: unknown;
  readonly d?: { readonly b?: Readonly<Record<string, unknown>>; readonly t?: unknown };
  readonly k?: unknown;
  readonly v?: unknown;
}

// The part of a <T> tree GT hashes (generaltranslation's sanitizeJsxChildren).
function hashedJsx(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(hashedJsx);
  if (typeof node !== "object" || node === null) return node;
  const child: JsxChild = node;
  if (typeof child.v === "string") return { ...(child.k ? { k: child.k } : {}), v: child.v };
  const branches = child.d?.b;
  return {
    ...(child.c ? { c: hashedJsx(child.c) } : {}),
    ...(branches
      ? {
          b: Object.fromEntries(
            Object.entries(branches).map(([name, branch]) => [name, hashedJsx(branch)]),
          ),
        }
      : {}),
    ...(child.d?.t ? { t: child.d.t } : {}),
  };
}

// GT keys a catalog entry by this hash of its English message (generaltranslation's hashSource).
function catalogKey(message: unknown, dataFormat: (typeof CATALOG_FORMATS)[number]): string {
  const source = dataFormat === "JSX" ? hashedJsx(message) : message;
  return NodeCrypto.createHash("sha256")
    .update(JSON.stringify({ dataFormat, source }, sortedKeys))
    .digest("hex")
    .slice(0, 16);
}

/**
 * Renames the product in a catalog and moves each renamed entry to the key GT computes for the
 * renamed English message, so translations still resolve. Throws when an entry cannot be moved.
 */
export function rebrandCatalog(catalog: Catalog, english: Catalog): Catalog {
  return Object.fromEntries(
    Object.entries(catalog).map(([key, message]) => {
      const renamedMessage: unknown = JSON.parse(rebrand(JSON.stringify(message)));
      const source = JSON.stringify(english[key]);
      const renamedSource = source === undefined ? source : rebrand(source);
      if (source === undefined || renamedSource === source) return [key, renamedMessage];
      const dataFormat = CATALOG_FORMATS.find(
        (candidate) => catalogKey(english[key], candidate) === key,
      );
      if (dataFormat === undefined) {
        throw new Error(
          `Cannot rename the product in catalog entry ${key}: its key is not the plain hash of ${source}. Name the product through a variable in that message instead.`,
        );
      }
      return [catalogKey(JSON.parse(renamedSource), dataFormat), renamedMessage];
    }),
  );
}

/** Renames T3's products in first-party modules and translation catalogs as they are bundled. */
export function wrapperBrandPlugin() {
  return {
    name: "wrapper:brand",
    enforce: "pre" as const,
    transformIndexHtml: rebrand,
    transform: {
      // GT's compiler hashes each message in a `pre` transform. List this plugin before it, so it
      // hashes the renamed text, which is the key the catalogs are moved to.
      order: "pre" as const,
      handler(code: string, id: string) {
        const file = id.replace(/[?#].*$/, "");
        if (DEPENDENCY_FILE.test(file)) return undefined;
        if (CATALOG_FILE.test(file)) {
          const english = NodeFS.readFileSync(NodePath.join(NodePath.dirname(file), "en.json"));
          return {
            code: JSON.stringify(rebrandCatalog(JSON.parse(code), JSON.parse(english.toString()))),
            map: null,
          };
        }
        if (!SOURCE_FILE.test(file)) return undefined;
        const renamed = rebrandModule(code);
        return renamed === code ? undefined : { code: renamed, map: null };
      },
    },
  };
}
