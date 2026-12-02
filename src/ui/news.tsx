// 오늘의 AI 소식: the briefing's short list, the AI 소식 tab and its settings.
import { useEffect, useState } from "react";
import type { NewsItem } from "../core/types";
import { NEWS_CATEGORIES, NEWS_SOURCES, PAPER_TOPICS, categoryLabel, clip, latestDigestDay, paperTopic, paperTopicLabel, parseKeywords, pickTop, type NewsCategory, type PaperTopic } from "../core/news";
import { formatDateKo } from "../core/dates";
import { getSetting, listAll, setSetting, updateRow } from "../data/store";
import {
  DEFAULT_BRIEFING_COUNT,
  NEWS_BRIEFING_COUNT_KEY,
  NEWS_ENABLED_KEY,
  NEWS_FETCHED_KEY,
  NEWS_KEYWORDS_KEY,
  NEWS_SOURCES_OFF_KEY,
  NEWS_STATUS_KEY,
  refreshNews,
  sourcesOff,
  type SourceStatus,
} from "../data/news";
import { openExternal, showMainWindow } from "../platform/desktop";
import { isTauri } from "../platform/env";
import { addTask } from "./actions";
import { useTable, useToday } from "./hooks";
import { showToast } from "./toast";
import { EmptyLine, Section } from "./tasks";

// "논문 · 비전" for papers, the category for the rest.
const tagLabel = (n: NewsItem) => (n.category === "paper" ? `논문 · ${paperTopicLabel(paperTopic(n))}` : categoryLabel(n.category));

const sourceName = (id: string) => NEWS_SOURCES.find((s) => s.id === id)?.name ?? id;

// Settings that the news views share, reloaded when any window changes one.
function useNewsSettings() {
  const settings = useTable("settings");
  const get = (k: string) => settings.find((s) => s.id === k)?.value ?? null;
  const count = Number(get(NEWS_BRIEFING_COUNT_KEY)) || DEFAULT_BRIEFING_COUNT;
  return {
    enabled: get(NEWS_ENABLED_KEY) !== "0",
    count,
    fetchedAt: get(NEWS_FETCHED_KEY),
    status: (() => {
      try {
        return JSON.parse(get(NEWS_STATUS_KEY) ?? "{}") as Record<string, SourceStatus>;
      } catch {
        return {};
      }
    })(),
  };
}

async function openItem(n: NewsItem) {
  if (!n.read_at) await updateRow("news", n.id, { read_at: new Date().toISOString() });
  await openExternal(n.url);
}

const toggleStar = (n: NewsItem) => updateRow("news", n.id, { starred_at: n.starred_at ? null : new Date().toISOString() });

async function toTask(n: NewsItem) {
  const personal = (await listAll("lists")).find((l) => l.name === "개인");
  await addTask({ title: `읽기: ${clip(n.title, 80)}`, note: n.url, list_id: personal?.id ?? null });
  showToast(`할 일에 추가했어요${personal ? " (개인)" : ""}`);
}

function NewsActions({ n }: { n: NewsItem }) {
  return (
    <span className="news-actions">
      <button className="icon-btn" title="원문 열기" aria-label="원문 열기" onClick={(e) => (e.stopPropagation(), openItem(n))}>
        ↗
      </button>
      <button
        className={`icon-btn ${n.starred_at ? "starred" : ""}`}
        title={n.starred_at ? "저장 취소" : "저장"}
        aria-label={n.starred_at ? "저장 취소" : "저장"}
        onClick={(e) => (e.stopPropagation(), toggleStar(n))}
      >
        {n.starred_at ? "★" : "☆"}
      </button>
      <button className="icon-btn" title="할 일로 추가 (개인 목록)" aria-label="할 일로 추가" onClick={(e) => (e.stopPropagation(), toTask(n))}>
        ＋
      </button>
    </span>
  );
}

function Meta({ n }: { n: NewsItem }) {
  const also = n.also ? n.also.split(",").filter(Boolean) : [];
  return (
    <span className="news-meta">
      {sourceName(n.source)}
      {also.length > 0 && ` 외 ${also.length}곳`}
      {n.published_at && ` · ${new Date(n.published_at).toLocaleDateString("ko-KR", { month: "numeric", day: "numeric" })}`}
    </span>
  );
}

// One line in the briefing: tag, title and source; a click shows the summary.
function NewsLine({ n }: { n: NewsItem }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={`news-line ${n.read_at ? "read" : ""}`} onClick={() => setOpen(!open)}>
      <div className="news-line-head">
        <span className={`news-tag tag-${n.category}`}>{tagLabel(n)}</span>
        <span className="news-title">{n.title}</span>
        <NewsActions n={n} />
      </div>
      <div className="news-line-sub">
        <Meta n={n} />
      </div>
      {open && <p className="news-summary">{n.summary || "요약이 없는 소식이에요. ↗로 원문을 열어 보세요."}</p>}
    </div>
  );
}

