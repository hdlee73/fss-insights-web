// 금융시장 동향 및 거시경제 지표: 증시동향(지수·환율·금리·원자재), 관심종목, 국내 금융 통계(한국은행 ECOS), 거시경제 지표(한국은행 ECOS), 자본시장 통계(금투협).
// 앱의 MarketScreen.kt를 옮겼다. 화면이 열려 있는 동안 장중·24시간 지표가 있으면 현재가를 사용자가 고른 주기(기본 5초, 3·5·10초 중 선택)로(장 밖이면 30초마다) 새로 읽고, 그래프(분봉)는 20초마다 읽는다.
import { setHeader } from "../app.js";
import { heatmapPanel } from "../lib/heatmap.js";
import { etfHeatmapPanel } from "../lib/heatmap-etf.js";
import { canPoll, dialog, errorText, forget, onResume, h, icon, iconButton, skeleton, store, toast } from "../core.js";
import {
  INDEX_CHOICES, KOREA_INDEXES, DEFAULT_WATCH, MACRO_CATALOG, STAT_CATALOG, changeOf, deltaText, history, indexSelection, intraday, investors,
  loadKofia, kofiaUpdate, loadStats, macroBriefingSelection, macroSelection, saveMacroBriefing, saveMacroSelection, periodLabel, POLL_CHOICES, pollSec, savePollSec, priceText, quote, quoteTimeText, saveIndexSelection, saveStatSelection, search, sparkline, yearChart, statDelta, statSelection, statText, tint,
  UP, DOWN, staleLimit, approxMoney,
} from "../lib/market.js";

/** 1년 전(첫 종가) 대비 현재가 방향 색. 현재가가 없으면 마지막 종가로 비교한다. */
function yearColor(closes, price) {
  const now = price > 0 ? price : closes[closes.length - 1];
  return now > closes[0] ? UP : now < closes[0] ? DOWN : "var(--muted)";
}

const watchList = () => store.get("market.watch", DEFAULT_WATCH);
const saveWatch = (l) => store.set("market.watch", l);

// 숨었던 탭(절전·화면 꺼짐)이 다시 보이거나 연결이 돌아오면 번호를 올린다. 숨기 전에 보낸 요청의 늦은 응답(수 시간 전 시세)을 버리는 데 쓴다.
let resumeGen = 0;
const bumpGen = () => { if (canPoll()) resumeGen++; };
document.addEventListener("visibilitychange", bumpGen);
addEventListener("online", bumpGen);

