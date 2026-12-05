export type PortRiskLevel = "low" | "medium" | "high" | "skip";

export type PortRecommendedAction = "port-pr" | "review-pr" | "skip";

export interface UpstreamCommit {
  readonly sha: string;
  readonly subject: string;
  readonly author?: string;
  readonly authoredAt?: string;
  readonly url?: string;
  readonly files: ReadonlyArray<string>;
  readonly cleanApply?: boolean;
}

export interface CommitClassification {
  readonly risk: PortRiskLevel;
  readonly recommendedAction: PortRecommendedAction;
  readonly touchesProvider: boolean;
  readonly matchedRules: ReadonlyArray<string>;
  readonly reasons: ReadonlyArray<string>;
}

export interface ClassifiedCommit extends UpstreamCommit {
  readonly classification: CommitClassification;
}

export interface PortRunReport {
  readonly upstreamRepo: string;
  readonly upstreamBranch: string;
  readonly baseSha: string;
  readonly headSha: string;
  readonly generatedAt: string;
  readonly totalAvailable?: number;
  readonly truncated?: boolean;
  readonly commits: ReadonlyArray<ClassifiedCommit>;
}

interface PathRule {
  readonly id: string;
  readonly reason: string;
  readonly matches: (filePath: string) => boolean;
}

