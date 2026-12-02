// 오늘의 AI 소식: where the news comes from and how it is read, sorted and
// picked. Pure functions only; fetching and storage live in data/news.ts.
//
// Stage 1 needs no API key: RSS/Atom feeds, the Hugging Face daily papers
// API and Anthropic's news page are read as they are, filtered by keyword,
// tagged with a category and scored, and the day's best few go to the
// morning briefing.

export type NewsCategory = "llm" | "physical" | "vision" | "paper" | "industry";

export const NEWS_CATEGORIES: { id: NewsCategory; label: string }[] = [
  { id: "llm", label: "LLM·GPT/Claude" },
  { id: "physical", label: "Physical AI·로봇" },
  { id: "vision", label: "비전" },
  { id: "paper", label: "논문" },
  { id: "industry", label: "업계" },
];

export const categoryLabel = (c: string) => NEWS_CATEGORIES.find((x) => x.id === c)?.label ?? c;

export type SourceKind = "rss" | "hf-papers" | "anthropic";

export interface NewsSource {
  id: string;
  name: string;
  url: string;
  kind: SourceKind;
  // Feeds that cover more than AI keep only items that mention AI.
  aiOnly: boolean;
  // Category when no keyword says otherwise.
  category: NewsCategory;
  // Official announcements from the model makers rank higher.
  weight: number;
}

export const NEWS_SOURCES: NewsSource[] = [
  { id: "aitimes", name: "AI타임스", url: "https://www.aitimes.com/rss/allArticle.xml", kind: "rss", aiOnly: false, category: "industry", weight: 1 },
  { id: "geeknews", name: "GeekNews", url: "https://news.hada.io/rss/news", kind: "rss", aiOnly: true, category: "industry", weight: 0.5 },
  { id: "openai", name: "OpenAI", url: "https://openai.com/news/rss.xml", kind: "rss", aiOnly: false, category: "llm", weight: 3 },
  { id: "anthropic", name: "Anthropic", url: "https://www.anthropic.com/news", kind: "anthropic", aiOnly: false, category: "llm", weight: 3 },
  { id: "deepmind", name: "Google DeepMind", url: "https://deepmind.google/blog/rss.xml", kind: "rss", aiOnly: false, category: "llm", weight: 3 },
  { id: "hf-papers", name: "Hugging Face 논문", url: "https://huggingface.co/api/daily_papers", kind: "hf-papers", aiOnly: false, category: "paper", weight: 1 },
  { id: "nvidia", name: "NVIDIA 블로그", url: "https://blogs.nvidia.com/feed/", kind: "rss", aiOnly: true, category: "industry", weight: 1 },
  { id: "robotreport", name: "The Robot Report", url: "https://www.therobotreport.com/feed/", kind: "rss", aiOnly: false, category: "physical", weight: 1 },
  { id: "ieee-robotics", name: "IEEE Spectrum 로봇", url: "https://spectrum.ieee.org/feeds/topic/robotics.rss", kind: "rss", aiOnly: false, category: "physical", weight: 1 },
  { id: "techcrunch", name: "TechCrunch AI", url: "https://techcrunch.com/category/artificial-intelligence/feed/", kind: "rss", aiOnly: false, category: "industry", weight: 1 },
  { id: "verge", name: "The Verge AI", url: "https://www.theverge.com/rss/ai-artificial-intelligence/index.xml", kind: "rss", aiOnly: false, category: "industry", weight: 1 },
  { id: "mittr", name: "MIT Technology Review", url: "https://www.technologyreview.com/topic/artificial-intelligence/feed", kind: "rss", aiOnly: false, category: "industry", weight: 1 },
];

export const DEFAULT_KEYWORDS = ["Physical AI", "로봇", "휴머노이드", "비전", "VLA", "시뮬레이션", "GPT", "Claude", "Gemini"];

// An item as read from a source, before it is stored.
export interface RawNews {
  source: string; // NewsSource.id
  title: string;
  url: string;
  summary: string;
  published_at: string | null; // ISO
  upvotes?: number; // Hugging Face papers
}