/** 지수 칸 하나(넓은 칸은 코스피·코스닥: 투자자별 순매수 포함). 반환한 update()로 값만 바꾼다. */
export function indexTile(it, { wide = false, intradayMode = true, showInvestors = false } = {}) {
  const nm = h("div", { class: "nm" }, it.name);
  const px = h("div", { class: "px" }, "—");
  const dl = h("div", { class: "dl" }, "전일 대비 —");
  const ts = h("div", { class: "qts" });
  const chart = h("div", { class: "ch" });
  const inv = showInvestors ? h("div", { class: "inv" }) : null;
  const el = wide
    ? h("div", { class: "tile" }, h("div", { class: "tt" }, h("div", null, nm, px), chart), dl, ts, inv)
    : h("div", { class: "tile" }, nm, px, dl, ts, chart, inv);
  let live = false;
  let invBusy = false;
  async function updateInv() {
    if (!inv || invBusy) return;
    invBusy = true;
    try {
      const f = await investors(it.symbol);
      if (!el.isConnected) return;
      const cell = (label, v) => h("div", null, label, h("b", { style: { color: tint(v) } }, Number.isFinite(v) ? (v > 0 ? "+" : "") + Math.round(v).toLocaleString("ko-KR") : "—"));
      inv.title = "코스피·코스닥 각각 KRX(한국거래소)와 NXT(넥스트레이드)의 투자자별 순매수액을 NAVER 증권 자료로 합산한 값입니다." + (f.partial ? " 현재 " + f.partial + "." : f.note ? " 현재 " + f.note + "." : "");
      inv.replaceChildren(h("small", null, "투자자별 순매수(억원·KRX+NXT 합산)" + (f.partial ? " ※" + f.partial : f.note ? " ※" + f.note : "")), h("div", { class: "r" }, cell("개인", f.personal), cell("외국인", f.foreign), cell("기관계", f.institutional)));
    } catch {
      /* 이번에 못 읽어도 화면에 있던 값은 지우지 않는다(다음 갱신 때 다시 시도) */
    } finally {
      invBusy = false;
    }
  }
  async function update() {
    const gen = resumeGen;
    let q;
    try {
      q = await quote(it.symbol);
    } catch {
      dl.textContent = "시세 없음";
      return false;
    }
    if (!el.isConnected) return true;
    if (gen !== resumeGen) return false; // 숨은 사이 도착한 오래된 응답은 버린다(바로 새로 읽는다)
    const ch = changeOf(q);
    px.textContent = priceText(it, q.price);
    dl.textContent = deltaText(it, q) || "전일 대비 —";
    ts.textContent = quoteTimeText(q) ? "시세 기준 " + quoteTimeText(q) : "";
    dl.style.color = tint(ch);
    const color = ch > 0 ? UP : ch < 0 ? DOWN : "var(--muted)";
    try {
      if (intradayMode) {
        const d = await intraday(it.symbol, q.previous, q.price);
        if (gen !== resumeGen) return false;
        // 앱처럼 전 거래일 흐름(회색)을 왼쪽에, 오늘 흐름을 오른쪽에 함께 그린다.
        chart.replaceChildren(sparkline(d.points, { height: 30, color, baseline: d.previous, prev: d.prevPoints, open: d.open, bars: d.live ? d.bars : 0 }));
        live = !!d.live;
        const age = Date.now() - (q.at || 0);
        // CME 선물(=F)·야후 지수(니케이·항셍·상하이 등 약 15분 지연)는 3분만 넘어도 지연 분을 표시한다.
        const stale = d.live && q.at && age > staleLimit(it.symbol, q.source);
        nm.replaceChildren(it.name, d.status ? h("span", { class: "stag" + (d.status === "장중" ? " live" : "") }, d.status) : "",
          stale ? h("span", { class: "stag" }, "지연 " + Math.round(age / 60000) + "분") : "");
        el.title = `${q.source || ""} · 시세 기준 ${q.at ? new Date(q.at).toLocaleString("ko-KR", { hour12: false, month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "—"}`;
      } else {
        const hh = await history(it.symbol);
        // 1년 그래프는 1년 전 가격 대비(현재가 기준)로 색을 정한다: 올랐으면 빨강, 내렸으면 파랑.
        chart.replaceChildren(yearChart(it, hh.closes, hh.dates, { color: yearColor(hh.closes, q.price) }));
        nm.replaceChildren(it.name);
      }
    } catch {
      chart.replaceChildren();
    }
    updateInv(); // 투자자 순매수는 NAVER 응답이 늦어도 다른 값 갱신을 막지 않도록 기다리지 않고 따로 읽는다.
    return true;
  }
  return { el, update, get live() { return live; } };
}

function subhead(title, ...actions) {
  return h("div", { class: "subhead" }, h("h2", null, title), ...actions);
}
const soft = (label, onclick, on = false) => h("button", { class: "pill sm" + (on ? " on" : ""), type: "button", onclick }, label);

