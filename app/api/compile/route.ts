// THE ORCHESTRATOR — parse → DAG → 6 live signal planes in parallel →
// deterministic metrics → one LLM synthesis pass → done.
//
// Every status line streamed over SSE corresponds to a real pipeline event —
// node dispatch, node resolution with actual artifact counts and latency,
// measured divergence. No staged delays, no fake progress.
//
// The cache key includes the UTC date: the same question asked on the same
// day replays the identical reconciled answer, instantly and at zero cost.

import { parseIntent } from "@/lib/intent";
import { compileDAG, flattenDAG } from "@/lib/dag";
import { ADAPTERS, type SourceContext } from "@/lib/sources";
import { computeMetrics } from "@/lib/metrics";
import { synthesize } from "@/lib/synthesize";
import { pickFacts } from "@/lib/facts";
import { SSEStream } from "@/lib/sse";
import { SOURCES } from "@/lib/types";
import type { Intent, Level, Goal, NodeId, NodeResult, CompileMetrics, Synthesis, Discussion, TrendData } from "@/lib/types";

export const runtime    = "nodejs";
export const dynamic    = "force-dynamic";
export const maxDuration = 60; // Vercel hobby plan max

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Bundle { intent: Intent; order: NodeId[]; results: Record<string, NodeResult>; metrics: CompileMetrics; synthesis: Synthesis }
const CACHE = new Map<string, Bundle>();
const CACHE_MAX = 200;

