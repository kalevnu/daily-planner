import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  NEWS_SOURCES,
  classify,
  clip,
  decodeBytes,
  gunzipIfPacked,
  isAiRelated,
  latestDigestDay,
  newsId,
  normalizeUrl,
  parseAnthropicNews,
  parseFeed,
  parseHfPapers,
  parseKeywords,
  pickTop,
  paperTopic,
  planNews,
  plainText,
  sameStory,
  DEFAULT_KEYWORDS,
  type RawNews,
} from "../src/core/news";

const src = (id: string) => NEWS_SOURCES.find((s) => s.id === id)!;

const RSS = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>AI타임스</title>
<item>
  <title><![CDATA[엔비디아, 휴머노이드 로봇용 &#39;GR00T&#39; 새 모델 공개]]></title>
  <link>https://www.aitimes.com/news/articleView.html?idxno=1001&amp;utm_source=rss</link>
  <description><![CDATA[<p>엔비디아가 <b>휴머노이드</b> 로봇을 위한 파운데이션 모델을 공개했다.</p>]]></description>
  <pubDate>Tue, 01 Dec 2026 23:10:00 +0900</pubDate>
</item>
<item>
  <title>오픈AI, GPT-6 출시</title>
  <link>https://www.aitimes.com/news/articleView.html?idxno=1002</link>
  <description>&lt;p&gt;오픈AI가 새 언어 모델을 내놨다.&lt;/p&gt;</description>
  <pubDate>Tue, 01 Dec 2026 20:00:00 +0900</pubDate>
</item>
<item><title>링크 없는 글</title></item>
</channel></rss>`;

const ATOM = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <title type="html">Segment anything, now in 3D</title>
    <link rel="replies" href="https://example.com/comments"/>
    <link rel="alternate" type="text/html" href="https://www.theverge.com/ai/123/segment-3d"/>
    <published>2026-12-01T15:00:00Z</published>
    <summary type="html">A new computer vision model.</summary>
  </entry>
</feed>`;

describe("feed parsing", () => {
  it("reads RSS items with CDATA, entities and escaped markup", () => {
    const items = parseFeed(RSS, "aitimes");
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      source: "aitimes",
      title: "엔비디아, 휴머노이드 로봇용 'GR00T' 새 모델 공개",
      url: "https://www.aitimes.com/news/articleView.html?idxno=1001&utm_source=rss",
      summary: "엔비디아가 휴머노이드 로봇을 위한 파운데이션 모델을 공개했다.",
      published_at: "2026-12-01T14:10:00.000Z",
    });
    expect(items[1].summary).toBe("오픈AI가 새 언어 모델을 내놨다.");
  });

  it("reads Atom entries, taking the alternate link", () => {
    const [e] = parseFeed(ATOM, "verge");
    expect(e).toMatchObject({ title: "Segment anything, now in 3D", url: "https://www.theverge.com/ai/123/segment-3d", published_at: "2026-12-01T15:00:00.000Z" });
  });

  it("reads Hugging Face daily papers", () => {
    const items = parseHfPapers([
      { title: "VLA-2", publishedAt: "2026-12-01T00:00:00.000Z", paper: { id: "2612.00001", title: "VLA-2: Vision-Language-Action at scale", summary: "We train a  robot policy.", upvotes: 42 } },
      { paper: { title: "no id" } },
    ]);
    expect(items).toEqual([
      { source: "hf-papers", title: "VLA-2: Vision-Language-Action at scale", url: "https://huggingface.co/papers/2612.00001", summary: "We train a robot policy.", published_at: "2026-12-01T00:00:00.000Z", upvotes: 42 },
    ]);
    expect(parseHfPapers({ error: "x" })).toEqual([]);
  });

  it("reads Anthropic's news page (no feed)", () => {
    const items = parseAnthropicNews(readFileSync("tests/fixtures/anthropic-news.html", "utf8"));
    expect(items.length).toBeGreaterThanOrEqual(3);
    for (const it of items) {
      expect(it.url).toMatch(/^https:\/\/www\.anthropic\.com\/news\/[a-z0-9-]+$/);
      expect(it.title.length).toBeGreaterThan(5);
      expect(it.url).not.toMatch(/\/(announcements|features|policy|partnerships)$/);
    }
    expect(items[0].url).toBe("https://www.anthropic.com/news/ipo-close");
    expect(items[0].published_at).toBe("2026-11-20T12:00:00.000Z");
  });

  it("decodes the feed's declared encoding", () => {
    const bytes = new Uint8Array([...new TextEncoder().encode('<?xml version="1.0" encoding="utf-8"?><t>'), 0xed, 0x95, 0x9c, ...new TextEncoder().encode("</t>")]);
    expect(decodeBytes(bytes.buffer, "application/rss+xml")).toContain("<t>한</t>");
  });
});

