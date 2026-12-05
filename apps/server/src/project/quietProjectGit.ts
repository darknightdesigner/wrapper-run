import * as NodeOS from "node:os";

import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import * as ProcessRunner from "../processRunner.ts";
import { unsetInheritedRepositoryEnv } from "../vcs/VcsProcess.ts";

export const DEFAULT_HEAVY_MEDIA_GITIGNORE = [
  "# Heavy media and render caches (ignored by default so undo snapshots and worktrees stay fast)",
  "",
  "# Video and cinema raw",
  "*.mp4",
  "*.mov",
  "*.mkv",
  "*.avi",
  "*.webm",
  "*.m4v",
  "*.wmv",
  "*.flv",
  "*.mts",
  "*.m2ts",
  "*.r3d",
  "*.braw",
  "*.mxf",
  "*.prores",
  "*.dv",
  "*.vob",
  "*.ogv",
  "*.3gp",
  "",
  "# Audio",
  "*.wav",
  "*.aiff",
  "*.aif",
  "*.flac",
  "*.mp3",
  "*.m4a",
  "*.ogg",
  "*.opus",
  "*.aac",
  "*.wma",
  "",
  "# Creative project files, render caches and large archives",
  "*.psd",
  "*.psb",
  "*.aep",
  "*.prproj",
  "*.drp",
  "*.fcpxml",
  "*.blend",
  "*.c4d",
  "*.dmg",
  "*.iso",
  "*.pkg",
  "*.zip",
  "*.tar.gz",
  "*.7z",
  "*.rar",
  "Adobe Premiere Pro Video Previews.prprev/",
  "Adobe Premiere Pro Auto-Save/",
  "CacheClip/",
  "Render Files/",
  "Transcoded Media/",
  "High Quality Media/",
  "Proxy Media/",
  "",
  "# OS metadata",
  ".DS_Store",
  "Thumbs.db",
  "",
].join("\n");

export type QuietGitInitResult =
  | {
      readonly status: "initialized";
      readonly createdGitignore: boolean;
      readonly initialCommitCreated: boolean;
    }
  | { readonly status: "existing-repo" }
  | {
      readonly status: "skipped";
      readonly reason:
        | "missing-directory"
        | "unsafe-root"
        | "contains-nested-repo"
        | "git-unavailable"
        | "init-failed";
    };

const isMissingIdentityError = (stderr: string) =>
  /identity unknown|tell me who you are|no (name|email) was given/i.test(stderr);

/**
 * Quietly initializes a plain project folder as a Git repository with a default heavy-media
 * `.gitignore` and baseline commit so undo snapshots and parallel worktrees work out of the box.
 * Existing Git repositories (including folders nested inside an ancestor repo) are left untouched.
 */