export async function render(root, params, ctx) {
  const refreshBtn = iconButton("refresh-cw", "시세 새로고침", () => {
    forget("q:");
    forget("i:");
    forget("stats:");
    forget("kofia");
    forget("hm:");
    ctx.go({}, { replace: true });
  });
  setHeader("금융시장 동향 및 거시경제 지표", "지수·환율·금리·거시경제 지표를 한눈에", [refreshBtn]);

  // ---- 증시동향 ----
  // 현재가 갱신 주기(3·5·10초). 누를 때마다 다음 값으로 바뀌고, 바로 다음 갱신부터 적용된다.
  const pollBtn = soft("갱신: " + pollSec() + "초", () => {
    const next = POLL_CHOICES[(POLL_CHOICES.indexOf(pollSec()) + 1) % POLL_CHOICES.length];
    savePollSec(next);
    pollBtn.textContent = "갱신: " + next + "초";
    toast(`장중 시세를 ${next}초마다 새로 읽습니다.`);
    stamped();
  });
  const indexMode = store.get("market.indexIntraday", true);
  root.append(subhead("증시동향",
    soft(indexMode ? "그래프: 당일" : "그래프: 1년", () => (store.set("market.indexIntraday", !indexMode), ctx.go({}, { replace: true }))),
    pollBtn,
    soft("지표 선택", async () => {
      if (await pickIndexes()) ctx.go({}, { replace: true });
    })));
  const sel = indexSelection();
  const chosen = INDEX_CHOICES.filter((x) => sel.market.includes(x.symbol));
  const wide = chosen.filter((x) => KOREA_INDEXES.some((k) => k.symbol === x.symbol));
  const small = chosen.filter((x) => !wide.includes(x));
  const tiles = [];
  if (!chosen.length) root.append(h("p", { class: "note card" }, "표시할 지표가 없습니다. ‘지표 선택’에서 고르세요."));
  if (wide.length) {
    const row = h("div", { class: "tiles wide2" });
    for (const it of wide) {
      const t = indexTile(it, { wide: true, intradayMode: indexMode, showInvestors: true });
      tiles.push(t);
      // 코스피·코스닥 칸 바로 아래에 시가총액 히트맵(기본 펼침, 숨기기 가능)을 붙인다.
      const market = it.symbol === "^KS11" ? "KOSPI" : it.symbol === "^KQ11" ? "KOSDAQ" : null;
      if (market) {
        row.classList.add("hm-cols");
        row.append(h("div", { class: "hm-col" }, t.el, heatmapPanel(market, { alive: () => ctx.alive() }).el));
      } else row.append(t.el);
    }
    root.append(row);
    // 코스피·코스닥 히트맵 아래에 두 칸을 합친 전체 폭으로 ETF 히트맵(분류별·브랜드 배지)을 붙인다.
    if (row.classList.contains("hm-cols")) root.append(h("div", { class: "hm-etfwrap" }, etfHeatmapPanel({ alive: () => ctx.alive() }).el));
  }
  if (small.length) {
    const row = h("div", { class: "tiles" });
    for (const it of small) {
      const t = indexTile(it, { intradayMode: indexMode });
      tiles.push(t);
      row.append(t.el);
    }
    root.append(row);
  }
  root.append(h("p", { class: "note", style: { marginTop: "6px" } }, "해외 지수·환율은 지연될 수 있음 · 그래프는 " + (indexMode ? "당일(장 마감 후엔 직전 거래일) 흐름" : "최근 1년 추이")));

  // ---- 관심종목 ----
  const watchMode = store.get("market.watchIntraday", true);
  const editing = params.edit === "1";
  const watch = watchList();
  root.append(subhead(`관심종목 ${watch.length}`,
    soft(watchMode ? "그래프: 당일" : "그래프: 1년", () => (store.set("market.watchIntraday", !watchMode), ctx.go(params, { replace: true }))),
    soft(editing ? "완료" : "편집", () => ctx.go({ edit: editing ? null : "1" }, { replace: true }), editing),
    soft("+ 종목", async () => {
      const it = await addInstrument(watch.map((w) => w.symbol));
      if (it) (saveWatch([...watchList(), it]), ctx.go(params, { replace: true }));
    })));
  const grid = h("div", { class: "watch" });
  const cells = [];
  const watchLive = [];
  if (!watch.length) root.append(h("p", { class: "note card" }, "표시할 종목을 추가해 주세요."));
  else root.append(grid);
  watch.forEach((it, i) => {
    const nm = h("div", { class: "nm" }, it.name);
    const px = h("div", { class: "px" }, "—");
    const dl = h("div", { class: "dl" }, "—");
    const ts = h("div", { class: "qts" });
    const chart = h("div");
    const cell = h("div", { class: "wc" }, nm, px, dl, ts, chart,
      editing ? h("div", { class: "ed" },
        i > 0 ? iconButton("arrow-up", "앞으로", () => {
          const l = watchList();
          l.splice(i - 1, 0, l.splice(i, 1)[0]);
          saveWatch(l);
          ctx.go(params, { replace: true });
        }) : null,
        iconButton("trash-2", "삭제", async () => {
          if (await dialog({ title: "관심종목 삭제", text: `${it.name}을(를) 관심종목에서 삭제할까요?`, ok: "삭제", danger: true })) {
            saveWatch(watchList().filter((w) => w.symbol !== it.symbol));
            ctx.go(params, { replace: true });
          }
        })) : null);
    grid.append(cell);
    const wlive = { v: false };
    watchLive.push(wlive);
    cells.push(async () => {
      try {
        const q = await quote(it.symbol);
        const ch = changeOf(q);
        px.textContent = priceText(it, q.price);
        dl.textContent = deltaText(it, q) || "—";
        ts.textContent = quoteTimeText(q) ? "시세 기준 " + quoteTimeText(q) : "";
        dl.style.color = tint(ch);
        const color = ch > 0 ? UP : ch < 0 ? DOWN : "var(--muted)";
        if (watchMode) {
          const d = await intraday(it.symbol, q.previous, q.price);
          wlive.v = !!d.live;
          chart.replaceChildren(sparkline(d.points, { height: 26, color, baseline: d.previous, bars: d.live ? d.bars : 0 }));
        } else {
          const hh = await history(it.symbol);
          chart.replaceChildren(yearChart(it, hh.closes, hh.dates, { color: yearColor(hh.closes, q.price) }));
        }
      } catch {
        if (px.textContent === "—") dl.textContent = "시세 없음";
      }
    });
  });

  // ---- 국내 금융 통계 ----
  const stats = h("div");
  root.append(subhead("국내 금융 통계(한국은행 ECOS)", soft("통계 선택", async () => {
    if (await pickStats()) ctx.go(params, { replace: true });
  })), stats, h("p", { class: "note", style: { marginTop: "6px" } }, "한국은행 ECOS 기준. 기준금리는 직전 변경 대비, 나머지는 직전 관측값 대비."));
  drawStats(stats, statSelection().market);

  // ---- 거시경제 지표 ----
  const macro = h("div");
  root.append(subhead("거시경제 지표(한국은행 ECOS)", soft("지표 선택", async () => {
    if (await pickMacro()) ctx.go(params, { replace: true });
  })), macro, h("p", { class: "note", style: { marginTop: "6px" } }, "한국은행 ECOS 기준. 분기·월 지표는 발표 주기에 따라 갱신되며, 직전 관측값 대비 변화를 보입니다. 물가 상승률은 전년동월비, 성장률은 전기비입니다."));
  drawStats(macro, macroSelection(), { catalog: MACRO_CATALOG, emptyText: "표시할 지표가 없습니다. ‘지표 선택’에서 고르세요." });

  // ---- 자본시장 통계 ----
  const kofia = h("div", { class: "kofia-cols" });
  root.append(subhead("자본시장 통계(금투협)", soft("항목 선택", async () => {
    if (await pickKofia()) ctx.go(params, { replace: true });
  })), kofia, h("p", { class: "note", style: { marginTop: "6px" } }, "금융투자협회 종합통계 포털 기준. 직전 영업일(신규펀드는 직전 조회일) 대비 증감."));
  drawKofia(kofia);

  root.append(h("p", { class: "note", style: { margin: "18px 0 4px" } }, "공개 시세 기반이라 지연되거나 중단될 수 있습니다. 국내는 NAVER(실시간), 해외·환율은 Yahoo Finance(종목에 따라 지연될 수 있음). 나스닥100선물 등 CME 선물은 거래소 규정상 무료 시세가 약 10분 지연됩니다. 투자자별 순매수는 코스피·코스닥 각각 KRX와 NXT(넥스트레이드) 값을 NAVER 증권에서 받아 합산한 금액입니다(한쪽만 집계되면 그 사실을 표시). 각 칸에 마우스를 올리면 시세 기준 시각이 보입니다."));
  const stamp = h("p", { class: "note", style: { margin: "0 0 4px" } }, "");
  root.append(stamp);

  // 첫 표시 뒤 주기적으로 새로 읽는다(화면을 떠나면 멈춘다).
  // 장중이거나 24시간 거래 지표가 있으면 현재가를 고른 주기(기본 5초)마다(그래프는 20초마다) 읽고, 모두 장 밖이면 30초마다만 읽는다.
  const all = () => Promise.all([...tiles.map((t) => t.update()), ...cells.map((f) => f())]);
  const anyLive = () => tiles.some((t) => t.live) || watchLive.some((w) => w.v);
  const stamped = () => {
    const live = anyLive();
    stamp.textContent = `마지막 갱신 ${new Date().toTimeString().slice(0, 8)} · ${live ? `장중·24시간 지표가 있어 ${pollSec()}초마다 갱신 중` : "모두 장 밖이라 30초마다 확인 중"}`;
  };
  await all();
  stamped();
  let last = Date.now(), busy = false, stale = false;
  const off = onResume(() => { stale = true; }); // 숨었던 탭이 다시 보이거나 연결이 돌아오면 기다리지 않고 한 번 바로 갱신
  const timer = setInterval(async () => {
    if (!ctx.alive()) return clearInterval(timer), off();
    if (!canPoll()) return (stale = true); // 숨은 탭·오프라인에서는 서버를 읽지 않는다
    if (busy) return;
    const live = anyLive();
    const now = Date.now();
    if (!stale && now - last < (live ? pollSec() * 1000 : 30_000) - 200) return;
    stale = false;
    busy = true;
    last = now;
    try {
      forget("q:"); // 그래프(분봉)는 20초 캐시라 자동으로 그 간격으로만 다시 읽는다.
      await all();
      stamped();
    } finally {
      busy = false;
    }
  }, 1000);
}

