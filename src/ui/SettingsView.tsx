import { useEffect, useState } from "react";
import { getSetting, setSetting } from "../data/store";
import { isAutostartEnabled, notify, setAutostart } from "../platform/desktop";
import { DEFAULT_SHORTCUTS, SHORTCUT_ACTIONS, SHORTCUT_TITLES, bindingFromKeyPress, describeKeyPress, shortcutLabel, shortcutSettingKey, type ShortcutAction, type Shortcuts } from "../core/shortcuts";
import { isTauri } from "../platform/env";
import { BRIEFING_ENABLED_KEY, applyShortcuts, loadShortcuts, maybeShowBriefing } from "../background";
import { showTodaySticky } from "./windows";
import { appVersion, checkForUpdate, type AvailableUpdate } from "../platform/update";
import { ACADEMIC_SYNCED_KEY, refreshAcademic } from "../data/academic";
import { isAcademic } from "../core/academic";
import { useTable } from "./hooks";
import { SyncSettings } from "./SyncSettings";
import { NewsSettings } from "./news";

function Toggle({ label, on, onChange, disabled }: { label: string; on: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <button className={`toggle ${on ? "on" : ""}`} role="switch" aria-label={label} aria-checked={on} disabled={disabled} onClick={() => onChange(!on)} />
  );
}

// One global shortcut: shows the binding; "바꾸기" records the next key press.
function ShortcutRow({ action, binding, onChange, problem }: { action: ShortcutAction; binding: string; onChange: (b: string) => void; problem?: string }) {
  const [recording, setRecording] = useState(false);
  const [rejected, setRejected] = useState<string | null>(null); // a press that cannot be a shortcut
  const title = SHORTCUT_TITLES[action];

  // While recording, the next key press anywhere in the window is taken
  // (focus may sit on the button that started it); a click elsewhere or Esc
  // gives up.
  useEffect(() => {
    if (!recording) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") return setRecording(false);
      const b = bindingFromKeyPress(e);
      if (!b) return setRejected(describeKeyPress(e) || null);
      setRecording(false);
      onChange(b);
    };
    setRejected(null);
    const onClick = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest(".shortcut-record")) setRecording(false);
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("mousedown", onClick, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("mousedown", onClick, true);
    };
  }, [recording, onChange]);

  return (
    <div className="shortcut-row">
      {recording ? (
        <input className="shortcut-record" autoFocus readOnly value="" placeholder="키를 누르세요 (Esc 취소)" aria-label={`${title} 단축키 입력`} />
      ) : (
        <kbd>{shortcutLabel(binding)}</kbd>
      )}
      <span className="shortcut-title">{title}</span>
      <button className="link-btn" aria-label={`${title} 단축키 바꾸기`} onClick={() => setRecording(true)}>
        바꾸기
      </button>
      {binding !== DEFAULT_SHORTCUTS[action] && (
        <button className="link-btn" aria-label={`${title} 단축키 기본값`} onClick={() => onChange(DEFAULT_SHORTCUTS[action])}>
          기본값
        </button>
      )}
      {recording && rejected && <span className="shortcut-problem">{rejected}: Ctrl, Alt, Win 중 하나와 함께 눌러 주세요.</span>}
      {problem && <span className="shortcut-problem">다른 프로그램이 쓰고 있는 키예요. 다른 키를 골라 주세요.</span>}
    </div>
  );
}

function ShortcutSettings() {
  const [bindings, setBindings] = useState<Shortcuts>(DEFAULT_SHORTCUTS);
  const [problems, setProblems] = useState<Partial<Record<ShortcutAction, string>>>({});
  useEffect(() => {
    loadShortcuts().then(setBindings);
  }, []);
  const change = async (action: ShortcutAction, b: string) => {
    await setSetting(shortcutSettingKey(action), b);
    setBindings({ ...bindings, [action]: b });
    setProblems(await applyShortcuts());
  };
  return (
    <>
      <h3 className="settings-sub">단축키 (어느 프로그램에서든 동작)</h3>
      {SHORTCUT_ACTIONS.map((a) => (
        <ShortcutRow key={a} action={a} binding={bindings[a]} onChange={(b) => change(a, b)} problem={problems[a]} />
      ))}
      <p className="muted small">Ctrl, Alt, Win 중 하나 이상과 글자·숫자·F키를 함께 누르세요.</p>
    </>
  );
}

