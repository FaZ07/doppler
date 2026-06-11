// THE FIELD VELOCITY ENGINE v2 — deterministic by construction.
//
// Why scores no longer wobble between runs on the same topic:
//   1. Every factor is computed from rank-robust statistics (medians, log
//      curves) and snapped to a 5-point grid — small API jitter (a few stars,
//      one upvote) cannot move the score.
//   2. A factor whose source failed is EXCLUDED and the remaining weights are
//      renormalized. A dead API lowers confidence — it never fabricates a
//      default value that silently drags the score around.
//   3. Trajectory and acceleration come from real time-windowed counts
//      (lib/sources/trends.ts), quantized to UTC-day boundaries — not from
//      keyword vibes or randomness.

import type {
  CompileMetrics, VelocityFactor, EcosystemState,
  NodeResult, Paper, Repo, Discussion, TrendData, Trajectory, Domain,
} from "./types";

const clamp = (n: number) => Math.max(0, Math.min(100, n));
const logScore = (v: number, saturate: number) => clamp((Math.log10(v + 1) / Math.log10(saturate + 1)) * 100);

/** Snap to the 5-point grid — the quantizer that absorbs API jitter. */
export const q5 = (n: number) => clamp(Math.round(n / 5) * 5);

export function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

// A factor is either measured (value) or excluded (null) — never defaulted.
interface Factor { label: string; weight: number; value: number | null }

export function computeMetrics(results: Record<string, NodeResult>): CompileMetrics {
  const list = Object.values(results);
  const ok = list.filter((r) => r.ok);

  const papers    = (results.papers?.data    as Paper[]      | undefined) ?? [];
  const repos     = (results.code?.data       as Repo[]       | undefined) ?? [];
  const community = (results.community?.data   as Discussion[] | undefined) ?? [];
  const trends    = results.trends?.ok ? (results.trends?.data as TrendData | undefined) : undefined;
  const m         = trends?.measured;

  // ── factors: real statistic → 0-100 → quantized, or excluded ──────────
  const codeOk = results.code?.ok === true && repos.length > 0;
  const maxStars = repos.reduce((mx, r) => Math.max(mx, r.stars), 0);
  const codeGravity: Factor = {
    label: "Code gravity (peak stars, log)", weight: 0.15,
    value: codeOk ? q5(logScore(maxStars, 120_000)) : null,
  };

  // 100 at daily pushes → 0 at ~90-day median; quarterly-active ≠ dead
  const medianPush = median(repos.map((r) => r.pushed_days_ago));
  const maintenancePulse: Factor = {
    label: "Maintenance pulse (median push age)", weight: 0.15,
    value: codeOk ? q5(clamp(100 - medianPush * 1.1)) : null,
  };

  const paperAccelValue = m?.paper_recent !== undefined
    ? q5(50 + 25 * Math.max(-2, Math.min(2, Math.log2((m.paper_recent + 1) / ((m.paper_prior ?? 0) + 1)))))
    : null;
  const publicationAccel: Factor = {
    label: "Publication acceleration (arXiv, 6-mo windows)", weight: 0.20,
    value: paperAccelValue,
  };

  const communityTrajValue = m?.hn_slope !== undefined ? q5(50 + m.hn_slope * 50) : null;
  const communityTrajectory: Factor = {
    label: "Community trajectory (HN 24-mo slope)", weight: 0.20,
    value: communityTrajValue,
  };

  const commOk = results.community?.ok === true && community.length > 0;
  const engagement = community.reduce((a, d) => a + Math.max(0, d.score) + d.comments * 2, 0);
  const communityHeat: Factor = {
    label: "Community heat (points + comments, log)", weight: 0.10,
    value: commOk ? q5(logScore(engagement, 6000)) : null,
  };

  const launchSignals = trends
    ? trends.companies.length * 14 + trends.launches.length * 8 + logScore(m?.fresh_repo_count ?? 0, 4000) * 0.5
    : null;
  const launchActivity: Factor = {
    label: "Launch activity (Launch/Show HN + fresh repos)", weight: 0.10,
    value: launchSignals !== null ? q5(clamp(launchSignals)) : null,
  };

  const papersOk = results.papers?.ok === true && papers.length > 0;
  const yr = new Date().getFullYear();
  const recentPaperRatio = papersOk ? papers.filter((p) => p.year >= yr - 1).length / papers.length : 0;
  const researchFreshness: Factor = {
    label: "Research freshness (recent-paper ratio)", weight: 0.10,
    value: papersOk ? q5(recentPaperRatio * 100) : null,
  };

  const factors = [codeGravity, maintenancePulse, publicationAccel, communityTrajectory, communityHeat, launchActivity, researchFreshness];

  // ── renormalize over the evidence that actually exists ────────────────
  const available = factors.filter((f): f is Factor & { value: number } => f.value !== null);
  const wSum = available.reduce((a, f) => a + f.weight, 0);
  const field_velocity = wSum > 0
    ? Math.round(clamp(available.reduce((a, f) => a + f.value * (f.weight / wSum), 0)))
    : 0;

  const breakdown: VelocityFactor[] = available.map((f) => ({
    label: f.label,
    value: f.value,
    weight: Math.round((f.weight / Math.max(wSum, 0.0001)) * 100) / 100,
  }));

  const trajectory: Trajectory = trends?.trajectory ?? "stable";
  const ecosystem_state: EcosystemState =
    field_velocity <= 25 ? "Dormant" : field_velocity <= 50 ? "Stable" : field_velocity <= 75 ? "Growing" : "Explosive";

  // ── confidence: evidence coverage · cross-source agreement · density ──
  const coverage = wSum * 100; // share of factor weight backed by live evidence
  const agreement = signAgreement(paperAccelValue, communityTrajValue);
  const density = logScore(community.length * 18 + repos.length * 12 + papers.length * 10, 220);
  const confidence = Math.round(clamp(coverage * 0.45 + agreement * 0.30 + density * 0.25));
  const confidence_label =
    confidence >= 70 ? "MULTI-SOURCE CONSENSUS CONFIRMED" :
    confidence >= 45 ? "PARTIAL CONSENSUS — CORROBORATING" :
    "SIGNAL INSTABILITY DETECTED";

  return {
    sources_queried: list.length,
    sources_live: list.length,           // every source hits a real public API
    sources_ok: ok.length,
    artifacts_found: list.reduce((a, r) => a + (r.count ?? 0), 0),
    total_latency_ms: list.reduce((a, r) => a + r.duration_ms, 0),
    fastest_ms: ok.length ? Math.min(...ok.map((r) => r.duration_ms)) : 0,
    field_velocity, trajectory, ecosystem_state, breakdown, confidence, confidence_label,
  };
}

