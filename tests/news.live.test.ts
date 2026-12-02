// Fetches every real news source and parses it, as the app does. Needs the
// internet, so it runs only with NEWS_LIVE=1 (CI does this).
import { describe, expect, it } from "vitest";
import { NEWS_SOURCES, decodeBytes, isAiRelated, parseSource } from "../src/core/news";

describe.skipIf(!process.env.NEWS_LIVE)("live news sources", () => {
  it("most sources answer with items", async () => {
    const results = await Promise.all(
      NEWS_SOURCES.map(async (s) => {
        try {
          const res = await fetch(s.url, { headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) DailyPlanner", Accept: "*/*" }, signal: AbortSignal.timeout(20000) });
          if (!res.ok) return { id: s.id, error: `HTTP ${res.status}` };
          const items = parseSource(s, decodeBytes(await res.arrayBuffer(), res.headers.get("content-type")));
          const dated = items.filter((i) => i.published_at).length;
          const ai = s.aiOnly ? items.filter(isAiRelated).length : items.length;
          return { id: s.id, count: items.length, dated, ai, first: items[0]?.title };
        } catch (e) {
          return { id: s.id, error: String(e) };
        }
      }),
    );
    for (const r of results) console.log(`NEWS-SOURCE ${JSON.stringify(r)}`);
    const working = results.filter((r) => "count" in r && (r.count ?? 0) > 0);
    expect(working.length).toBeGreaterThanOrEqual(NEWS_SOURCES.length - 2);
  }, 60000);
});