export async function drawStats(box, ids, { compact = false, catalog = STAT_CATALOG, emptyText = "표시할 통계가 없습니다. ‘통계 선택’에서 고르세요." } = {}) {
  const macro = catalog === MACRO_CATALOG;
  const groupOf = (id) => catalog.find((s) => s.id === id)?.group || "기타";
  box.replaceChildren(h("div", { class: "note card" }, "통계를 불러오는 중입니다…"));
  if (!ids.length) return box.replaceChildren(h("p", { class: "note card" }, emptyText));
  let r;
  try {
    r = await loadStats(catalog.map((s) => s.id).filter((id) => ids.includes(id)));
  } catch (e) {
    return box.replaceChildren(h("p", { class: "note card", style: { color: "var(--danger)" } }, "통계를 서버에서 받지 못했습니다. " + errorText(e)));
  }
  const visible = catalog.map((d) => ids.includes(d.id) && r.items.find((x) => x.id === d.id)).filter(Boolean);
  const absent = catalog.filter((d) => ids.includes(d.id) && !r.items.some((x) => x.id === d.id));
  const groups = new Map();
  for (const it of visible) {
    const g = groupOf(it.id);
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(it);
  }
  const cell = (it) => {
    const ch = it.previous != null ? it.value - it.previous : null;
    return h("div", { class: "sc" }, h("div", { class: "nm" }, it.name), h("div", { class: "pd" }, periodLabel(it.period) + " 기준"),
      h("b", null, statText(it, it.value)), h("div", { class: "dl", style: { color: tint(ch) } }, statDelta(it) || "직전 값 —"));
  };
  box.replaceChildren(...[
    visible.length ? h("div", { class: "stats" }, [...groups].map(([g, rows]) => [compact ? null : h("div", { class: "g" }, g), h("div", { class: "cells" }, rows.map(cell))])) : h("p", { class: "note card" }, macro ? "거시경제 지표를 받지 못했습니다. 서버 업데이트 전이거나 한국은행 ECOS 응답이 없을 수 있습니다." : "통계를 서버에서 받지 못했습니다."),
    absent.length && visible.length ? h("p", { class: "note", style: { color: "var(--danger)", marginTop: "6px" } }, "받지 못한 통계: " + absent.map((d) => d.name + (r.reasons[d.id] ? ` [${r.reasons[d.id]}]` : "")).join("; ")) : null].filter(Boolean));
}