const normalizePath = (filePath: string) => filePath.replaceAll("\\", "/").replace(/^\.\//, "");

const PROVIDER_PATTERNS: ReadonlyArray<(p: string) => boolean> = [
  (p) => p.startsWith("apps/server/src/provider/"),
  (p) => p.startsWith("apps/server/src/orchestration-v2/Adapters/"),
  (p) => p.startsWith("packages/provider-core/"),
  (p) => p.startsWith("packages/provider-acp/"),
  (p) => p.startsWith("packages/provider-acp-registry/"),
  (p) => p.startsWith("packages/provider-testing/"),
  (p) => p.startsWith("packages/effect-acp/"),
  (p) => p.startsWith("packages/effect-codex-app-server/"),
];

const MEDIUM_RISK_RULES: ReadonlyArray<PathRule> = [
  {
    id: "medium-risk:generated-protocol-schema",
    reason: "Touches generated protocol schemas or schema generators; review separately",
    matches: (p) =>
      /(^|\/)_generated\//.test(p) || /^packages\/effect-(acp|codex-app-server)\/scripts\//.test(p),
  },
];

const HIGH_RISK_RULES: ReadonlyArray<PathRule> = [
  {
    id: "high-risk:auth",
    reason: "Touches authentication, sign-in, desktop identity, or relay auth",
    matches: (p) =>
      /(^|\/)(auth|clerk|workos)(\/|$)/i.test(p) ||
      /(Auth|Clerk|Workos|WorkOS|DesktopAppIdentity|DesktopDeepLinks)/.test(p) ||
      p.startsWith("apps/relay/") ||
      p.startsWith("infra/relay/"),
  },
  {
    id: "high-risk:permissions",
    reason: "Touches permissions, authorization, approvals, or runtime mode policy",
    matches: (p) =>
      /(^|\/)(policy|authorization)(\/|$)/i.test(p) ||
      /(permission|approval|RuntimeMode|ManagedPolicy|managedPolicy|DispatchModeLimit)/i.test(p),
  },
  {
    id: "high-risk:orchestration",
    reason: "Touches server orchestration core",
    matches: (p) => p.startsWith("apps/server/src/orchestration-v2/"),
  },
  {
    id: "high-risk:contracts",
    reason: "Touches shared RPC/schema contracts",
    matches: (p) => p.startsWith("packages/contracts/"),
  },
  {
    id: "high-risk:database",
    reason: "Touches persistence, SQLite schema, or migrations",
    matches: (p) =>
      p.startsWith("apps/server/src/persistence/") ||
      /(^|\/)Migrations\//.test(p) ||
      p.endsWith(".sql"),
  },
  {
    id: "high-risk:build-release",
    reason: "Touches root manifests, lockfile, release scripts, or CI workflows",
    matches: (p) =>
      p === "package.json" ||
      p === "pnpm-lock.yaml" ||
      p.startsWith("scripts/build-desktop-artifact") ||
      p.startsWith(".github/workflows/"),
  },
];

const SKIP_RULES: ReadonlyArray<PathRule> = [
  {
    id: "skip:ui-design-system",
    reason: "Touches Wrapper-owned UI SDK primitives, styles, branding, or web shell",
    matches: (p) =>
      p.startsWith("apps/web/src/components/ui/") ||
      p === "apps/web/src/index.css" ||
      p === "apps/web/src/branding.ts" ||
      p.startsWith("apps/web/src/cloud/") ||
      p.startsWith("apps/web/src/components/auth/") ||
      p === "apps/web/vite.config.ts",
  },
  {
    id: "skip:non-fork-surfaces",
    reason: "Touches marketing, mobile, upstream-only docs, or port agent metadata",
    matches: (p) =>
      p.startsWith("apps/marketing/") ||
      p.startsWith("apps/mobile/") ||
      p.startsWith("apps/mobile-nitro/") ||
      p.startsWith("apps/docs/") ||
      p.startsWith("docs/upstream-ports/") ||
      p.startsWith(".agents/skills/upstream-t3-port/"),
  },
  {
    id: "skip:unsupported-provider",
    reason: "Touches an upstream provider package not supported by Wrapper",
    matches: (p) =>
      p.startsWith("packages/provider-opencode/") ||
      p.startsWith("packages/provider-pi/") ||
      p.startsWith("packages/provider-cursor/") ||
      p.startsWith("packages/provider-muse/") ||
      p.startsWith("packages/provider-kiro/") ||
      p.startsWith("packages/provider-fx/"),
  },
  {
    id: "skip:web-screens",
    reason: "Touches web UI screens (stopped pulling upstream UI screens per ADR-0053)",
    matches: (p) => p.startsWith("apps/web/"),
  },
];

export function isProviderPath(filePath: string): boolean {
  const normalized = normalizePath(filePath);
  return PROVIDER_PATTERNS.some((predicate) => predicate(normalized));
}

/** Deterministic risk classifier per ADR-0053; mixed provider + UI commits promote to high risk. */
export function classifyPaths(files: ReadonlyArray<string>): CommitClassification {
  const normalized = files.map(normalizePath).filter((p) => p.length > 0);
  if (normalized.length === 0) {
    return {
      risk: "skip",
      recommendedAction: "skip",
      touchesProvider: false,
      matchedRules: ["skip:empty"],
      reasons: ["Commit touches no files"],
    };
  }

  const matchedRuleIds = new Set<string>();
  const reasons = new Set<string>();

  const touchesProvider = normalized.some(isProviderPath);
  let hasHighRisk = false;
  let hasMediumRisk = false;
  let hasSkipped = false;
  let hasNonProviderNonSkip = false;

  for (const filePath of normalized) {
    let matchedHigh = false;
    for (const rule of HIGH_RISK_RULES) {
      if (rule.matches(filePath)) {
        matchedHigh = true;
        hasHighRisk = true;
        matchedRuleIds.add(rule.id);
        reasons.add(rule.reason);
      }
    }
    if (matchedHigh) continue;

    let matchedSkip = false;
    for (const rule of SKIP_RULES) {
      if (rule.matches(filePath)) {
        matchedSkip = true;
        hasSkipped = true;
        matchedRuleIds.add(rule.id);
        reasons.add(rule.reason);
        break;
      }
    }
    if (matchedSkip) continue;

    for (const rule of MEDIUM_RISK_RULES) {
      if (rule.matches(filePath)) {
        hasMediumRisk = true;
        matchedRuleIds.add(rule.id);
        reasons.add(rule.reason);
      }
    }

    if (!isProviderPath(filePath)) {
      hasNonProviderNonSkip = true;
    }
  }

  if (hasHighRisk) {
    return {
      risk: "high",
      recommendedAction: touchesProvider ? "review-pr" : "skip",
      touchesProvider,
      matchedRules: [...matchedRuleIds],
      reasons: [...reasons],
    };
  }

  if (touchesProvider && hasSkipped) {
    matchedRuleIds.add("high-risk:mixed-provider-and-ui");
    reasons.add("Touches both provider runtime and skipped UI/surface paths; needs manual split");
    return {
      risk: "high",
      recommendedAction: "review-pr",
      touchesProvider: true,
      matchedRules: [...matchedRuleIds],
      reasons: [...reasons],
    };
  }

  if (touchesProvider && !hasNonProviderNonSkip && !hasMediumRisk) {
    matchedRuleIds.add("low-risk:provider-only");
    reasons.add("Scoped strictly to supported provider runtime / provider-core");
    return {
      risk: "low",
      recommendedAction: "port-pr",
      touchesProvider: true,
      matchedRules: [...matchedRuleIds],
      reasons: [...reasons],
    };
  }

  if (touchesProvider && hasMediumRisk && !hasNonProviderNonSkip) {
    return {
      risk: "medium",
      recommendedAction: "review-pr",
      touchesProvider: true,
      matchedRules: [...matchedRuleIds],
      reasons: [...reasons],
    };
  }

  if (hasSkipped && !hasNonProviderNonSkip && !touchesProvider) {
    return {
      risk: "skip",
      recommendedAction: "skip",
      touchesProvider: false,
      matchedRules: [...matchedRuleIds],
      reasons: [...reasons],
    };
  }

  matchedRuleIds.add(
    touchesProvider ? "medium-risk:provider-plus-server" : "medium-risk:general-server-or-shared",
  );
  reasons.add(
    touchesProvider
      ? "Touches provider code alongside other non-high-risk server/shared files"
      : "Touches server, desktop, or shared files outside provider-only and high-risk paths",
  );
  return {
    risk: "medium",
    recommendedAction: touchesProvider ? "review-pr" : "skip",
    touchesProvider,
    matchedRules: [...matchedRuleIds],
    reasons: [...reasons],
  };
}

export function classifyCommit(commit: UpstreamCommit): ClassifiedCommit {
  return {
    ...commit,
    classification: classifyPaths(commit.files),
  };
}

export function formatPortReportMarkdown(report: PortRunReport): string {
  const portCandidates = report.commits.filter(
    (c) => c.classification.recommendedAction === "port-pr",
  );
  const reviewCandidates = report.commits.filter(
    (c) => c.classification.recommendedAction === "review-pr",
  );
  const skipped = report.commits.filter((c) => c.classification.recommendedAction === "skip");

  const lines: string[] = [
    `# Upstream T3 Port Scan (${report.generatedAt.slice(0, 10)})`,
    "",
    `- Upstream: \`${report.upstreamRepo}@${report.upstreamBranch}\``,
    `- Range: \`${report.baseSha.slice(0, 9)}..${report.headSha.slice(0, 9)}\``,
    `- Total commits scanned: **${report.commits.length}**${
      report.truncated && report.totalAvailable !== undefined
        ? ` (truncated: ${report.totalAvailable} available; re-run with higher \`--max\` or advance in batches)`
        : ""
    }`,
    `- Low-risk provider port candidates (\`port-pr\`): **${portCandidates.length}**`,
    `- Provider-adjacent review candidates (\`review-pr\`): **${reviewCandidates.length}**`,
    `- Skipped (\`skip\`): **${skipped.length}**`,
    "",
  ];

  const renderSection = (title: string, items: ReadonlyArray<ClassifiedCommit>) => {
    lines.push(`## ${title}`, "");
    if (items.length === 0) {
      lines.push("_None._", "");
      return;
    }
    for (const item of items) {
      const shaLink = item.url
        ? `[\`${item.sha.slice(0, 9)}\`](${item.url})`
        : `\`${item.sha.slice(0, 9)}\``;
      const reasonText = item.classification.reasons.join("; ");
      const applyTag =
        item.cleanApply === undefined ? "" : item.cleanApply ? " [clean apply]" : " [conflicts]";
      lines.push(
        `- ${shaLink} (${item.classification.risk})${applyTag}: ${item.subject} | ${reasonText} (${item.files.length} files)`,
      );
    }
    lines.push("");
  };

  renderSection("Port Candidates (Low-Risk Provider Fixes)", portCandidates);
  renderSection("Review Candidates (High/Medium Risk Touching Provider)", reviewCandidates);
  renderSection("Skipped Commits", skipped);

  return lines.join("\n");
}