export const makeEnsureQuietGitRepository = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const processRunner = yield* ProcessRunner.ProcessRunner;
  const platform = yield* HostProcess.Platform;
  const env = unsetInheritedRepositoryEnv(process.env, platform);

  const realPath = (target: string) => fileSystem.realPath(target).pipe(Effect.option);

  const resolveUnsafeRoots = Effect.gen(function* () {
    const candidates = [NodeOS.homedir(), NodeOS.tmpdir()];
    const roots = new Set<string>();
    for (const candidate of candidates) {
      if (!candidate) continue;
      roots.add(path.resolve(candidate));
      const resolved = yield* realPath(candidate);
      if (resolved._tag === "Some") roots.add(resolved.value);
    }
    return roots;
  });

  const unsafeRoots = yield* resolveUnsafeRoots;

  const runGit = (cwd: string, args: ReadonlyArray<string>, timeout = 15_000) =>
    processRunner.run({
      command: "git",
      args: ["-C", cwd, ...args],
      env,
      timeout,
      timeoutBehavior: "timedOutResult",
    });

  return Effect.fn("ProjectService.ensureQuietGitRepository")(function* (
    workspaceRoot: string,
  ): Effect.fn.Return<QuietGitInitResult> {
    const stat = yield* fileSystem.stat(workspaceRoot).pipe(Effect.orElseSucceed(() => undefined));
    if (stat === undefined || stat.type !== "Directory") {
      return { status: "skipped", reason: "missing-directory" };
    }

    const resolvedOption = yield* realPath(workspaceRoot);
    const resolvedRoot =
      resolvedOption._tag === "Some" ? resolvedOption.value : path.resolve(workspaceRoot);
    if (path.parse(resolvedRoot).root === resolvedRoot || unsafeRoots.has(resolvedRoot)) {
      return { status: "skipped", reason: "unsafe-root" };
    }

    const dotGitExists = yield* fileSystem
      .exists(path.join(resolvedRoot, ".git"))
      .pipe(Effect.orElseSucceed(() => false));
    if (dotGitExists) {
      return { status: "existing-repo" };
    }

    const insideRepo = yield* runGit(resolvedRoot, ["rev-parse", "--show-toplevel"], 5_000).pipe(
      Effect.map((result) =>
        result.code === 0 && !result.timedOut ? ("existing" as const) : ("plain" as const),
      ),
      Effect.orElseSucceed(() => "unavailable" as const),
    );
    if (insideRepo === "unavailable") {
      return { status: "skipped", reason: "git-unavailable" };
    }
    if (insideRepo === "existing") {
      return { status: "existing-repo" };
    }

    const entries = yield* fileSystem
      .readDirectory(resolvedRoot)
      .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
    for (const entry of entries) {
      if (entry.startsWith(".") || entry === "node_modules") continue;
      const childGit = yield* fileSystem
        .exists(path.join(resolvedRoot, entry, ".git"))
        .pipe(Effect.orElseSucceed(() => false));
      if (childGit) {
        return { status: "skipped", reason: "contains-nested-repo" };
      }
    }

    const defaultBranch = yield* runGit(
      resolvedRoot,
      ["config", "--get", "init.defaultBranch"],
      5_000,
    ).pipe(
      Effect.map((result) =>
        result.code === 0 && !result.timedOut && result.stdout.trim().length > 0
          ? result.stdout.trim()
          : "main",
      ),
      Effect.orElseSucceed(() => "main"),
    );

    const initialized = yield* runGit(
      resolvedRoot,
      ["init", "--quiet", `--initial-branch=${defaultBranch}`],
      10_000,
    ).pipe(
      Effect.map((result) => result.code === 0 && !result.timedOut),
      Effect.orElseSucceed(() => false),
    );
    if (!initialized) {
      yield* Effect.logWarning("Quiet git init failed for project folder", {
        workspaceRoot: resolvedRoot,
      });
      return { status: "skipped", reason: "init-failed" };
    }

    const gitignorePath = path.join(resolvedRoot, ".gitignore");
    const hasGitignore = yield* fileSystem
      .exists(gitignorePath)
      .pipe(Effect.orElseSucceed(() => true));
    let createdGitignore = false;
    if (!hasGitignore) {
      createdGitignore = yield* fileSystem
        .writeFileString(gitignorePath, DEFAULT_HEAVY_MEDIA_GITIGNORE)
        .pipe(
          Effect.as(true),
          Effect.orElseSucceed(() => false),
        );
    }

    const staged = yield* runGit(
      resolvedRoot,
      ["-c", "core.safecrlf=false", "add", "-A"],
      15_000,
    ).pipe(
      Effect.map((result) => result.code === 0 && !result.timedOut),
      Effect.orElseSucceed(() => false),
    );
    if (!staged) {
      return { status: "initialized", createdGitignore, initialCommitCreated: false };
    }

    const commitArgs = [
      "commit",
      "--quiet",
      "--allow-empty",
      "--no-verify",
      "--no-gpg-sign",
      "--message",
      "Initial commit",
    ];
    const firstCommit = yield* runGit(resolvedRoot, commitArgs, 15_000).pipe(
      Effect.orElseSucceed(() => undefined),
    );
    if (firstCommit !== undefined && firstCommit.code === 0 && !firstCommit.timedOut) {
      return { status: "initialized", createdGitignore, initialCommitCreated: true };
    }

    if (firstCommit !== undefined && isMissingIdentityError(firstCommit.stderr)) {
      const fallbackCommit = yield* runGit(
        resolvedRoot,
        ["-c", "user.name=Wrapper", "-c", "user.email=wrapper@local", ...commitArgs],
        15_000,
      ).pipe(Effect.orElseSucceed(() => undefined));
      if (fallbackCommit !== undefined && fallbackCommit.code === 0 && !fallbackCommit.timedOut) {
        return { status: "initialized", createdGitignore, initialCommitCreated: true };
      }
    }

    return { status: "initialized", createdGitignore, initialCommitCreated: false };
  });
});