// ---- text helpers ------------------------------------------------------------

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", hellip: "…", mdash: "—", ndash: "–", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", middot: "·" };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

// Markup to one line of plain text.
export function plainText(s: string): string {
  return decodeEntities(
    s
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/<[^>]+>/g, " ") // markup that was entity-escaped in the feed
    .replace(/\s+/g, " ")
    .trim();
}

export function clip(s: string, max: number): string {
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

export function decodeBytes(bytes: ArrayBuffer, contentType: string | null): string {
  const head = new TextDecoder("latin1").decode(bytes.slice(0, 512));
  const charset = (contentType?.match(/charset=["']?([\w-]+)/i)?.[1] ?? head.match(/encoding=["']([\w-]+)/i)?.[1] ?? "utf-8").toLowerCase();
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

// Some servers gzip the feed even when not asked; the desktop HTTP client
// hands such a body over still packed.
export async function gunzipIfPacked(bytes: ArrayBuffer): Promise<ArrayBuffer> {
  const head = new Uint8Array(bytes, 0, Math.min(2, bytes.byteLength));
  if (head[0] !== 0x1f || head[1] !== 0x8b || typeof DecompressionStream === "undefined") return bytes;
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).arrayBuffer();
}

function toIso(s: string | null | undefined): string | null {
  if (!s) return null;
  const t = Date.parse(s.trim());
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

// ---- parsers -------------------------------------------------------------------

function tag(block: string, name: string): string | null {
  const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i"));
  return m ? m[1] : null;
}

function atomLink(block: string): string | null {
  const links = [...block.matchAll(/<link\b([^>]*)\/?>/gi)].map((m) => m[1]);
  const pick = links.find((a) => /rel=["']alternate["']/i.test(a)) ?? links.find((a) => !/rel=/i.test(a)) ?? links[0];
  return pick?.match(/href=["']([^"']+)["']/i)?.[1] ?? null;
}

// RSS 2.0 <item> or Atom <entry>.
export function parseFeed(xml: string, source: string): RawNews[] {
  const out: RawNews[] = [];
  const blocks = [...xml.matchAll(/<(item|entry)\b[^>]*>([\s\S]*?)<\/\1>/gi)];
  for (const [, kind, block] of blocks) {
    const title = plainText(tag(block, "title") ?? "");
    let url = kind.toLowerCase() === "entry" ? atomLink(block) : plainText(tag(block, "link") ?? "");
    if (!url) url = plainText(tag(block, "guid") ?? "");
    url = decodeEntities(url.trim());
    if (!title || !/^https?:\/\//i.test(url)) continue;
    const summary = plainText(tag(block, "description") ?? tag(block, "summary") ?? tag(block, "content") ?? "");
    const date = tag(block, "pubDate") ?? tag(block, "published") ?? tag(block, "updated") ?? tag(block, "dc:date");
    out.push({ source, title, url, summary: clip(summary, 300), published_at: toIso(plainText(date ?? "")) });
  }
  return out;
}

interface HfPaper {
  title?: string;
  publishedAt?: string;
  paper?: { id?: string; title?: string; summary?: string; upvotes?: number; publishedAt?: string };
}

export function parseHfPapers(json: unknown, source = "hf-papers"): RawNews[] {
  if (!Array.isArray(json)) return [];
  const out: RawNews[] = [];
  for (const p of json as HfPaper[]) {
    const id = p.paper?.id;
    const title = plainText(p.paper?.title ?? p.title ?? "");
    if (!id || !title) continue;
    out.push({
      source,
      title,
      url: `https://huggingface.co/papers/${id}`,
      summary: clip(plainText(p.paper?.summary ?? ""), 300),
      published_at: toIso(p.publishedAt ?? p.paper?.publishedAt),
      upvotes: p.paper?.upvotes ?? 0,
    });
  }
  return out;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const PAGE_DATE = /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* (\d{1,2}), (20\d\d)\b/;

// anthropic.com/news has no feed. Each story links to /news/<slug> with its
// title in a heading inside the link, and its date follows the link.
export function parseAnthropicNews(html: string, source = "anthropic"): RawNews[] {
  const titles = new Map<string, string>();
  const firstAt = new Map<string, number>();
  for (const m of html.matchAll(/<a\b[^>]*href="\/news\/([a-z0-9-]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    const slug = m[1];
    if (!firstAt.has(slug)) firstAt.set(slug, m.index ?? 0);
    const heading = m[2].match(/<h[1-4][^>]*>([\s\S]*?)<\/h[1-4]>/i);
    if (heading && !titles.has(slug)) titles.set(slug, plainText(heading[1]));
  }
  // Category links (/news/announcements) carry no heading and drop out here.
  const stories = [...titles.keys()].sort((a, b) => firstAt.get(a)! - firstAt.get(b)!);
  return stories.map((slug, i) => {
    const from = firstAt.get(slug)!;
    const to = i + 1 < stories.length ? firstAt.get(stories[i + 1])! : from + 4000;
    const d = html.slice(from, Math.max(to, from + 200)).match(PAGE_DATE);
    const published = d ? `${d[3]}-${String(MONTHS.indexOf(d[1]) + 1).padStart(2, "0")}-${d[2].padStart(2, "0")}T12:00:00.000Z` : null;
    return { source, title: titles.get(slug)!, url: `https://www.anthropic.com/news/${slug}`, summary: "", published_at: published };
  });
}

export function parseSource(source: NewsSource, body: string): RawNews[] {
  switch (source.kind) {
    case "rss":
      return parseFeed(body, source.id);
    case "hf-papers":
      return parseHfPapers(JSON.parse(body), source.id);
    case "anthropic":
      return parseAnthropicNews(body, source.id);
  }
}

// ---- sorting -----------------------------------------------------------------

const RULES: [NewsCategory, RegExp][] = [
  ["physical", /physical ai|피지컬 ?ai|로봇|휴머노이드|robot|humanoid|embodied|manipulat|locomotion|quadruped|dexterous|자율주행|self-driving|autonomous (?:driving|vehicle)|드론|drone|isaac|gr00t|\bvla\b|sim-?to-?real|sim2real|world model|월드 ?모델/i],
  ["vision", /컴퓨터 ?비전|비전 ?모델|computer vision|\bvision\b|이미지 ?생성|image generation|video generation|영상 ?생성|\bvideo\b|segmentation|object detection|3d reconstruction|gaussian splatting|nerf|diffusion|멀티모달|multimodal|\bvlm\b|depth estimation|pose estimation|text-to-image|text-to-video|sora|veo|midjourney|imagen/i],
  ["llm", /gpt|chatgpt|openai|claude|anthropic|gemini|\bllms?\b|언어 ?모델|language model|llama|mistral|deepseek|qwen|grok|copilot|에이전트|\bagents?\b|agentic|reasoning|챗봇|chatbot|transformer|\bo\d\b|\bmcp\b/i],
];

const AI_WORDS = /\bai\b|a\.i\.|인공지능|머신러닝|machine learning|딥러닝|deep learning|neural|신경망|생성형|generative|\bmodel\b|모델|robot|로봇|\bgpu\b|nvidia|엔비디아/i;

export function classify(item: Pick<RawNews, "title" | "summary">, source: NewsSource): NewsCategory {
  if (source.category === "paper") return "paper";
  const text = `${item.title} ${item.summary}`;
  for (const [cat, re] of RULES) if (re.test(text)) return cat;
  return source.category;
}

// Papers split once more by field. Abstracts name their field plainly, so
// broader words work here than for news; robots first, then vision, then
// language (a vision-language model is a vision paper).
export type PaperTopic = "llm" | "physical" | "vision" | "other";

export const PAPER_TOPICS: { id: PaperTopic; label: string }[] = [
  { id: "llm", label: "LLM" },
  { id: "physical", label: "Physical AI·로봇" },
  { id: "vision", label: "비전" },
  { id: "other", label: "기타" },
];

const PAPER_RULES: [PaperTopic, RegExp][] = [
  ["physical", /robot|humanoid|embodied|manipulat|locomotion|grasp|dexterous|quadruped|\bvla\b|vision-language-action|sim-?to-?real|autonomous driving|self-driving|driving|navigation|world model|policy learning|imitation learning|teleoperation|physical ai/i],
  ["vision", /\bvision\b|visual|image|video|pixel|3d|point cloud|gaussian splatting|nerf|segmentation|detection|depth|pose|diffusion|text-to-image|text-to-video|multimodal|\bvlms?\b|\bmllms?\b|camera|scene|render/i],
  ["llm", /language model|\bllms?\b|\blms?\b|reasoning|agent|token|prompt|instruction|chain-of-thought|reinforcement learning from|rlhf|alignment|retrieval|\brag\b|code generation|\bcoding\b|math|transformer|attention|pretrain|fine-tun|text|dialog|chat/i],
];

export function paperTopic(item: Pick<RawNews, "title" | "summary">): PaperTopic {
  const title = item.title;
  const text = `${item.title} ${item.summary}`;
  // The title decides when it names a field; the abstract otherwise.
  for (const [topic, re] of PAPER_RULES) if (re.test(title)) return topic;
  for (const [topic, re] of PAPER_RULES) if (re.test(text)) return topic;
  return "other";
}

export const paperTopicLabel = (t: PaperTopic) => PAPER_TOPICS.find((x) => x.id === t)?.label ?? t;

export function isAiRelated(item: Pick<RawNews, "title" | "summary">): boolean {
  const text = `${item.title} ${item.summary}`;
  return AI_WORDS.test(text) || RULES.some(([, re]) => re.test(text));
}

export function parseKeywords(text: string | null | undefined): string[] {
  if (text == null) return DEFAULT_KEYWORDS;
  return text
    .split(/[,\n]/)
    .map((k) => k.trim())
    .filter(Boolean);
}

export function keywordHits(item: Pick<RawNews, "title" | "summary">, keywords: string[]): number {
  const text = `${item.title} ${item.summary}`.toLowerCase();
  return keywords.filter((k) => text.includes(k.toLowerCase())).length;
}

// Higher is more worth a look: who said it, how many people liked it (papers),
// whether it matches the user's keywords, and how fresh it is.
export function scoreItem(item: RawNews, source: NewsSource, keywords: string[], now: Date): number {
  let score = source.weight;
  const hits = keywordHits(item, keywords);
  score += Math.min(hits, 3) * 2;
  if (item.upvotes != null) score += Math.min(item.upvotes / 10, 4);
  if (item.published_at) {
    const days = (now.getTime() - Date.parse(item.published_at)) / 86400000;
    score -= Math.max(0, days) * 0.5;
  }
  return Math.round(score * 100) / 100;
}

// Same address, ignoring tracking parameters, the fragment and a trailing slash.
export function normalizeUrl(url: string): string {
  try {
    const u = new URL(url.trim());
    u.hash = "";
    for (const k of [...u.searchParams.keys()]) if (/^(utm_|ref$|fbclid|gclid)/i.test(k)) u.searchParams.delete(k);
    u.hostname = u.hostname.replace(/^www\./, "");
    return u.toString().replace(/\/$/, "");
  } catch {
    return url.trim();
  }
}

export function newsId(url: string): string {
  const s = normalizeUrl(url);
  let h1 = 0xdeadbeef ^ s.length;
  let h2 = 0x41c6ce57 ^ s.length;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `news:${(h2 >>> 0).toString(36)}${(h1 >>> 0).toString(36)}`;
}

function titleWords(title: string): Set<string> {
  return new Set(
    title
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, " ")
      .split(/\s+/)
      .filter((w) => w.length > 1),
  );
}

// Two titles about the same story (most words shared).
export function sameStory(a: string, b: string): boolean {
  const A = titleWords(a);
  const B = titleWords(b);
  if (A.size < 3 || B.size < 3) return false;
  let shared = 0;
  for (const w of A) if (B.has(w)) shared++;
  return shared / Math.min(A.size, B.size) >= 0.7;
}

export interface NewsFields {
  source: string;
  title: string;
  url: string;
  summary: string;
  published_at: string | null;
  category: NewsCategory;
  score: number;
  digest_date: string; // YYYY-MM-DD the item first showed up
  also: string; // other sources that ran the same story, comma separated
  read_at: string | null;
  starred_at: string | null;
}

export const MAX_AGE_DAYS = 4; // older items in a feed are not news any more
export const PAPERS_PER_DAY = 30;

// Which fetched items become new rows today: AI-related, recent, not seen
// before (by address or as the same story from another source), papers
// trimmed to the most liked. Same story twice in one fetch → one row that
// lists both sources and ranks higher.
export function planNews(
  fetched: RawNews[],
  existing: { id: string; title: string; digest_date: string }[],
  opts: { keywords: string[]; now: Date; today: string; sources?: NewsSource[] },
): { id: string; fields: NewsFields }[] {
  const sources = new Map((opts.sources ?? NEWS_SOURCES).map((s) => [s.id, s]));
  const known = new Set(existing.map((e) => e.id));
  const recentTitles = existing.filter((e) => e.digest_date >= shiftDay(opts.today, -MAX_AGE_DAYS)).map((e) => e.title);
  const oldest = opts.now.getTime() - MAX_AGE_DAYS * 86400000;

  const papers = fetched
    .filter((r) => sources.get(r.source)?.kind === "hf-papers")
    .sort((a, b) => (b.upvotes ?? 0) - (a.upvotes ?? 0))
    .slice(0, PAPERS_PER_DAY);
  const candidates = [...fetched.filter((r) => sources.get(r.source)?.kind !== "hf-papers"), ...papers];

  const out: { id: string; fields: NewsFields }[] = [];
  const seen = new Set<string>();
  for (const r of candidates) {
    const src = sources.get(r.source);
    if (!src) continue;
    if (r.published_at && Date.parse(r.published_at) < oldest) continue;
    if (src.aiOnly && !isAiRelated(r)) continue;
    const id = newsId(r.url);
    if (known.has(id) || seen.has(id)) continue;
    if (recentTitles.some((t) => sameStory(t, r.title))) continue;
    const dup = out.find((o) => sameStory(o.fields.title, r.title));
    if (dup) {
      if (!dup.fields.also.split(",").includes(src.name) && dup.fields.source !== src.id) {
        dup.fields.also = dup.fields.also ? `${dup.fields.also},${src.name}` : src.name;
        dup.fields.score = Math.round((dup.fields.score + 1.5) * 100) / 100;
      }
      continue;
    }
    seen.add(id);
    out.push({
      id,
      fields: {
        source: src.id,
        title: r.title,
        url: r.url,
        summary: r.summary,
        published_at: r.published_at,
        category: classify(r, src),
        score: scoreItem(r, src, opts.keywords, opts.now),
        digest_date: opts.today,
        also: "",
        read_at: null,
        starred_at: null,
      },
    });
  }
  return out;
}

function shiftDay(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// The briefing's few: best score first, at most two from one category so one
// busy topic does not take the whole list.
export function pickTop<T extends { category: string; score: number }>(items: T[], count: number, perCategory = 2): T[] {
  const sorted = [...items].sort((a, b) => b.score - a.score);
  const picked: T[] = [];
  const per = new Map<string, number>();
  for (const it of sorted) {
    if (picked.length >= count) break;
    if ((per.get(it.category) ?? 0) >= perCategory) continue;
    picked.push(it);
    per.set(it.category, (per.get(it.category) ?? 0) + 1);
  }
  for (const it of sorted) {
    if (picked.length >= count) break;
    if (!picked.includes(it)) picked.push(it);
  }
  return picked;
}

// The day the briefing shows: today, or the latest day that has news.
export function latestDigestDay(items: { digest_date: string }[], today: string): string | null {
  let best: string | null = null;
  for (const it of items) if (it.digest_date <= today && (!best || it.digest_date > best)) best = it.digest_date;
  return best;
}

export const KEEP_DAYS = 14; // unstarred news older than this is dropped
