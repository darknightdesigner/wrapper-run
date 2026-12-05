// @effect-diagnostics nodeBuiltinImport:off globalFetch:off globalDate:off - Standalone CI scanner that runs with plain Node without installing dependencies.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import {
  classifyCommit,
  formatPortReportMarkdown,
  type PortRunReport,
  type UpstreamCommit,
} from "./classifier.ts";

interface PortState {
  readonly upstreamRepo: string;
  readonly upstreamBranch: string;
  readonly lastReviewedSha: string;
  readonly updatedAt: string;
}

interface CliOptions {
  readonly format: "markdown" | "json";
  readonly baseSha?: string;
  readonly headRef?: string;
  readonly maxCommits: number;
  readonly recordLog: boolean;
}

const REPO_ROOT = NodePath.resolve(import.meta.dirname, "../..");
const STATE_PATH = NodePath.join(REPO_ROOT, "docs/upstream-ports/state.json");
const LOG_PATH = NodePath.join(REPO_ROOT, "docs/upstream-ports/log.jsonl");
const RUNS_DIR = NodePath.join(REPO_ROOT, "docs/upstream-ports/runs");

function parseArgs(argv: ReadonlyArray<string>): CliOptions {
  let format: "markdown" | "json" = "markdown";
  let baseSha: string | undefined;
  let headRef: string | undefined;
  let maxCommits = 500;
  let recordLog = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--json") {
      format = "json";
    } else if (arg === "--markdown") {
      format = "markdown";
    } else if (arg === "--record-log") {
      recordLog = true;
    } else if (arg === "--base" && argv[i + 1]) {
      baseSha = argv[++i];
    } else if (arg === "--head" && argv[i + 1]) {
      headRef = argv[++i];
    } else if (arg === "--max" && argv[i + 1]) {
      const parsed = Number(argv[++i]);
      if (Number.isInteger(parsed) && parsed > 0) {
        maxCommits = parsed;
      }
    }
  }

  return {
    format,
    ...(baseSha ? { baseSha } : {}),
    ...(headRef ? { headRef } : {}),
    maxCommits,
    recordLog,
  };
}

function readState(): PortState {
  return JSON.parse(NodeFS.readFileSync(STATE_PATH, "utf8")) as PortState;
}

