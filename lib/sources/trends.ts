// THE DOPPLER INSTRUMENT — measures how fast a field is moving from the
// signals it emits. Replaces the old credit-based trend layer with real,
// free, keyless measurements taken in parallel:
//
//   trajectory    ← HN Algolia story counts across four 6-month windows (slope)
//   acceleration  ← arXiv submittedDate counts: last 6 months vs the 6 before
//   hot tools     ← GitHub repos *created in the last 12 months*, ranked by stars
//   companies     ← names from real "Launch HN: X (YC …)" posts
//   launches      ← names from real "Show HN" posts
//
// Window edges snap to UTC midnight, so the same topic measured on the same
// day yields identical numbers — determinism by construction. Every probe is
// optional: a dead API degrades the measurement, it never fabricates one.

import type { TrendData, Trajectory, MeasuredShift } from "../types";
import type { SourceAdapter, SourceContext } from "./index";

const UA = { "User-Agent": "DOPPLER/1.0 (field-velocity instrument)" };
const DAY_MS = 86_400_000;
const WINDOW_DAYS = 183; // ~6 months
const PROBE_TIMEOUT_MS = 12_000;

// ── time helpers — quantized to UTC midnight for day-stable results ────────
function utcMidnightMs(daysAgo: number): number {
  const now = new Date();
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - daysAgo * DAY_MS;
}
const toSec = (ms: number) => Math.floor(ms / 1000);
const toArxivStamp = (ms: number) => {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}0000`;
};
const toIsoDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);

// ── probes — each hits one free public API ─────────────────────────────────

/** Count of HN stories matching topic inside [from, to) — Algolia nbHits. */
async function hnWindowCount(topic: string, fromMs: number, toMs: number): Promise<number> {
  const url =
    `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(topic)}` +
    `&tags=story&hitsPerPage=0&numericFilters=created_at_i>=${toSec(fromMs)},created_at_i<${toSec(toMs)}`;
  const res = await fetch(url, { headers: UA, cache: "no-store", signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`HN ${res.status}`);
  const j = (await res.json()) as { nbHits?: number };
  return j.nbHits ?? 0;
}

/** Count of arXiv submissions for topic inside [from, to) — totalResults only. */
async function arxivWindowCount(topic: string, fromMs: number, toMs: number): Promise<number> {
  // Phrase-quote the topic — unquoted multi-word topics leak into a near-
  // unfiltered query (arXiv binds only the first word to the all: field).
  const phrase = `"${topic.replace(/"/g, "")}"`;
  const q = encodeURIComponent(`all:${phrase} AND submittedDate:[${toArxivStamp(fromMs)} TO ${toArxivStamp(toMs)}]`);
  // max_results=1 — arXiv 500s on max_results=0; we only read totalResults
  const url = `https://export.arxiv.org/api/query?search_query=${q}&start=0&max_results=1`;
  const res = await fetch(url, { headers: UA, cache: "no-store", signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`arXiv ${res.status}`);
  const xml = await res.text();
  const m = xml.match(/<opensearch:totalResults[^>]*>(\d+)</);
  if (!m) throw new Error("arXiv count parse failed");
  return parseInt(m[1], 10);
}