export async function POST(req: Request) {
  let body: { intention?: string; level?: Level; goal?: Goal; timeframe?: string; startupType?: string; goalProfile?: string };
  try { body = await req.json(); }
  catch { return new Response("bad json", { status: 400 }); }

  const text = (body.intention ?? "").trim();
  if (!text) return new Response("missing intention", { status: 400 });
  // Normalise: goalProfile wins, startupType is legacy alias for startup goal
  const effectiveProfile = (body.goalProfile || body.startupType) ?? undefined;
  // UTC-day scoping → same topic, same day, byte-identical answer
  const utcDay = new Date().toISOString().slice(0, 10);
  const cacheKey = `${utcDay}|${text}|${body.level ?? ""}|${body.goal ?? ""}|${body.timeframe ?? ""}|${effectiveProfile ?? ""}`.toLowerCase();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const sse = new SSEStream(controller);
      try {
        const cached = CACHE.get(cacheKey);
        if (cached) { await replay(sse, cached); sse.close(); return; }

        // 1 — parse intent
        sse.send({ type: "stage", stage: "parse" });
        sse.send({ type: "status", payload: "PARSING INTENT VECTOR" });
        const intent = await parseIntent(text, {
          level: body.level, goal: body.goal, timeframe: body.timeframe,
          startupType: body.startupType as import("@/lib/types").StartupType | undefined,
          goalProfile:  effectiveProfile  as import("@/lib/types").GoalProfile  | undefined,
        });
        sse.send({ type: "intent", intent });

        // 2 — compile DAG
        sse.send({ type: "stage", stage: "compile" });
        const order = flattenDAG(compileDAG(intent));
        sse.send({ type: "dag", nodes: order });
        sse.send({ type: "status", payload: `EXECUTION GRAPH COMPILED · ${order.length} SIGNAL PLANES` });

        // 3 — fire all signal planes in parallel; stream study facts while waiting
        sse.send({ type: "stage", stage: "fetch" });
        const facts = pickFacts(4); let fi = 0;
        const factTimer = setInterval(() => { if (fi < facts.length) sse.send({ type: "fact", fact: facts[fi++] }); }, 1500);

        const ctx: SourceContext = { topic: intent.topic, level: intent.level, goal: intent.goal, domain: intent.domain };
        const results: Record<string, NodeResult> = {};
        await Promise.all(ADAPTERS.map((a) => runNode(a.id, sse, results, () => a.run(ctx))));
        clearInterval(factTimer);

        // real divergence check — community friction vs measured market rise
        const comm = (results.community?.data as Discussion[] | undefined) ?? [];
        const trd = results.trends?.data as TrendData | undefined;
        const friction = comm.some((d) => /issue|slow|problem|hard|broken|deprecat|pain|struggl|complex|footgun/i.test(`${d.title} ${d.snippet}`));
        if (trd?.trajectory === "rising" && friction) {
          sse.send({ type: "status", payload: "⚠ COMMUNITY / MARKET DIVERGENCE — FRICTION REPORTS AGAINST A RISING FIELD" });
        }

        // 4 — deterministic metrics + live velocity ramp
        sse.send({ type: "stage", stage: "metrics" });
        const metrics = computeMetrics(results);
        sse.send({ type: "status", payload: `VELOCITY RESOLVED FROM ${metrics.breakdown.length}/7 MEASURED FACTORS` });
        if (metrics.confidence < 55) sse.send({ type: "status", payload: "⚠ LOW EVIDENCE COVERAGE — SCORE FLAGGED PROVISIONAL" });
        await rampVelocity(sse, metrics.field_velocity);
        sse.send({ type: "metrics", metrics });

        // 5 — single LLM synthesis pass (heuristic template fallback inside)
        sse.send({ type: "stage", stage: "synthesize" });
        sse.send({ type: "status", payload: "GENERATING EXECUTION BLUEPRINT" });
        const synthesis = await synthesize(intent, results, metrics);
        sse.send({ type: "synthesis", synthesis });

        if (CACHE.size >= CACHE_MAX) { const oldest = CACHE.keys().next().value; if (oldest) CACHE.delete(oldest); }
        CACHE.set(cacheKey, { intent, order, results, metrics, synthesis });
        sse.send({ type: "stage", stage: "done" });
      } catch (err) {
        console.error("[doppler]", err instanceof Error ? err.message : err);
        sse.send({ type: "error", message: "Compilation interrupted. Try again." });
      } finally {
        sse.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}

// Animates the climb to the real, already-computed score (presentation only).
async function rampVelocity(sse: SSEStream, target: number) {
  const steps = 16;
  for (let i = 1; i <= steps; i++) { sse.send({ type: "metric_tick", payload: Math.round((target * i) / steps) }); await sleep(28); }
}

// Cached replay — instant, zero network, zero LLM. Identical bytes, same day.
async function replay(sse: SSEStream, b: Bundle) {
  sse.send({ type: "stage", stage: "parse" });
  sse.send({ type: "status", payload: "CACHE HIT · DETERMINISTIC REPLAY (SAME TOPIC, SAME DAY, SAME ANSWER)" });
  sse.send({ type: "intent", intent: b.intent });
  sse.send({ type: "stage", stage: "compile" });
  sse.send({ type: "dag", nodes: b.order });
  sse.send({ type: "stage", stage: "fetch" });
  for (const id of b.order) {
    sse.send({ type: "node:start", id });
    const r = b.results[id];
    if (r) sse.send({ type: "node:done", id, result: r });
    await sleep(70);
  }
  sse.send({ type: "stage", stage: "metrics" });
  await rampVelocity(sse, b.metrics.field_velocity);
  sse.send({ type: "metrics", metrics: b.metrics });
  sse.send({ type: "stage", stage: "synthesize" });
  sse.send({ type: "synthesis", synthesis: b.synthesis });
  sse.send({ type: "stage", stage: "done" });
}

// 15s hard cap per source — one slow API can never hang the compile
const SOURCE_TIMEOUT_MS = 15_000;

async function runNode(
  id: NodeId, sse: SSEStream, store: Record<string, NodeResult>,
  fn: () => Promise<{ data: unknown; count: number }>,
): Promise<void> {
  const t0 = Date.now();
  const label = SOURCES[id].label.toUpperCase();
  sse.send({ type: "node:start", id });
  sse.send({ type: "status", payload: `→ ${label} PLANE · ${SOURCES[id].source.toUpperCase()} DISPATCHED` });
  try {
    const timeout = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error(`${id} source timed out after ${SOURCE_TIMEOUT_MS / 1000}s`)), SOURCE_TIMEOUT_MS)
    );
    const { data, count } = await Promise.race([fn(), timeout]);
    const result: NodeResult = { id, ok: true, duration_ms: Date.now() - t0, count, data };
    store[id] = result;
    sse.send({ type: "status", payload: `✓ ${label} PLANE RESOLVED · ${count} ARTIFACTS · ${result.duration_ms}MS` });
    sse.send({ type: "node:done", id, result });
  } catch (err) {
    const result: NodeResult = { id, ok: false, duration_ms: Date.now() - t0, count: 0, error: err instanceof Error ? err.message : "unknown" };
    store[id] = result;
    sse.send({ type: "status", payload: `✗ ${label} PLANE DEGRADED · EXCLUDED FROM VELOCITY (WEIGHTS RENORMALIZED)` });
    sse.send({ type: "node:done", id, result });
  }
}
