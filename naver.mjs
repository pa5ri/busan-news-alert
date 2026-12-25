// 네이버 뉴스 검색 공통 호출부 — 모든 네이버 호출은 여기를 거친다(2026-12-25).
// 네이버가 2027-01-25 16시(KST)부터 조건을 바꾼다: 한 번에 20건·시작 위치 181까지·최신순 없음(관련도순만)·하루 5,000건.
// 그 시각이 되면 이 파일이 스스로 새 조건으로 바꿔 부른다(아무도 손대지 않아도 오류가 나지 않게).
//   · 미리 새 조건으로 돌려 보려면 저장소 변수 NAVER_MODE=new, 억지로 옛 조건이면 old.
//   · 새 조건에서는 하루 호출을 세어 4,000건에서 그날 호출을 멈춘다(한도 5,000건, 계수 오차 여유).
const ENDPOINT = "https://naverapihub.apigw.ntruss.com/search/v1/news";
const SWITCH_AT = Date.parse("2027-01-25T16:00:00+09:00");
export const NAVER_DAILY_STOP = 4000, NAVER_DAILY_WARN = 3500;

export const naverMode = () => {
  const m = (process.env.NAVER_MODE || "").trim();
  if (m === "new" || m === "old") return m;
  return Date.now() >= SWITCH_AT ? "new" : "old";
};

// 하루 호출 수·연속 실패 — alert.mjs가 state.json에 실어 다음 회차로 넘긴다.
export const naverStat = { day: "", n: 0, failRun: 0, lastStatus: 0, lastWhy: "", lastOkAt: 0, stopped: false };
const kstDay = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
export function loadNaverStat(saved) {
  if (saved && saved.day === kstDay()) { naverStat.day = saved.day; naverStat.n = saved.n || 0; }
  naverStat.lastOkAt = (saved && saved.lastOkAt) || 0;
}
export const dumpNaverStat = () => ({ day: naverStat.day, n: naverStat.n, lastOkAt: naverStat.lastOkAt });

async function one(headers, query, display, start, sort) {
  const today = kstDay();
  if (naverStat.day !== today) { naverStat.day = today; naverStat.n = 0; naverStat.stopped = false; }
  if (naverMode() === "new" && naverStat.n >= NAVER_DAILY_STOP) { naverStat.stopped = true; return { ok: false, status: 0, items: [], skipped: true }; }
  naverStat.n++;
  const u = `${ENDPOINT}?query=${encodeURIComponent(query)}&display=${display}&start=${start}${sort ? `&sort=${sort}` : ""}`;
  try {
    const r = await fetch(u, { headers });
    naverStat.lastStatus = r.status;
    if (!r.ok) { naverStat.failRun++; let why = ""; try { const e = await r.json(); why = String(e.errorMessage || e.message || "").slice(0, 80); } catch {} naverStat.lastWhy = why; return { ok: false, status: r.status, items: [], why }; }
    const j = await r.json();
    if (!Array.isArray(j.items)) { naverStat.failRun++; return { ok: false, status: r.status, items: [], why: String(j.errorMessage || j.message || "items 없음").slice(0, 80) }; }
    naverStat.failRun = 0; naverStat.lastWhy = ""; naverStat.lastOkAt = Date.now();
    return { ok: true, status: r.status, items: j.items };
  } catch (e) { naverStat.failRun++; naverStat.lastStatus = 0; return { ok: false, status: 0, items: [], why: e.message }; }
}

/**
 * 뉴스 검색 한 묶음.
 * @param headers  네이버 인증 머리글
 * @param query    검색어
 * @param offset   앞에서 건너뛸 건수(옛 조건의 start-1: 0, 100, 200 …)
 * @param newWant  새 조건에서 읽을 건수(20 단위, 기본 20). 옛 조건에서는 언제나 100건·최신순.
 * @returns {{ok, status, items, skipped?, why?}}  새 조건에서 창(200건)을 넘는 offset은 빈 결과로 끝을 알린다.
 */
export async function naverNews(headers, query, { offset = 0, newWant = 20 } = {}) {
  if (naverMode() === "old") return one(headers, query, 100, offset + 1, "date");
  const items = []; let last = { ok: true, status: 200, items: [] };
  for (let got = 0; got < newWant; got += 20) {
    const start = offset + got + 1;
    if (start > 181) break;                       // 새 조건의 창 끝
    last = await one(headers, query, 20, start, "");
    if (!last.ok) return { ...last, items };
    items.push(...last.items);
    if (last.items.length < 20) break;
  }
  return { ok: true, status: last.status, items };
}
