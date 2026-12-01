// AI 시황 요약: Claude 예약 작업이 하루 두 번(07:00 아침판·13:00 국내 장중판) 만들어 올리는 briefing.json을 읽는다.
// 수치(지수·환율·수급)는 시세 API 값을 그대로 담고, AI는 문장과 뉴스 선정만 맡는다. 오래된 자료는 보여 주지 않는다.
const URL = "https://raw.githubusercontent.com/hdlee73/FSS_insights/briefing-data/briefing.json";
const H = 3600e3;

/** 'YYYY-MM-DD HH:MM'(KST)로 적힌 생성 시각을 ms로 바꾼다. */
const kstMs = (s) => { const m = /^(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d)$/.exec(s || ""); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] - 9, +m[5]) : NaN; };
const kstDay = (ms) => new Date(ms + 9 * H).toISOString().slice(0, 10);

/** 지금 보여 줄 판을 고른다: 오늘 만든 장중판 → 직전 30시간 안의 아침판 → 없으면 null(카드 숨김). */
export function pickEdition(data, now = Date.now()) {
  const ok = (e, maxAge) => { const t = kstMs(e?.generatedKst); return e && Array.isArray(e.bullets) && e.bullets.length && Number.isFinite(t) && now - t >= -H && now - t < maxAge ? e : null; };
  const noon = ok(data?.noon, 10 * H);
  if (noon && kstDay(kstMs(noon.generatedKst)) === kstDay(now)) return noon;
  return ok(data?.morning, 30 * H);
}

export async function loadBriefingAi() {
  const r = await fetch(URL + "?t=" + Math.floor(Date.now() / 600000), { cache: "no-store" });
  if (!r.ok) throw new Error("briefing " + r.status);
  return pickEdition(await r.json());
}

export const stampText = (e) => e.generatedKst.replace(/-/g, ".") + " KST 생성" + (e.basis ? " · " + e.basis : "");
