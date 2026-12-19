// 회계 자료(기준서 목록·게시판 색인·감리 조치) 읽기. 앱과 같은 순서: ① 매일 갱신되는 원격 최신본 → ② 웹에 같이 올린 내장본.
import { cached, h } from "../core.js";

const LOCAL_ONLY = new Set(["standards"]);
const REMOTE = "https://raw.githubusercontent.com/hdlee73/FSS_insights/accounting-data/";

async function getJson(url, ms) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const res = await fetch(url, { signal: ctl.signal, cache: "no-cache" });
    if (!res.ok) throw new Error("HTTP " + res.status);
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}

/** name: board_index | audit_actions | disclosure_sanctions | standards. 실패하면 내장본, 그것도 없으면 예외. */
export function loadData(name) {
  return cached("accdata:" + name, 30 * 60 * 1000, async () => {
    // 기준서 목록(standards)은 매일 수집하는 자료가 아니라 원격 파일이 없다(404). 괜한 요청 없이 내장본을 쓴다.
    if (!LOCAL_ONLY.has(name)) {
      try {
        const d = await getJson(REMOTE + name + ".json", 6000);
        if (Array.isArray(d?.items) && d.items.length) return { ...d, from: "최신" };
      } catch {
        /* 원격 자료가 아직 없거나 막힘: 내장본 사용 */
      }
    }
    const d = await getJson("data/" + name + ".json", 30000);
    return { ...d, items: Array.isArray(d?.items) ? d.items : [], from: "내장" };
  });
}

/**
 * 같은 질의회신이 출처만 달리(KASB 직접·회계위키 경유·금감원 게시글 중복 등) 여러 번 올라온 것을 한 건으로 합친다.
 * 제목(공백·기호 뺀 것)+날짜가 같으면 같은 자료로 보고, 한국회계기준원·금감원 직접 수집분을 대표로 남기며 다른 출처는 출처 줄에 덧붙인다.
 */
export function dedupeBoard(items) {
  const norm = (t) => String(t || "").replace(/[\s\W_]+/g, "").toLowerCase();
  const direct = (b) => (/직접 수집/.test(b.source || "") ? 0 : 1);
  const order = items.map((b, i) => [b, i]).sort((a, b) => direct(a[0]) - direct(b[0]) || a[1] - b[1]);
  const rep = new Map(); // 키 → [대표 항목, 원래 순서]
  const solo = [];
  for (const [b, i] of order) {
    const t = norm(b.title);
    if (!t) { solo.push([b, i]); continue; }
    const k = t + "|" + (b.date || "");
    const hit = rep.get(k);
    if (!hit) rep.set(k, [b, i]);
    else if (b.source && !String(hit[0].source || "").includes(b.source)) hit[0] = { ...hit[0], source: `${hit[0].source || ""} · 같은 자료: ${b.source}` };
  }
  return [...rep.values(), ...solo].sort((a, b) => a[1] - b[1]).map((x) => x[0]);
}

export const terms = (q) => q.trim().split(/\s+/).filter(Boolean).map((t) => t.toLowerCase());
export const matchAll = (hay, ts) => {
  const s = hay.toLowerCase();
  return ts.every((t) => s.includes(t));
};

/** 기준서 출처: 원본 제정기관 / 수집 경로 */
export function standardSource(group) {
  switch (group) {
    case "K-IFRS":
    case "일반기업회계기준":
      return "한국회계기준원 / 회계위키 경유";
    case "회계감사기준":
      return "한국공인회계사회 / 회계위키 경유";
    case "내부회계관리제도":
      return "내부회계관리제도운영위원회 / 회계위키 경유";
    case "기타 기준서":
      return "한국회계기준원(KASB·KSSB) / 직접 연결(kasb.or.kr)";
    default:
      return "회계위키 경유";
  }
}

/** 회사명 → DART 검색어: ㈜·(주)·주식회사와 '(現 …)' 같은 괄호 설명을 뗀다. 가려진 이름(○○○)이면 빈 문자열. */
export function dartQuery(raw) {
  const text = String(raw || "");
  // 이름을 가린 표기(○○○·□□□·OOO·XXX 등 두 글자 이상 이어진 가림 기호)가 들어 있으면 찾을 수 없으므로 검색 링크를 만들지 않는다.
  if (/[○◯◌●□■◎☆★△▲▽▼◇◆♧♣♤♠♡♥♢♦]{2,}|\bO{2,}\b|\bX{2,}\b|[Oo]{3,}|[Xx]{3,}/.test(text)) return "";
  const s = text.replace(/\([^)]*\)/g, " ").replace(/㈜|주식회사/g, "").replace(/\s+/g, " ").trim();
  return /[0-9A-Za-z가-힣]/.test(s) ? s : "";
}

export function caseButtons(company, open) {
  const q = dartQuery(company);
  return h("div", { class: "case-btns" },
    q ? h("a", { class: "btn sm ghost", href: "#/dart?q=" + encodeURIComponent(q), title: "기업 개황 및 공시(DART)에서 찾기" }, "기업개황 등") : null,
    h("button", { class: "btn sm", type: "button", onclick: open }, "세부내용"));
}