describe("gzip bodies", () => {
  it("unpacks a gzipped feed and leaves a plain one alone", async () => {
    const packed = gzipSync(Buffer.from(RSS, "utf8"));
    const out = await gunzipIfPacked(packed.buffer.slice(packed.byteOffset, packed.byteOffset + packed.byteLength));
    expect(parseFeed(decodeBytes(out, null), "deepmind")).toHaveLength(2);
    const plain = new TextEncoder().encode(RSS).buffer;
    expect(await gunzipIfPacked(plain)).toBe(plain);
  });
});

describe("text helpers", () => {
  it("strips markup and clips on a word", () => {
    expect(plainText("<p>a &amp; b&nbsp;c</p><script>x()</script>")).toBe("a & b c");
    expect(clip("one two three four", 14)).toBe("one two three…");
    expect(clip("short", 12)).toBe("short");
  });
  it("normalizes addresses for one id per story", () => {
    expect(normalizeUrl("https://www.x.com/a/?utm_source=rss&id=3#top")).toBe("https://x.com/a/?id=3");
    expect(newsId("https://www.x.com/a/?utm_medium=x")).toBe(newsId("https://x.com/a"));
    expect(newsId("https://x.com/a")).not.toBe(newsId("https://x.com/b"));
  });
  it("reads keywords, defaults when unset", () => {
    expect(parseKeywords(null)).toEqual(DEFAULT_KEYWORDS);
    expect(parseKeywords("로봇, VLA,,  ")).toEqual(["로봇", "VLA"]);
    expect(parseKeywords("")).toEqual([]);
  });
});

describe("sorting", () => {
  it("tags categories by keyword, papers by source", () => {
    expect(classify({ title: "Figure의 휴머노이드 로봇 양산", summary: "" }, src("aitimes"))).toBe("physical");
    expect(classify({ title: "Claude 5 출시", summary: "" }, src("aitimes"))).toBe("llm");
    expect(classify({ title: "새 이미지 생성 모델", summary: "text-to-image" }, src("aitimes"))).toBe("vision");
    expect(classify({ title: "Robot learning paper", summary: "" }, src("hf-papers"))).toBe("paper");
    expect(classify({ title: "AI 반도체 투자", summary: "" }, src("aitimes"))).toBe("industry");
    expect(classify({ title: "Warehouse automation deal", summary: "" }, src("robotreport"))).toBe("physical");
  });
  it("keeps only AI stories from general feeds", () => {
    expect(isAiRelated({ title: "Show GN: 러스트로 만든 터미널", summary: "" })).toBe(false);
    expect(isAiRelated({ title: "Show GN: 로컬 LLM 실행기", summary: "" })).toBe(true);
  });
  it("sees the same story from two sources", () => {
    expect(sameStory("OpenAI launches GPT-6 with longer memory", "OpenAI launches GPT-6, with longer memory")).toBe(true);
    expect(sameStory("OpenAI launches GPT-6", "Google launches Gemini 4")).toBe(false);
  });
});