async function fetchJson<T>(url: string): Promise<T> {
  const token = process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN;
  const response = await fetch(url, {
    headers: {
      Accept: "application/vnd.github+json",
      "User-Agent": "wrapper-run-upstream-t3-port",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
  if (!response.ok) {
    throw new Error(`GitHub API ${response.status} for ${url}: ${await response.text()}`);
  }
  return (await response.json()) as T;
}

interface FetchedCommits {
  readonly headSha: string;
  readonly commits: ReadonlyArray<UpstreamCommit>;
  readonly totalAvailable: number;
  readonly truncated: boolean;
  readonly localGit: boolean;
}

function checkCleanApply(sha: string): boolean | undefined {
  const result = NodeChildProcess.spawnSync(
    "git",
    ["merge-tree", "--write-tree", "--merge-base", `${sha}^`, "HEAD", sha],
    { cwd: REPO_ROOT, encoding: "utf8", timeout: 10_000 },
  );
  if (result.error || result.status === null) return undefined;
  return result.status === 0;
}

function tryFetchViaLocalGit(
  upstreamBranch: string,
  baseSha: string,
  headRef: string,
  maxCommits: number,
): FetchedCommits | null {
  try {
    const remotes = NodeChildProcess.execFileSync("git", ["remote"], {
      cwd: REPO_ROOT,
      encoding: "utf8",
    })
      .trim()
      .split("\n");
    if (!remotes.includes("upstream")) return null;
    NodeChildProcess.execFileSync("git", ["fetch", "--quiet", "upstream", upstreamBranch], {
      cwd: REPO_ROOT,
      stdio: "ignore",
      timeout: 30_000,
    });
    const resolvedHeadRef = headRef === upstreamBranch ? `upstream/${upstreamBranch}` : headRef;
    const targetHeadSha = NodeChildProcess.execFileSync("git", ["rev-parse", resolvedHeadRef], {
      cwd: REPO_ROOT,
      encoding: "utf8",
    }).trim();
    const logRaw = NodeChildProcess.execFileSync(
      "git",
      ["log", "--reverse", "--format=%H%x1f%s%x1f%an%x1f%aI", `${baseSha}..${targetHeadSha}`],
      { cwd: REPO_ROOT, encoding: "utf8" },
    ).trim();
    if (!logRaw) {
      return { headSha: baseSha, commits: [], totalAvailable: 0, truncated: false, localGit: true };
    }
    const allLines = logRaw.split("\n");
    const totalAvailable = allLines.length;
    const lines = allLines.slice(0, maxCommits);
    const commits: UpstreamCommit[] = [];
    for (const line of lines) {
      const [sha, subject, author, authoredAt] = line.split("\x1f");
      if (!sha) continue;
      const filesRaw = NodeChildProcess.execFileSync(
        "git",
        ["diff-tree", "--no-commit-id", "--name-only", "-r", "-m", "--first-parent", sha],
        { cwd: REPO_ROOT, encoding: "utf8" },
      ).trim();
      const files = filesRaw ? filesRaw.split("\n").filter(Boolean) : [];
      commits.push({
        sha,
        subject: subject ?? "",
        ...(author ? { author } : {}),
        ...(authoredAt ? { authoredAt } : {}),
        files,
      });
    }
    const headSha = commits.at(-1)?.sha ?? baseSha;
    return {
      headSha,
      commits,
      totalAvailable,
      truncated: commits.length < totalAvailable,
      localGit: true,
    };
  } catch {
    return null;
  }
}

async function fetchViaGitHubApi(
  upstreamRepo: string,
  baseSha: string,
  headRef: string,
  maxCommits: number,
): Promise<FetchedCommits> {
  const compare = await fetchJson<{
    readonly total_commits?: number;
    readonly commits: ReadonlyArray<{
      readonly sha: string;
      readonly html_url: string;
      readonly commit: {
        readonly message: string;
        readonly author?: { readonly name?: string; readonly date?: string };
      };
    }>;
  }>(
    `https://api.github.com/repos/${upstreamRepo}/compare/${encodeURIComponent(baseSha)}...${encodeURIComponent(headRef)}`,
  );

  const totalAvailable = compare.total_commits ?? compare.commits.length;
  const selected = compare.commits.slice(0, maxCommits);
  const headSha = selected.at(-1)?.sha ?? baseSha;
  const commits: UpstreamCommit[] = [];

  for (const entry of selected) {
    const detail = await fetchJson<{
      readonly files?: ReadonlyArray<{ readonly filename: string }>;
    }>(`https://api.github.com/repos/${upstreamRepo}/commits/${entry.sha}`);
    const subject = entry.commit.message.split("\n")[0] ?? "";
    const author = entry.commit.author?.name;
    const authoredAt = entry.commit.author?.date;
    commits.push({
      sha: entry.sha,
      subject,
      url: entry.html_url,
      ...(author ? { author } : {}),
      ...(authoredAt ? { authoredAt } : {}),
      files: (detail.files ?? []).map((f) => f.filename),
    });
  }

  return {
    headSha,
    commits,
    totalAvailable,
    truncated: commits.length < totalAvailable,
    localGit: false,
  };
}

function recordRun(report: PortRunReport, markdown: string) {
  NodeFS.mkdirSync(RUNS_DIR, { recursive: true });
  const dateStamp = report.generatedAt.slice(0, 10);
  NodeFS.writeFileSync(NodePath.join(RUNS_DIR, `${dateStamp}.md`), markdown, "utf8");

  const logEntry = {
    generatedAt: report.generatedAt,
    upstreamRepo: report.upstreamRepo,
    upstreamBranch: report.upstreamBranch,
    baseSha: report.baseSha,
    headSha: report.headSha,
    totalCommits: report.commits.length,
    ...(report.totalAvailable !== undefined ? { totalAvailable: report.totalAvailable } : {}),
    ...(report.truncated !== undefined ? { truncated: report.truncated } : {}),
    portCandidates: report.commits
      .filter((c) => c.classification.recommendedAction === "port-pr")
      .map((c) => ({
        sha: c.sha,
        subject: c.subject,
        risk: c.classification.risk,
        ...(c.cleanApply !== undefined ? { cleanApply: c.cleanApply } : {}),
      })),
    reviewCandidates: report.commits
      .filter((c) => c.classification.recommendedAction === "review-pr")
      .map((c) => ({
        sha: c.sha,
        subject: c.subject,
        risk: c.classification.risk,
        reasons: c.classification.reasons,
        ...(c.cleanApply !== undefined ? { cleanApply: c.cleanApply } : {}),
      })),
    skippedCount: report.commits.filter((c) => c.classification.recommendedAction === "skip")
      .length,
  };
  NodeFS.appendFileSync(LOG_PATH, `${JSON.stringify(logEntry)}\n`, "utf8");

  const nextState: PortState = {
    upstreamRepo: report.upstreamRepo,
    upstreamBranch: report.upstreamBranch,
    lastReviewedSha: report.headSha,
    updatedAt: report.generatedAt,
  };
  NodeFS.writeFileSync(STATE_PATH, `${JSON.stringify(nextState, null, 2)}\n`, "utf8");
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const state = readState();
  const baseSha = options.baseSha ?? state.lastReviewedSha;
  const headRef = options.headRef ?? state.upstreamBranch;

  const fetched =
    tryFetchViaLocalGit(state.upstreamBranch, baseSha, headRef, options.maxCommits) ??
    (await fetchViaGitHubApi(state.upstreamRepo, baseSha, headRef, options.maxCommits));

  const classifiedCommits = fetched.commits.map((commit) => {
    const classified = classifyCommit({
      ...commit,
      url: commit.url ?? `https://github.com/${state.upstreamRepo}/commit/${commit.sha}`,
    });
    if (!fetched.localGit || classified.classification.recommendedAction === "skip") {
      return classified;
    }
    const cleanApply = checkCleanApply(classified.sha);
    return cleanApply === undefined ? classified : { ...classified, cleanApply };
  });

  const report: PortRunReport = {
    upstreamRepo: state.upstreamRepo,
    upstreamBranch: state.upstreamBranch,
    baseSha,
    headSha: fetched.headSha,
    generatedAt: new Date().toISOString(),
    totalAvailable: fetched.totalAvailable,
    truncated: fetched.truncated,
    commits: classifiedCommits,
  };

  const markdown = formatPortReportMarkdown(report);
  if (options.recordLog) {
    recordRun(report, markdown);
  }

  process.stdout.write(
    options.format === "json" ? `${JSON.stringify(report, null, 2)}\n` : markdown,
  );
}

await main();