async function drawKofia(box, preset = null) {
  if (!preset) box.replaceChildren(h("div", { class: "card" }, skeleton(4), h("p", { class: "note" }, "자본시장 통계를 불러오는 중입니다. 금융투자협회 응답이 느리면 최대 10초가량 걸릴 수 있어요.")));
  let all = preset;
  try {
    if (!all) {
      all = await loadKofia();
      // 서버 자료를 먼저 그리고, 직접 수집이 뒤에서 성공하면 최신 값으로 한 번 더 그린다.
      kofiaUpdate()?.then((fresh) => fresh && box.isConnected && drawKofia(box, fresh));
    }
  } catch (e) {
    const why = e && (e.status === 522 || e.status === 504) ? "금융투자협회(FreeSIS) 서버가 응답하지 않습니다." : "";
    return box.replaceChildren(h("div", { class: "note card" }, "자본시장 통계를 불러오지 못했습니다. " + why + " 잠시 뒤 다시 시도해 주세요. ",
      soft("다시 시도", () => drawKofia(box))));
  }
  const hidden = new Set(store.get("market.kofiaHidden", []));
  const groups = all.map((g) => ({ ...g, sections: g.sections.map((s) => ({ ...s, items: s.items.filter((i) => !hidden.has(i.key)) })).filter((s) => s.items.length) })).filter((g) => g.sections.length);
  if (!groups.length) return box.replaceChildren(h("p", { class: "note card" }, "표시할 항목이 없습니다. ‘항목 선택’에서 고르세요."));
  const sharedAt = all.sharedAt ? new Date(all.sharedAt) : null;
  const stale = sharedAt && Date.now() - sharedAt.getTime() > 6 * 3600_000;
  box.replaceChildren(...[...groups.map((g) => h("div", { class: "stats kofia" }, h("div", { class: "g" }, g.title),
    g.sections.map((s) => [
      h("div", { class: "sh" }, h("span", null, s.title + (s.asOf ? ` (${s.asOf})` : "")), h("span", { class: "note" }, s.unit)),
      s.items.map((i) => h("div", { class: "row" }, h("span", null, i.name), h("div", null, h("b", null, i.value), approxMoney(String(i.value).replace(/,/g, ""), s.unit) ? h("div", { class: "note" }, approxMoney(String(i.value).replace(/,/g, ""), s.unit)) : null,
        h("div", { class: "dl", style: { color: tint(i.change) } }, i.change != null ? (i.change > 0 ? "▲" : i.change < 0 ? "▼" : "") + Math.abs(i.change).toLocaleString("ko-KR", { maximumFractionDigits: 0 }) : i.changeText)))),
    ]))), sharedAt ? h("p", { class: "note", style: stale ? { color: "var(--danger)" } : null },
      "금융투자협회 종합통계 기준 · 자료 시각 " + sharedAt.toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }) +
      (stale ? " · 최신 값이 아닐 수 있어요. 새로고침을 눌러 다시 확인해 보세요." : "")) : null].filter(Boolean));
}