describe("planNews", () => {
  const now = new Date("2026-12-02T00:00:00Z");
  const today = "2026-12-02";
  const raw = (p: Partial<RawNews>): RawNews => ({ source: "aitimes", title: "t", url: "https://a.com/1", summary: "", published_at: "2026-12-01T10:00:00Z", ...p });

  it("adds new recent AI items once, with category and score", () => {
    const plan = planNews(
      [
        raw({ title: "휴머노이드 로봇 새 모델 공개", url: "https://a.com/1" }),
        raw({ title: "휴머노이드 로봇 새 모델 공개", url: "https://a.com/1?utm_source=x" }), // same address
        raw({ title: "아주 오래된 소식", url: "https://a.com/old", published_at: "2026-11-01T00:00:00Z" }),
        raw({ source: "geeknews", title: "Show GN: 러스트로 만든 터미널", url: "https://g.com/1" }),
        raw({ source: "nope", title: "unknown source", url: "https://n.com/1" }),
      ],
      [],
      { keywords: ["로봇"], now, today },
    );
    expect(plan).toHaveLength(1);
    expect(plan[0].fields).toMatchObject({ category: "physical", digest_date: today, read_at: null, starred_at: null, also: "" });
    expect(plan[0].fields.score).toBeGreaterThan(src("aitimes").weight);
  });

  it("skips what is stored and merges one story from several sources", () => {
    const stored = { id: newsId("https://a.com/1"), title: "x", digest_date: "2026-12-01" };
    const plan = planNews(
      [
        raw({ url: "https://a.com/1", title: "stored" }),
        raw({ source: "techcrunch", url: "https://tc.com/gpt6", title: "OpenAI launches GPT-6 with longer memory" }),
        raw({ source: "verge", url: "https://verge.com/gpt6", title: "OpenAI launches GPT-6, with longer memory" }),
      ],
      [stored],
      { keywords: [], now, today },
    );
    expect(plan).toHaveLength(1);
    expect(plan[0].fields.source).toBe("techcrunch");
    expect(plan[0].fields.also).toBe("The Verge AI");
  });

  it("does not bring back a story stored a few days ago under another address", () => {
    const plan = planNews([raw({ source: "verge", url: "https://verge.com/gpt6", title: "OpenAI launches GPT-6 with longer memory" })], [{ id: "news:x", title: "OpenAI launches GPT-6, with longer memory", digest_date: "2026-11-30" }], {
      keywords: [],
      now,
      today,
    });
    expect(plan).toHaveLength(0);
  });

  it("keeps the most liked papers only", () => {
    const papers = Array.from({ length: 40 }, (_, i) => raw({ source: "hf-papers", url: `https://huggingface.co/papers/${i}`, title: `${"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN"[i]}alpha ${i}beta ${i}gamma ${i}delta`, upvotes: i }));
    const plan = planNews(papers, [], { keywords: [], now, today });
    expect(plan).toHaveLength(30);
    expect(Math.min(...plan.map((p) => Number(p.fields.url.split("/").pop())))).toBe(10);
  });
});

describe("paper fields", () => {
  const p = (title: string, summary = "") => paperTopic({ title, summary });
  it("splits papers into LLM, Physical AI, vision and the rest", () => {
    expect(p("VLA-2: Scaling Vision-Language-Action Models for Dexterous Manipulation")).toBe("physical");
    expect(p("Learning Humanoid Locomotion from Human Videos")).toBe("physical");
    expect(p("SAM 4: Segment Anything in Videos")).toBe("vision");
    expect(p("Qwen-VL 3: a multimodal model for documents")).toBe("vision");
    expect(p("Scaling Test-Time Reasoning in Large Language Models")).toBe("llm");
    expect(p("LegoReview: Scaling Code Review Data", "We build a dataset of code review comments to train LLMs.")).toBe("llm");
    expect(p("Weather forecasting at kilometer scale", "global climate simulation")).toBe("other");
  });
  it("lets the title decide over the abstract", () => {
    expect(p("A robot that sorts laundry", "we fine-tune a large language model planner")).toBe("physical");
  });
});

describe("briefing pick", () => {
  it("takes the best, at most two per category first", () => {
    const items = [
      { id: "a", category: "llm", score: 9 },
      { id: "b", category: "llm", score: 8 },
      { id: "c", category: "llm", score: 7 },
      { id: "d", category: "physical", score: 5 },
      { id: "e", category: "paper", score: 4 },
    ];
    expect(pickTop(items, 4).map((i) => i.id)).toEqual(["a", "b", "d", "e"]);
    expect(pickTop(items, 5).map((i) => i.id)).toEqual(["a", "b", "d", "e", "c"]);
  });
  it("shows the latest day that has news", () => {
    expect(latestDigestDay([{ digest_date: "2026-11-30" }, { digest_date: "2026-12-01" }], "2026-12-02")).toBe("2026-12-01");
    expect(latestDigestDay([], "2026-12-02")).toBeNull();
  });
});