type UpdateState =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "latest" }
  | { kind: "available"; update: AvailableUpdate }
  | { kind: "installing"; percent: number | null }
  | { kind: "failed"; reason: string };

function UpdateRow() {
  const [version, setVersion] = useState("");
  const [state, setState] = useState<UpdateState>({ kind: "idle" });

  useEffect(() => {
    appVersion().then(setVersion);
  }, []);

  const check = async () => {
    setState({ kind: "checking" });
    try {
      const update = await checkForUpdate();
      setState(update ? { kind: "available", update } : { kind: "latest" });
    } catch (e) {
      setState({ kind: "failed", reason: String(e) });
    }
  };

  const install = async (update: AvailableUpdate) => {
    setState({ kind: "installing", percent: 0 });
    try {
      await update.install((percent) => setState({ kind: "installing", percent }));
    } catch (e) {
      setState({ kind: "failed", reason: String(e) });
    }
  };

  let status: string;
  switch (state.kind) {
    case "idle":
      status = `현재 버전 ${version}`;
      break;
    case "checking":
      status = "확인 중...";
      break;
    case "latest":
      status = `최신 버전이에요 (${version})`;
      break;
    case "available":
      status = `새 버전 ${state.update.version}이 나왔어요 (현재 ${version})`;
      break;
    case "installing":
      status = state.percent === null ? "내려받는 중..." : state.percent < 100 ? `내려받는 중... ${state.percent}%` : "설치 중... 잠시 후 다시 열려요";
      break;
    case "failed":
      status = "업데이트 확인 실패 · 인터넷 연결을 확인해 주세요";
      break;
  }

  return (
    <div className="setting-row">
      <div>
        <div className="setting-name">업데이트</div>
        <div className="setting-desc" role="status" title={state.kind === "failed" ? state.reason : undefined}>
          {status}
        </div>
      </div>
      <div className="button-row">
        {state.kind === "available" ? (
          <button className="btn btn-primary" onClick={() => install(state.update)}>
            지금 업데이트
          </button>
        ) : (
          <button className="btn" onClick={check} disabled={!isTauri || state.kind === "checking" || state.kind === "installing"}>
            업데이트 확인
          </button>
        )}
      </div>
    </div>
  );
}

function AcademicRow() {
  const events = useTable("events");
  const count = events.filter(isAcademic).length;
  const [syncedAt, setSyncedAt] = useState<string | null>(null);
  const [state, setState] = useState<{ kind: "idle" | "busy" } | { kind: "done"; text: string } | { kind: "failed"; reason: string }>({ kind: "idle" });

  useEffect(() => {
    getSetting(ACADEMIC_SYNCED_KEY).then(setSyncedAt);
  }, [state]);

  const refresh = async () => {
    setState({ kind: "busy" });
    try {
      const r = await refreshAcademic();
      const changes = r.added || r.removed ? `새로 ${r.added}개, 빠진 ${r.removed}개` : "바뀐 것 없음";
      setState({ kind: "done", text: `${r.total}개 확인 · ${changes}` });
    } catch (e) {
      setState({ kind: "failed", reason: String(e) });
    }
  };

  const when = syncedAt ? new Date(syncedAt).toLocaleString("ko-KR", { month: "long", day: "numeric", hour: "numeric", minute: "2-digit" }) : null;
  let status = `캘린더에 ${count}개 · ${when ? `${when}에 받음` : "앱에 들어 있던 2026학년도 일정"} · 1주마다 자동으로 새로 받아요`;
  if (state.kind === "busy") status = "학사일정 페이지 확인 중...";
  if (state.kind === "done") status = `${state.text} · 캘린더에 ${count}개`;
  if (state.kind === "failed") status = "새로 받기 실패 · 인터넷 연결을 확인해 주세요";

  return (
    <div className="setting-row">
      <div>
        <div className="setting-name">한양대 대학원 학사일정</div>
        <div className="setting-desc" role="status" title={state.kind === "failed" ? state.reason : undefined}>
          {status}
        </div>
      </div>
      <div className="button-row">
        <button className="btn" onClick={refresh} disabled={!isTauri || state.kind === "busy"}>
          지금 새로 받기
        </button>
      </div>
    </div>
  );
}

