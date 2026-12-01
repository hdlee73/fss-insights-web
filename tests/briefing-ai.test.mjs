import assert from "node:assert/strict";
import { pickEdition } from "../js/lib/briefing-ai.js";
const ed = (k, ...r) => ({ edition: k, generatedKst: r[0], bullets: ["가", "나"], indices: [], issues: [] });
const T = (s) => { const m = /^(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d)$/.exec(s); return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] - 9, +m[5]); };
const d = { morning: ed("morning", "2026-12-01 07:05"), noon: ed("noon", "2026-12-01 13:05") };
assert.equal(pickEdition(d, T("2026-12-01 14:00")).edition, "noon");
assert.equal(pickEdition({ morning: d.morning, noon: null }, T("2026-12-01 10:00")).edition, "morning");
assert.equal(pickEdition({ morning: d.morning, noon: ed("noon", "2026-11-30 13:05") }, T("2026-12-01 08:00")).edition, "morning"); // 어제 장중판은 건너뜀
assert.equal(pickEdition({ morning: d.morning, noon: null }, T("2026-12-02 14:00")), null); // 하루 넘으면 숨김
assert.equal(pickEdition({ noon: ed("noon", "2026-12-01 13:05") }, T("2026-12-02 01:00")), null); // 다른 날 장중판 숨김
assert.equal(pickEdition(null, 0), null);
console.log("briefing-ai ok");
