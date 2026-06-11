// LIVE — DEV.to articles (no auth) + one honest YouTube search link.
// Nothing here is fabricated: every number shown comes from the DEV.to API.
import type { Tutorial } from "../types";
import type { SourceAdapter, SourceContext } from "./index";

async function fetchTutorials({ topic }: SourceContext): Promise<{ data: Tutorial[]; count: number }> {
  const head = topic.toLowerCase().split(/\s+/)[0];
  const tag  = topic.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 20);

  let articles: DEVArticle[] = [];
  for (const t of [tag, head, "programming"]) {
    try {
      const res = await fetch(`https://dev.to/api/articles?tag=${encodeURIComponent(t)}&top=30&per_page=5`, {
        headers: { "User-Agent": "DOPPLER/1.0" }, cache: "no-store",
      });
      if (res.ok) {
        const d = (await res.json()) as DEVArticle[];
        if (d.length) { articles = d; break; }
      }
    } catch { /* try next */ }
  }

  const live: Tutorial[] = articles.slice(0, 4).map((a): Tutorial => ({
    title:     a.title,
    author:    a.user?.name ?? a.user?.username ?? "Unknown",
    platform:  "DEV.to",
    url:       a.url,
    tags:      a.tag_list ?? [],
    published: a.published_at?.slice(0, 10) ?? "",
    read_min:  a.reading_time_minutes,
    reactions: a.positive_reactions_count,
  }));

  // One transparent quick-link — clearly a live search, not a claimed artifact.
  const videoSearch: Tutorial = {
    title: `${topic} — live YouTube course search`, author: "YouTube", platform: "YouTube",
    url: `https://www.youtube.com/results?search_query=${encodeURIComponent(topic + " full course")}`,
    tags: ["video", "search"], published: today(),
  };

  const data = [...live, videoSearch].slice(0, 5);
  return { data, count: data.length };
}

const today = () => new Date().toISOString().slice(0, 10);

interface DEVArticle {
  title: string; url: string; tag_list: string[]; published_at: string;
  reading_time_minutes: number; positive_reactions_count: number;
  user?: { name?: string; username?: string };
}

export const tutorialsAdapter: SourceAdapter = { id: "tutorials", run: fetchTutorials };