/** GitHub repos created in the last 12 months — the genuinely-new tooling. */
async function freshRepos(topic: string): Promise<{ names: string[]; total: number }> {
  const since = toIsoDate(utcMidnightMs(365));
  const q = encodeURIComponent(`${topic} created:>${since}`);
  const url = `https://api.github.com/search/repositories?q=${q}&sort=stars&order=desc&per_page=6`;
  const res = await fetch(url, {
    headers: { Accept: "application/vnd.github+json", ...UA },
    cache: "no-store", signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`GitHub ${res.status}`);
  const j = (await res.json()) as { total_count?: number; items?: { name: string; stargazers_count: number }[] };
  return {
    names: (j.items ?? []).filter((r) => r.stargazers_count >= 5).slice(0, 5).map((r) => r.name),
    total: j.total_count ?? 0,
  };
}

/** Real YC companies — extracted from actual "Launch HN: X (YC W25)" posts. */
async function launchHNCompanies(topic: string): Promise<string[]> {
  const url =
    `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(`Launch HN ${topic}`)}` +
    `&tags=story&hitsPerPage=10`;
  const res = await fetch(url, { headers: UA, cache: "no-store", signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`HN ${res.status}`);
  const j = (await res.json()) as { hits?: { title?: string }[] };
  return extractYCCompanies((j.hits ?? []).map((h) => h.title ?? ""));
}

/** Real launches — actual "Show HN" posts for the topic. */
async function showHNLaunches(topic: string): Promise<string[]> {
  const url =
    `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(topic)}` +
    `&tags=show_hn&hitsPerPage=10`;
  const res = await fetch(url, { headers: UA, cache: "no-store", signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`HN ${res.status}`);
  const j = (await res.json()) as { hits?: { title?: string }[] };
  return extractShowHNNames((j.hits ?? []).map((h) => h.title ?? ""));
}

// ── extraction — pure, exported for tests ───────────────────────────────────

export function extractYCCompanies(titles: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of titles) {
    const m = t.match(/Launch HN:\s*([^(]+?)\s*\(YC\s+[WSF]\d+\)/i);
    if (!m) continue;
    const name = m[1].replace(/\s*[–—-].*$/, "").trim();
    if (name && name.length < 40 && !seen.has(name.toLowerCase())) {
      out.push(name); seen.add(name.toLowerCase());
    }
  }
  return out.slice(0, 4);
}

export function extractShowHNNames(titles: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of titles) {
    const m = t.match(/^Show HN:\s*(.+)$/i);
    if (!m) continue;
    const name = m[1].split(/\s+[–—-]\s+|:\s+|,\s+/)[0].trim();
    if (name && name.length >= 2 && name.length < 42 && !seen.has(name.toLowerCase())) {
      out.push(name); seen.add(name.toLowerCase());
    }
  }
  return out.slice(0, 4);
}

/** Normalized least-squares slope of a count series, -1 … +1.
 *  Scale-invariant: dividing by the mean makes "10→20" and "1000→2000" equal. */
export function normalizedSlope(series: number[]): number {
  const n = series.length;
  if (n < 2) return 0;
  const mean = series.reduce((a, b) => a + b, 0) / n;
  if (mean <= 0) return 0;
  const xMid = (n - 1) / 2;
  let num = 0, den = 0;
  for (let i = 0; i < n; i++) { num += (i - xMid) * (series[i] - mean); den += (i - xMid) ** 2; }
  const slopePerWindow = num / den;            // counts per window
  return Math.max(-1, Math.min(1, slopePerWindow / mean));
}

/** log2 publication ratio, clamped to -1 … +1 (2x growth saturates at +1). */
export function accelSignal(recent: number, prior: number): number {
  return Math.max(-1, Math.min(1, Math.log2((recent + 1) / (prior + 1))));
}

/** Combine available motion signals into a trajectory. Deterministic thresholds. */
export function decideTrajectory(hnSlope: number | undefined, paperAccel: number | undefined): Trajectory {
  const parts: { v: number; w: number }[] = [];
  if (hnSlope !== undefined)    parts.push({ v: hnSlope,    w: 0.6 });
  if (paperAccel !== undefined) parts.push({ v: paperAccel, w: 0.4 });
  if (!parts.length) return "stable";
  const wSum = parts.reduce((a, p) => a + p.w, 0);
  const signal = parts.reduce((a, p) => a + p.v * p.w, 0) / wSum;
  if (signal >= 0.18)  return "rising";
  if (signal <= -0.18) return "declining";
  return "stable";
}

// ── the instrument ──────────────────────────────────────────────────────────

async function measure({ topic }: SourceContext): Promise<{ data: TrendData; count: number }> {
  // Four HN windows (24 months), two arXiv windows (12 months), one GitHub
  // fresh-repo sweep, two HN extraction probes — all parallel, all optional.
  const winEdges = [4, 3, 2, 1, 0].map((k) => utcMidnightMs(k * WINDOW_DAYS));
  const probes = await Promise.allSettled([
    Promise.all([0, 1, 2, 3].map((i) => hnWindowCount(topic, winEdges[i], winEdges[i + 1]))),
    arxivWindowCount(topic, utcMidnightMs(WINDOW_DAYS), utcMidnightMs(0)),
    arxivWindowCount(topic, utcMidnightMs(WINDOW_DAYS * 2), utcMidnightMs(WINDOW_DAYS)),
    freshRepos(topic),
    launchHNCompanies(topic),
    showHNLaunches(topic),
  ] as const);

  const [hnSeriesP, paperRecentP, paperPriorP, freshP, ycP, showP] = probes;

  const measured: MeasuredShift = {};
  if (hnSeriesP.status === "fulfilled") {
    measured.hn_series = hnSeriesP.value as number[];
    measured.hn_slope  = normalizedSlope(measured.hn_series);
  }
  if (paperRecentP.status === "fulfilled" && paperPriorP.status === "fulfilled") {
    measured.paper_recent = paperRecentP.value as number;
    measured.paper_prior  = paperPriorP.value as number;
  }
  const fresh = freshP.status === "fulfilled" ? freshP.value as { names: string[]; total: number } : undefined;
  if (fresh) measured.fresh_repo_count = fresh.total;

  const anyMotionSignal = measured.hn_slope !== undefined || measured.paper_recent !== undefined;
  if (!anyMotionSignal && !fresh) throw new Error("velocity instrument unreachable — all probes failed");

  const paperAccel = measured.paper_recent !== undefined
    ? accelSignal(measured.paper_recent, measured.paper_prior ?? 0)
    : undefined;
  const trajectory = decideTrajectory(measured.hn_slope, paperAccel);

  const hot_tools = fresh?.names ?? [];
  const companies = ycP.status  === "fulfilled" ? ycP.value  as string[] : [];
  const launches  = showP.status === "fulfilled" ? showP.value as string[] : [];

  const note = buildNote(topic, trajectory, measured);
  const count = hot_tools.length + companies.length + launches.length + (measured.hn_series ? 1 : 0);

  return { data: { trajectory, note, hot_tools, companies, launches, measured }, count: Math.max(count, 1) };
}

function buildNote(topic: string, trajectory: Trajectory, m: MeasuredShift): string {
  const bits: string[] = [];
  if (m.hn_series) {
    const last = m.hn_series[m.hn_series.length - 1], prev = m.hn_series[m.hn_series.length - 2];
    bits.push(`${last} HN stories in the last 6 months vs ${prev} before`);
  }
  if (m.paper_recent !== undefined) bits.push(`${m.paper_recent} arXiv submissions vs ${m.paper_prior} prior`);
  if (m.fresh_repo_count) bits.push(`${m.fresh_repo_count.toLocaleString()} repos created this year`);
  const evidence = bits.length ? ` Measured: ${bits.join(" · ")}.` : "";
  const verdict =
    trajectory === "rising"    ? `${topic} is measurably accelerating.` :
    trajectory === "declining" ? `${topic} signal output is measurably cooling.` :
                                 `${topic} is in steady production use — stable signal output.`;
  return verdict + evidence;
}

export const trendsAdapter: SourceAdapter = { id: "trends", run: measure };