export function SettingsView() {
  const [autostart, setAuto] = useState(false);
  const [briefing, setBriefing] = useState(true);

  useEffect(() => {
    isAutostartEnabled().then(setAuto);
    getSetting(BRIEFING_ENABLED_KEY).then((v) => setBriefing(v !== "0"));
  }, []);

  return (
    <div className="settings">
      <header className="page-head">
        <h1>설정</h1>
      </header>

      <div className="setting-row">
        <div>
          <div className="setting-name">컴퓨터를 켜면 자동으로 실행</div>
          <div className="setting-desc">로그인하면 트레이에서 조용히 시작해요. 출근 브리핑을 받으려면 켜 두세요.</div>
        </div>
        <Toggle
          label="자동 실행"
          on={autostart}
          disabled={!isTauri}
          onChange={async (v) => {
            await setAutostart(v);
            setAuto(await isAutostartEnabled());
          }}
        />
      </div>

      <div className="setting-row">
        <div>
          <div className="setting-name">출근 브리핑</div>
          <div className="setting-desc">하루에 처음 실행될 때(새벽 5시 이후) 오늘 일정과 할 일을 보여줘요.</div>
        </div>
        <Toggle
          label="출근 브리핑"
          on={briefing}
          onChange={async (v) => {
            await setSetting(BRIEFING_ENABLED_KEY, v ? "1" : "0");
            setBriefing(v);
          }}
        />
      </div>

      <div className="setting-row">
        <div>
          <div className="setting-name">지금 해 보기</div>
          <div className="setting-desc">각 기능이 어떻게 보이는지 바로 확인해요.</div>
        </div>
        <div className="button-row">
          <button className="btn" onClick={() => maybeShowBriefing(true)} disabled={!isTauri}>
            브리핑 열기
          </button>
          <button className="btn" onClick={() => showTodaySticky()}>
            오늘 할 일 스티커
          </button>
          <button className="btn" onClick={() => notify("알림 테스트", "알림이 이렇게 표시돼요.")}>
            알림 테스트
          </button>
        </div>
      </div>

      <SyncSettings />

      <AcademicRow />

      <NewsSettings />

      <UpdateRow />

      <ShortcutSettings />

      <h3 className="settings-sub">빠른 입력 문법</h3>
      <ul className="help-list">
        <li>
          <b>오늘 · 내일 · 모레 · 금요일 · 다음주 월요일 · 11월 3일 · 11/3</b> 날짜
        </li>
        <li>
          <b>3시 · 오후 3시 · 9시 30분 · 15:30 · 3시반</b> 시간 (시간을 쓰면 정각 알림이 켜져요). "31일까지", "3시에"처럼 붙여 써도 돼요
        </li>
        <li>
          <b>!1 · !2 · !3</b> 우선순위 높음 · 보통 · 낮음
        </li>
        <li>
          <b>#업무</b> 목록 지정
        </li>
      </ul>

      <p className="muted small">데이터는 이 PC에 저장되고(planner.db), 동기화에 로그인하면 계정에도 올라가요. 업데이트해도 그대로 남아요.</p>
    </div>
  );
}