function NewsCard({ n }: { n: NewsItem }) {
  return (
    <article className={`news-card ${n.read_at ? "read" : ""}`}>
      <div className="news-line-head">
        <span className={`news-tag tag-${n.category}`}>{tagLabel(n)}</span>
        <button className="news-title link-like" onClick={() => openItem(n)}>
          {n.title}
        </button>
        <NewsActions n={n} />
      </div>
      {n.summary && <p className="news-summary">{n.summary}</p>}
      <Meta n={n} />
    </article>
  );
}

// The briefing's part: the day's best few, with a way to the full tab.
export function NewsBriefing() {
  const today = useToday();
  const news = useTable("news");
  const { enabled, count, fetchedAt } = useNewsSettings();
  if (!enabled) return null;
  const day = latestDigestDay(news, today);
  const items = day ? pickTop(news.filter((n) => n.digest_date === day), count) : [];
  const title = !day || day === today ? "오늘의 AI 소식" : `AI 소식 · ${formatDateKo(day)}`;
  return (
    <Section title={title} count={items.length || undefined} collapsible>
      {items.length ? (
        <div className="news-list">
          {items.map((n) => (
            <NewsLine key={n.id} n={n} />
          ))}
        </div>
      ) : (
        <EmptyLine>{fetchedAt ? "새로 들어온 AI 소식이 없어요." : "AI 소식을 받아오는 중이에요..."}</EmptyLine>
      )}
      <button className="link-btn news-more" onClick={() => showMainWindow("news")}>
        AI 소식 전체 보기 ›
      </button>
    </Section>
  );
}

type Filter = "all" | NewsCategory | "starred";

function RefreshButton() {
  const [state, setState] = useState<{ kind: "idle" | "busy" } | { kind: "done"; text: string } | { kind: "failed" }>({ kind: "idle" });
  const refresh = async () => {
    setState({ kind: "busy" });
    try {
      const r = await refreshNews();
      const failed = Object.values(r.status).filter((s) => !s.ok).length;
      if (failed === Object.keys(r.status).length) return setState({ kind: "failed" });
      setState({ kind: "done", text: r.added ? `새 소식 ${r.added}개` : "새 소식 없음" });
    } catch {
      setState({ kind: "failed" });
    }
  };
  return (
    <>
      {state.kind === "done" && <span className="muted small">{state.text}</span>}
      {state.kind === "failed" && <span className="muted small">받기 실패 · 인터넷 연결을 확인해 주세요</span>}
      <button className="btn" onClick={refresh} disabled={!isTauri || state.kind === "busy"}>
        {state.kind === "busy" ? "받는 중..." : "새로 받기"}
      </button>
    </>
  );
}

export function NewsView() {
  const today = useToday();
  const news = useTable("news");
  const { enabled, fetchedAt } = useNewsSettings();
  const [day, setDay] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [topic, setTopic] = useState<PaperTopic | "all">("all");
  const shown = day ?? latestDigestDay(news, today) ?? today;

  if (!enabled) {
    return (
      <div className="news">
        <header className="page-head">
          <h1>AI 소식</h1>
        </header>
        <EmptyLine>AI 소식이 꺼져 있어요.</EmptyLine>
        <button className="btn btn-primary" onClick={() => setSetting(NEWS_ENABLED_KEY, "1").then(() => refreshNews().catch(() => {}))}>
          AI 소식 켜기
        </button>
      </div>
    );
  }

  const items =
    filter === "starred"
      ? news.filter((n) => n.starred_at).sort((a, b) => (b.starred_at ?? "").localeCompare(a.starred_at ?? ""))
      : news
          .filter((n) => n.digest_date === shown && (filter === "all" || n.category === filter))
          .filter((n) => filter !== "paper" || topic === "all" || paperTopic(n) === topic)
          .sort((a, b) => b.score - a.score);
  const papersOfDay = news.filter((n) => n.digest_date === shown && n.category === "paper");
  const days = [...new Set(news.map((n) => n.digest_date))].sort();
  const prev = days.filter((d) => d < shown).pop();
  const next = days.find((d) => d > shown);
  const when = fetchedAt ? new Date(fetchedAt).toLocaleString("ko-KR", { month: "long", day: "numeric", hour: "numeric", minute: "2-digit" }) : null;

  return (
    <div className="news">
      <header className="page-head row">
        <div>
          <h1>AI 소식</h1>
          <p className="summary">{when ? `${when}에 받음 · 3시간마다 새로 받아요` : "아직 받은 소식이 없어요"}</p>
        </div>
        <span className="spacer" />
        <RefreshButton />
      </header>

      <div className="news-toolbar">
        {filter !== "starred" && (
          <span className="news-days">
            <button className="icon-btn" aria-label="이전 날" disabled={!prev} onClick={() => prev && setDay(prev)}>
              ‹
            </button>
            <span className="news-day">{shown === today ? `오늘 · ${formatDateKo(shown)}` : formatDateKo(shown)}</span>
            <button className="icon-btn" aria-label="다음 날" disabled={!next} onClick={() => next && setDay(next)}>
              ›
            </button>
          </span>
        )}
        <span className="news-filters">
          {(["all", ...NEWS_CATEGORIES.map((c) => c.id), "starred"] as Filter[]).map((f) => (
            <button key={f} className={`chip ${filter === f ? "chip-on" : ""}`} onClick={() => setFilter(f)}>
              {f === "all" ? "전체" : f === "starred" ? "★ 저장함" : categoryLabel(f)}
            </button>
          ))}
        </span>
      </div>

      {filter === "paper" && (
        <div className="news-subfilters" role="group" aria-label="논문 분야">
          {(["all", ...PAPER_TOPICS.map((t) => t.id)] as (PaperTopic | "all")[]).map((t) => {
            const count = t === "all" ? papersOfDay.length : papersOfDay.filter((n) => paperTopic(n) === t).length;
            const label = t === "all" ? "모든 논문" : paperTopicLabel(t);
            return (
              <button key={t} className={`chip chip-sub ${topic === t ? "chip-on" : ""}`} aria-label={`논문 분야 ${label}`} onClick={() => setTopic(t)}>
                {label} <span className="chip-count">{count}</span>
              </button>
            );
          })}
        </div>
      )}

      <div className="news-cards">
        {items.map((n) => (
          <NewsCard key={n.id} n={n} />
        ))}
        {!items.length && (
          <EmptyLine>{filter === "starred" ? "☆를 눌러 저장한 소식이 여기에 모여요." : filter === "all" ? "이 날은 받은 소식이 없어요." : "이 날은 이 분야 소식이 없어요."}</EmptyLine>
        )}
      </div>
    </div>
  );
}

