// The determinism contract. These tests are the reason DOPPLER's score
// cannot wobble between runs on the same topic the way v1 scores did.
import { describe, it, expect } from "vitest";
import { computeMetrics, q5, median, signAgreement } from "../lib/metrics";
import type { NodeResult, Repo, Paper, Discussion, TrendData } from "../lib/types";

const YR = new Date().getFullYear();

const repo = (stars: number, pushedDaysAgo: number): Repo => ({
  name: "r", full_name: "o/r", description: "desc", stars, language: "TS",
  url: "", topics: ["a", "b"], updated: "", pushed_days_ago: pushedDaysAgo,
});
const paper = (year: number): Paper => ({ title: "p", authors: [], year, abstract: "", url: "", category: "cs" });
const disc = (score: number, comments: number): Discussion => ({ title: "d", source: "HN", url: "", score, comments, snippet: "" });

function fixture(over: Partial<Record<string, Partial<NodeResult>>> = {}): Record<string, NodeResult> {
  const trendData: TrendData = {
    trajectory: "rising", note: "", hot_tools: ["x"], companies: ["y"], launches: ["z"],
    measured: { hn_series: [10, 12, 18, 25], hn_slope: 0.4, paper_recent: 40, paper_prior: 20, fresh_repo_count: 900 },
  };
  const base: Record<string, NodeResult> = {
    context:   { id: "context",   ok: true, duration_ms: 100, count: 1, data: { title: "", summary: "", url: "" } },
    papers:    { id: "papers",    ok: true, duration_ms: 200, count: 2, data: [paper(YR), paper(YR - 2)] },
    code:      { id: "code",      ok: true, duration_ms: 300, count: 2, data: [repo(50_000, 10), repo(1_200, 18)] },
    tutorials: { id: "tutorials", ok: true, duration_ms: 150, count: 1, data: [] },
    community: { id: "community", ok: true, duration_ms: 250, count: 2, data: [disc(300, 50), disc(120, 10)] },
    trends:    { id: "trends",    ok: true, duration_ms: 400, count: 3, data: trendData },
  };
  for (const [k, v] of Object.entries(over)) base[k] = { ...base[k], ...v } as NodeResult;
  return base;
}

describe("determinism", () => {
  it("identical inputs produce identical metrics, run after run", () => {
    const a = computeMetrics(fixture());
    const b = computeMetrics(fixture());
    expect(a).toEqual(b);
  });

  it("typical API jitter (stars drift, a few upvotes) does not move the score", () => {
    const stable = computeMetrics(fixture({
      community: { data: [disc(300, 50), disc(150, 10)] },
    }));
    const jittered = computeMetrics(fixture({
      code:      { data: [repo(50_400, 11), repo(1_215, 18)] },   // +400 stars, +1 day
      community: { data: [disc(306, 51), disc(151, 10)] },        // a few upvotes
    }));
    expect(jittered.field_velocity).toBe(stable.field_velocity);
    expect(jittered.breakdown).toEqual(stable.breakdown);
  });

  it("worst case — jitter on a grid boundary — moves velocity by ≤ 1 point", () => {
    // engagement 540 vs 549 straddles the 72.5 grid line: the heat factor
    // steps 70 → 75 (one grid notch). The provable bound: one factor crossing
    // shifts velocity by at most 5 × weight ≤ 1 point. v1 had no bound at all.
    const stable   = computeMetrics(fixture({ community: { data: [disc(300, 50), disc(120, 10)] } }));
    const boundary = computeMetrics(fixture({ community: { data: [disc(306, 51), disc(121, 10)] } }));
    expect(Math.abs(boundary.field_velocity - stable.field_velocity)).toBeLessThanOrEqual(1);
  });

  it("every factor value sits on the 5-point grid", () => {
    const m = computeMetrics(fixture());
    for (const f of m.breakdown) expect(f.value % 5).toBe(0);
  });
});

describe("renormalization (no fabricated defaults)", () => {
  it("a dead source is excluded — weights renormalize to ~1, score stays in range", () => {
    const m = computeMetrics(fixture({ trends: { ok: false, count: 0, data: undefined } }));
    const labels = m.breakdown.map((f) => f.label).join(" ");
    expect(labels).not.toMatch(/acceleration|trajectory|Launch/i);
    const wSum = m.breakdown.reduce((a, f) => a + f.weight, 0);
    expect(wSum).toBeGreaterThan(0.97);
    expect(wSum).toBeLessThan(1.03);
    expect(m.field_velocity).toBeGreaterThanOrEqual(0);
    expect(m.field_velocity).toBeLessThanOrEqual(100);
  });

  it("losing a source lowers confidence, never raises it", () => {
    const full = computeMetrics(fixture());
    const degraded = computeMetrics(fixture({ trends: { ok: false, count: 0, data: undefined } }));
    expect(degraded.confidence).toBeLessThan(full.confidence);
  });

  it("all sources dead → velocity 0, nothing invented", () => {
    const m = computeMetrics(fixture({
      context: { ok: false, data: undefined }, papers: { ok: false, data: undefined },
      code: { ok: false, data: undefined }, tutorials: { ok: false, data: undefined },
      community: { ok: false, data: undefined }, trends: { ok: false, data: undefined },
    }));
    expect(m.field_velocity).toBe(0);
    expect(m.breakdown).toHaveLength(0);
  });
});

describe("helpers", () => {
  it("q5 snaps to the grid and clamps", () => {
    expect(q5(72.4)).toBe(70);
    expect(q5(73)).toBe(75);
    expect(q5(-4)).toBe(0);
    expect(q5(104)).toBe(100);
  });

  it("median is rank-robust", () => {
    expect(median([10, 40])).toBe(25);
    expect(median([1, 2, 1000])).toBe(2);
    expect(median([])).toBe(0);
  });

  it("signAgreement: corroborated > single witness > contradicted", () => {
    expect(signAgreement(75, 70)).toBe(100);  // both rising
    expect(signAgreement(75, null)).toBe(60); // one witness
    expect(signAgreement(75, 25)).toBe(25);   // they disagree
  });
});