/** 두 칸(시장동향 / 브리핑) 체크 목록. rows: [{key, label, group}] */
function pickTable(rows, a, b, labels = ["시장동향", "브리핑"]) {
  const box = h("div", { class: "pick-list" });
  let lastGroup = null;
  const inputs = [];
  for (const r of rows) {
    if (r.group && r.group !== lastGroup) {
      lastGroup = r.group;
      box.append(h("div", { class: "ph" }, h("span", { style: { flex: 1 } }, r.group), h("span", { class: "pc" }, labels[0]), b ? h("span", { class: "pc" }, labels[1]) : null));
    }
    const ca = h("input", { type: "checkbox" });
    ca.checked = a.has(r.key);
    const cb = b ? h("input", { type: "checkbox" }) : null;
    if (cb) cb.checked = b.has(r.key);
    inputs.push([r.key, ca, cb]);
    box.append(h("label", { class: "pr" }, h("span", null, r.label), h("span", { class: "pc" }, ca), b ? h("span", { class: "pc" }, cb) : null));
  }
  return { box, read: () => ({ a: inputs.filter(([, x]) => x.checked).map(([k]) => k), b: inputs.filter(([, , y]) => y?.checked).map(([k]) => k) }) };
}

async function pickIndexes() {
  const sel = indexSelection();
  const groupOfIndex = (s) => (KOREA_INDEXES.some((k) => k.symbol === s) ? "국내" : /=X|DX-Y/.test(s) ? "환율" : /\^(TNX|FVX|TYX)/.test(s) ? "금리" : /^NQ=F$/.test(s) ? "해외 지수" : /=F|-USD/.test(s) ? "원자재·코인" : "해외 지수");
  const order = ["국내", "해외 지수", "환율", "금리", "원자재·코인"];
  const rows = [...INDEX_CHOICES].sort((x, y) => order.indexOf(groupOfIndex(x.symbol)) - order.indexOf(groupOfIndex(y.symbol))).map((x) => ({ key: x.symbol, label: x.name, group: groupOfIndex(x.symbol) }));
  const t = pickTable(rows, new Set(sel.market), new Set(sel.briefing));
  if (!(await dialog({ title: "지표 선택", body: [h("div", { class: "note" }, "금융시장 동향과 오늘의 브리핑에 보일 지표를 고릅니다."), t.box], ok: "저장", wide: true }))) return false;
  const r = t.read();
  saveIndexSelection({ market: r.a, briefing: r.b });
  return true;
}