// 설정 > AI 소식
export function NewsSettings() {
  const { enabled, count, fetchedAt, status } = useNewsSettings();
  const [keywords, setKeywords] = useState<string>("");
  const [off, setOff] = useState<string[]>([]);

  useEffect(() => {
    getSetting(NEWS_KEYWORDS_KEY).then((k) => setKeywords(parseKeywords(k).join(", ")));
    sourcesOff().then(setOff);
  }, []);

  const toggleSource = async (id: string) => {
    const next = off.includes(id) ? off.filter((x) => x !== id) : [...off, id];
    setOff(next);
    await setSetting(NEWS_SOURCES_OFF_KEY, JSON.stringify(next));
  };
  const when = fetchedAt ? new Date(fetchedAt).toLocaleString("ko-KR", { month: "long", day: "numeric", hour: "numeric", minute: "2-digit" }) : null;

  return (
    <>
      <h3 className="settings-sub">AI 소식</h3>
      <div className="setting-row">
        <div>
          <div className="setting-name">오늘의 AI 소식</div>
          <div className="setting-desc">AI·Physical AI·로봇·비전·GPT/Claude 소식을 모아 브리핑과 AI 소식 탭에 보여줘요. {when ? `${when}에 받음.` : ""}</div>
        </div>
        <button
          className={`toggle ${enabled ? "on" : ""}`}
          role="switch"
          aria-label="AI 소식"
          aria-checked={enabled}
          onClick={async () => {
            await setSetting(NEWS_ENABLED_KEY, enabled ? "0" : "1");
            if (!enabled) refreshNews().catch(() => {});
          }}
        />
      </div>
      {enabled && (
        <>
          <div className="setting-row">
            <div>
              <div className="setting-name">브리핑에 보여줄 개수</div>
              <div className="setting-desc">점수가 높은 순서로, 한 분야는 두 개까지 먼저 골라요.</div>
            </div>
            <select aria-label="브리핑에 보여줄 개수" value={count} onChange={(e) => setSetting(NEWS_BRIEFING_COUNT_KEY, e.target.value)}>
              {[3, 5, 8, 10].map((n) => (
                <option key={n} value={n}>
                  {n}개
                </option>
              ))}
            </select>
          </div>
          <div className="setting-row column">
            <div>
              <div className="setting-name">관심 키워드</div>
              <div className="setting-desc">쉼표로 나눠 적어요. 들어간 소식이 위로 올라와요.</div>
            </div>
            <input
              type="text"
              aria-label="관심 키워드"
              value={keywords}
              onChange={(e) => setKeywords(e.target.value)}
              onBlur={() => setSetting(NEWS_KEYWORDS_KEY, keywords)}
            />
          </div>
          <div className="setting-row column">
            <div>
              <div className="setting-name">소식 출처</div>
              <div className="setting-desc">끈 곳은 다음에 받을 때부터 빠져요.</div>
            </div>
            <div className="news-sources">
              {NEWS_SOURCES.map((s) => {
                const st = status[s.id];
                return (
                  <label key={s.id} className="news-source">
                    <input type="checkbox" checked={!off.includes(s.id)} onChange={() => toggleSource(s.id)} />
                    {s.name}
                    {st && <span className={`muted small ${st.ok ? "" : "warn"}`}>{st.ok ? ` ${st.count}개` : " 받기 실패"}</span>}
                  </label>
                );
              })}
            </div>
            <div className="button-row">
              <RefreshButton />
            </div>
          </div>
        </>
      )}
    </>
  );
}
