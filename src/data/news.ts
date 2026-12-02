// 오늘의 AI 소식: fetches the sources, keeps the new items, and drops old
// ones. Runs in the main window: on start, every few hours, and from the
// AI 소식 tab or 설정.
import { KEEP_DAYS, NEWS_SOURCES, decodeBytes, gunzipIfPacked, parseKeywords, parseSource, planNews, type NewsSource, type RawNews } from "../core/news";
import { addDays, toDateStr } from "../core/dates";
import { isTauri } from "../platform/env";
import { createRows, dropRaw, getSetting, listWithDeleted, notify, setSetting } from "./store";

export const NEWS_ENABLED_KEY = "news_enabled"; // "0" turns the feature off
export const NEWS_FETCHED_KEY = "news_fetched_at"; // ISO time of the last fetch
export const NEWS_STATUS_KEY = "news_status"; // JSON: per source, item count or error
export const NEWS_KEYWORDS_KEY = "news_keywords"; // comma separated; unset = defaults
export const NEWS_SOURCES_OFF_KEY = "news_sources_off"; // JSON list of source ids
export const NEWS_BRIEFING_COUNT_KEY = "news_briefing_count";
export const DEFAULT_BRIEFING_COUNT = 5;

const REFRESH_EVERY_MS = 3 * 60 * 60 * 1000;

export type SourceStatus = { ok: true; count: number } | { ok: false; error: string };

export interface NewsRefreshResult {
  added: number;
  status: Record<string, SourceStatus>;
}

export async function newsEnabled(): Promise<boolean> {
  return (await getSetting(NEWS_ENABLED_KEY)) !== "0";
}

export async function sourcesOff(): Promise<string[]> {
  try {
    return JSON.parse((await getSetting(NEWS_SOURCES_OFF_KEY)) ?? "[]");
  } catch {
    return [];
  }
}

async function fetchSource(source: NewsSource): Promise<RawNews[]> {
  // Most sites send no CORS headers, so the request goes through the Rust side.
  const { fetch } = await import("@tauri-apps/plugin-http");
  const res = await fetch(source.url, {
    method: "GET",
    connectTimeout: 15000,
    headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) DailyPlanner", Accept: "*/*" },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body = decodeBytes(await gunzipIfPacked(await res.arrayBuffer()), res.headers.get("content-type"));
  const items = parseSource(source, body);
  // A page that answers but holds nothing we can read has moved or changed.
  if (!items.length) throw new Error(`읽을 소식 없음 (${res.headers.get("content-type") ?? "?"}, ${res.headers.get("content-encoding") ?? "-"}): ${body.slice(0, 160).replace(/\s+/g, " ")}`);
  return items;
}

let running: Promise<NewsRefreshResult> | null = null;

// Fetches every source that is on. One source failing does not stop the rest.
export function refreshNews(): Promise<NewsRefreshResult> {
  running ??= doRefresh().finally(() => (running = null));
  return running;
}

async function doRefresh(): Promise<NewsRefreshResult> {
  const off = new Set(await sourcesOff());
  const sources = NEWS_SOURCES.filter((s) => !off.has(s.id));
  const results = await Promise.allSettled(sources.map(fetchSource));
  const fetched: RawNews[] = [];
  const status: Record<string, SourceStatus> = {};
  results.forEach((r, i) => {
    const id = sources[i].id;
    if (r.status === "fulfilled") {
      fetched.push(...r.value);
      status[id] = { ok: true, count: r.value.length };
    } else {
      status[id] = { ok: false, error: String(r.reason) };
    }
  });

  const now = new Date();
  const today = toDateStr(now);
  const all = await listWithDeleted("news");
  const plan = planNews(fetched, all, { keywords: parseKeywords(await getSetting(NEWS_KEYWORDS_KEY)), now, today });
  await createRows("news", plan);

  // Old news goes for good (it is fetched again only while it is in a feed,
  // and by then it is too old to be kept). Starred items stay.
  const cutoff = addDays(today, -KEEP_DAYS);
  const old = all.filter((n) => n.digest_date < cutoff && !n.starred_at);
  for (const n of old) await dropRaw("news", n.id);
  if (old.length) notify("news");

  await setSetting(NEWS_STATUS_KEY, JSON.stringify(status));
  if (Object.values(status).some((s) => s.ok)) await setSetting(NEWS_FETCHED_KEY, now.toISOString());
  return { added: plan.length, status };
}

// On start and every 3 hours while the app runs; quiet on failure.
export async function keepNewsFresh(): Promise<void> {
  if (!isTauri || !(await newsEnabled())) return;
  const last = await getSetting(NEWS_FETCHED_KEY);
  const stale = !last || Date.now() - Date.parse(last) >= REFRESH_EVERY_MS || toDateStr(new Date(last)) !== toDateStr(new Date());
  if (!stale) return;
  try {
    await refreshNews();
  } catch {
    // Offline; the next round tries again.
  }
}

export function startNews(): void {
  keepNewsFresh();
  // Checked often, fetched only when stale, so a PC waking from sleep in the
  // morning gets the day's news soon after.
  setInterval(keepNewsFresh, 10 * 60 * 1000);
}