async function pickStats() {
  const sel = statSelection();
  const t = pickTable(STAT_CATALOG.map((s) => ({ key: s.id, label: s.name, group: s.group })), new Set(sel.market), new Set(sel.briefing));
  if (!(await dialog({ title: "통계 선택", body: [h("div", { class: "note" }, "금융시장 동향과 오늘의 브리핑에 보일 통계를 고릅니다."), t.box], ok: "저장", wide: true }))) return false;
  const r = t.read();
  saveStatSelection({ market: r.a, briefing: r.b });
  return true;
}

async function pickMacro() {
  const t = pickTable(MACRO_CATALOG.map((s) => ({ key: s.id, label: s.name, group: s.group })), new Set(macroSelection()), new Set(macroBriefingSelection()));
  if (!(await dialog({ title: "거시경제 지표 선택", body: [h("div", { class: "note" }, "금융시장 동향과 오늘의 브리핑에 보일 거시경제 지표를 고릅니다. 금융시장 동향 기본은 실질GDP 성장률·소비자물가 상승률·실업률·경상수지, 브리핑 기본은 소비자물가 상승률·실업률입니다."), t.box], ok: "저장", wide: true }))) return false;
  const r = t.read();
  saveMacroSelection(r.a);
  saveMacroBriefing(r.b);
  return true;
}

async function pickKofia() {
  let all;
  try {
    all = await loadKofia();
  } catch {
    toast("자본시장 통계를 아직 받지 못했습니다.");
    return false;
  }
  const hidden = new Set(store.get("market.kofiaHidden", []));
  const rows = all.flatMap((g) => g.sections.flatMap((s) => s.items.map((i) => ({ key: i.key, label: i.name, group: `${g.title} · ${s.title}` }))));
  const t = pickTable(rows, new Set(rows.map((r) => r.key).filter((k) => !hidden.has(k))), null, ["표시"]);
  if (!(await dialog({ title: "표시할 항목 선택", body: t.box, ok: "저장", wide: true }))) return false;
  const shown = new Set(t.read().a);
  store.set("market.kofiaHidden", rows.map((r) => r.key).filter((k) => !shown.has(k)));
  return true;
}

/** 종목 검색 창. 고른 종목 또는 null. */
function addInstrument(owned) {
  return new Promise((resolve) => {
    let picked = null;
    const input = h("input", { type: "search", placeholder: "이름 또는 코드 (예: 삼성전자, AAPL, QQQ)" });
    const list = h("div", { class: "pick-list", style: { minHeight: "120px" } });
    const run = async () => {
      const q = input.value.trim();
      if (!q) return;
      list.replaceChildren(h("div", { class: "pr note" }, "검색 중…"));
      try {
        const items = (await search(q)).filter((x) => !owned.includes(x.symbol));
        list.replaceChildren(...(items.length ? items.slice(0, 30).map((x) => h("button", { type: "button", class: "pr", style: { width: "100%", border: 0, background: "none", textAlign: "left", cursor: "pointer", font: "inherit" }, onclick: () => {
          picked = x;
          document.querySelector(".modal-back form")?.requestSubmit();
        } }, h("span", null, x.name), h("span", { class: "note" }, `${x.symbol} · ${x.type}`))) : [h("div", { class: "pr note" }, "검색 결과가 없습니다.")]));
      } catch (e) {
        list.replaceChildren(h("div", { class: "pr note", style: { color: "var(--danger)" } }, errorText(e)));
      }
    };
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") (e.preventDefault(), run());
    });
    dialog({
      title: "관심종목 추가",
      body: [h("div", { class: "search" }, icon("search"), input, h("button", { class: "btn sm", type: "button", onclick: run }, "검색")), list, h("div", { class: "note" }, "국내 주식·ETF는 NAVER, 해외는 Yahoo Finance에서 찾습니다.")],
      ok: "닫기",
      cancel: null,
    }).then(() => {
      if (picked) toast(`${picked.name}을(를) 담았습니다.`);
      resolve(picked);
    });
    setTimeout(() => input.focus(), 30);
  });
}