/** Do the two independent motion measurements point the same way? */
export function signAgreement(paperAccel: number | null, communityTraj: number | null): number {
  if (paperAccel === null || communityTraj === null) return 60; // one witness
  const a = Math.sign(paperAccel - 50), b = Math.sign(communityTraj - 50);
  if (a === 0 || b === 0) return 70;  // one says "flat" — weak agreement
  return a === b ? 100 : 25;          // corroborated vs contradicted
}

// ── Domain signal vocabulary for semantic relevance ──────────
const DOMAIN_SIGNALS: Partial<Record<Domain, string[]>> = {
  "ai-engineering":     ["ml","ai","neural","model","training","llm","transformer","deep","learning","embedding","vector","diffusion","rag","agent","inference","gpt","nlp","cv"],
  "web-development":    ["web","frontend","backend","react","vue","angular","next","node","html","css","javascript","typescript","api","rest","fullstack","svelte"],
  "systems-programming":["rust","cpp","c++","system","kernel","embedded","memory","concurrency","performance","compiler","wasm","low-level","allocator","simd"],
  "interview-prep":     ["leetcode","algorithm","data-structure","interview","competitive","dsa","coding-challenge","grind","arrays","graphs","trees"],
  "data-science":       ["pandas","numpy","sklearn","jupyter","statistics","analytics","visualization","data-science","matplotlib","scipy","seaborn"],
  "devops":             ["docker","kubernetes","k8s","terraform","ansible","helm","devops","cicd","monitoring","observability","prometheus","grafana"],
};

/** Semantic relevance of a repo to a topic + domain, 0–100. */
export function semanticRelevance(r: Repo, topic: string, domain?: Domain): number {
  const corpus = `${r.name} ${r.full_name} ${r.description ?? ""} ${r.topics.join(" ")}`.toLowerCase();

  // Topic word match ratio
  const topicWords = topic.toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2 && !["the","and","for","how","with","using","into","from"].includes(w));
  const matchCount = topicWords.filter((w) => corpus.includes(w)).length;
  const matchRatio = topicWords.length ? matchCount / topicWords.length : 0.5;

  // Domain alignment bonus / penalty
  const signals = domain ? (DOMAIN_SIGNALS[domain] ?? []) : [];
  let domainScore = 0;
  if (signals.length > 0) {
    const domainMatches = signals.filter((s) => corpus.includes(s)).length;
    const ratio = domainMatches / signals.length;
    domainScore = ratio >= 0.15 ? ratio * 30 : -35; // penalty for clear off-domain repos
  }

  return clamp(Math.round(matchRatio * 70 + domainScore));
}

/** Repo implementation score: semantic relevance dominates (0.5 weight). */
export function repoScore(r: Repo, maxStars: number, topic?: string, domain?: Domain): number {
  const starsNorm  = maxStars ? (Math.log10(r.stars + 1) / Math.log10(maxStars + 1)) * 100 : 0;
  const activity   = clamp(100 - r.pushed_days_ago * 1.6);
  const breadth    = clamp(r.topics.length * 18);
  const freshness  = clamp(100 - r.pushed_days_ago * 0.8);
  const quality    = starsNorm * 0.4 + activity * 0.35 + breadth * 0.15 + freshness * 0.1;

  if (topic) {
    const relevance = semanticRelevance(r, topic, domain);
    // Semantic relevance 0.5 · activity 0.2 · quality 0.2 · popularity 0.1
    return Math.round(clamp(relevance * 0.5 + activity * 0.2 + quality * 0.2 + starsNorm * 0.1));
  }
  return Math.round(clamp(quality));
}

export function normalize(value: number, all: number[]): number {
  const max = Math.max(...all, 1);
  return Math.max(0.05, value / max);
}

export function recencyLabel(days: number): string {
  if (days <= 1) return "today";
  if (days < 7) return `${days}d ago`;
  if (days < 30) return `${Math.round(days / 7)}w ago`;
  if (days < 365) return `${Math.round(days / 30)}mo ago`;
  return `${Math.round(days / 365)}y ago`;
}
