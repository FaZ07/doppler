# ◇ DOPPLER — the field-velocity instrument for the live internet

> The Doppler effect: you can measure how fast something is moving
> purely from the signals it emits — without ever touching it.
>
> **DOPPLER does that to entire fields of technology.**

Say what you want to learn or build. DOPPLER fires **6 live sources across the
internet in parallel**, *measures* how fast the field is actually moving — real
time-windowed counts, real derivatives, not keyword vibes — and reconciles
everything into one ranked, executable plan, visualised as a cinematic 3D
reasoning graph that resolves node-by-node.

```
"Teach me RAG systems — I want to build a startup."
        ↓  ~10 seconds, fully autonomous
 Field Velocity 75/100 ▲ rising (measured) · 23 live artifacts
 → 4-phase roadmap · ranked repos · frontier papers · community truth · real launches
```

---

## Measured, not vibed

Most "trend scores" are an LLM's opinion. DOPPLER's Field Velocity is a
**physical measurement** taken from public time-series:

| Signal | Instrument | What is actually measured |
|---|---|---|
| Community trajectory | HN Algolia, 4 × 6-month windows | story counts → least-squares slope |
| Publication acceleration | arXiv `submittedDate` windows | submissions last 6 mo **vs** the 6 mo before |
| Fresh tooling | GitHub `created:>1y` search | repos born this year, ranked by stars |
| Real YC companies | actual `Launch HN: X (YC W25)` posts | extracted, never invented |
| Real launches | actual `Show HN` posts | extracted, never invented |

## Deterministic by construction

Run the same topic twice — get the same score. That's a design guarantee, not luck:

1. **Quantized factors** — every factor is computed from rank-robust statistics
   (medians, log curves) and snapped to a 5-point grid. A few stars or one
   upvote of API jitter cannot move the score.
2. **No fabricated defaults** — a source that fails is *excluded* and the
   remaining weights renormalize. A dead API lowers confidence; it never
   injects a made-up value that drags the score around.
3. **UTC-day windows** — all time windows snap to UTC midnight, and the cache
   is keyed by topic + day. Same question, same day, byte-identical answer.
4. **Tested** — the determinism contract is enforced by a unit-test suite
   (`npm test`): identical-input equality, jitter immunity, renormalization.

## The pipeline

```
POST /api/compile  (Server-Sent Events)
  parse      → Groq → typed Intent           (heuristic fallback — never breaks)
  compile    → DAG  → emit node list
  fetch      → 6 SourceAdapters in parallel (allSettled, 15s hard cap each)
               every status line = a real event: dispatch, artifacts, latency
  metrics    → deterministic Field Velocity + measured trajectory + confidence
  synthesize → Groq → roadmap + projects + insights   (template fallback)
  done
```

Every source is a uniform `SourceAdapter` — **adding a source is one file.**
One source failing never kills the compile; it just narrows the evidence.

## The 6 sources — all genuinely live, zero keys, zero credits

| Source | Provider | Signal it contributes |
|---|---|---|
| Context   | Wikipedia REST       | grounding summary |
| Research  | arXiv Atom API       | latest papers + submission acceleration |
| Code      | GitHub Search        | repos ranked by stars + semantic relevance |
| Tutorials | DEV.to API           | articles, reactions |
| Community | Hacker News + Reddit | discussions, upvotes, real opinions |
| Velocity  | HN · arXiv · GitHub  | measured trajectory, real YC launches, fresh tools |

The only key in the entire system is an **optional** free Groq key for intent
parsing and synthesis — and the app runs without it on deterministic heuristics.

## Honest by default

- No staged delays, no fake progress — every streamed status line corresponds
  to a real pipeline event with real artifact counts and real latency.
- No invented view counts, no synthetic company lists — if an extraction comes
  back empty, the section is empty.
- Cross-source **sign agreement** feeds confidence: when arXiv acceleration and
  HN trajectory point the same way, conviction rises; when they contradict,
  DOPPLER says so.

## Tech

Next.js 15 · React 19 · TypeScript · **raw Three.js** (FogExp2 abyss ·
`UnrealBloomPass` glow · LERP inertial camera) · Tailwind · Framer Motion ·
SSE · Groq (llama-3.3-70b) · Vitest. Zero paid infra.

## Run it

```bash
npm install
cp .env.example .env.local   # add your GROQ_API_KEY (optional)
npm run dev                  # → http://localhost:3000
npm test                     # determinism contract
```

## Design

Modern Urban Noir & Liquid Glass — obsidian `#050505`, cyan `#00FFFF` (active
logic), gold `#D4AF37` (resolved success). Hanken Grotesk + JetBrains Mono.
Plus study charm: sticky-note facts, notebook-ruled roadmap cards, hand-drawn
doodles. A place you'd want to sit and learn.

---

*DOPPLER is the second-generation rebuild of COMPILE — same thesis
(“the internet is your database”), now with measured derivatives,
deterministic scoring, and no paid dependencies at all.*
