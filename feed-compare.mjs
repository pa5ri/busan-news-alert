// 수집 경로 비교 시험 (2026-12-24) — 네이버 검색 API 변경(2027-01-25 16시: display 최대 20 · start 최대 181 · 최신순 폐지) 대비.
// 텔레그램 발송·상태 저장 없이, 한 회차(기본 50분) 동안 2분마다 세 경로를 나란히 읽어 "지금 방식이 잡는 새 기사를 새 경로가 얼마나 잡는지"만 잰다.
//   기준  : 지금 방식(최신순 100건)
//   경로 A: 네이버 새 조건(관련도순 20건씩, 최대 200건) — 검색어별, 몇 쪽째에서 잡혔는지도 기록
//   경로 B: 언론사 직접 수집(feeds.mjs의 공식 RSS, 5분마다) — (12/25) 구글 뉴스 RSS는 뺐다: 구글이 자동 접근을 막아 둔 경로라 쓰지 않기로 함
// 사용: NAVER_ID·NAVER_SECRET 환경변수, node feed-compare.mjs  (DUR_MIN=50 INTERVAL_SEC=120 PAGES=10)
import { writeFileSync, appendFileSync } from "node:fs";
import { categorize } from "./category.mjs";
import { collectFeeds } from "./feeds.mjs";

const { NAVER_ID, NAVER_SECRET } = process.env;
if (!NAVER_ID || !NAVER_SECRET) { console.error("NAVER_ID / NAVER_SECRET 환경변수가 필요합니다."); process.exit(1); }
const H = { "X-NCP-APIGW-API-KEY-ID": NAVER_ID, "X-NCP-APIGW-API-KEY": NAVER_SECRET };
const DUR_MIN = Number(process.env.DUR_MIN || 50), INTERVAL = Number(process.env.INTERVAL_SEC || 120) * 1000, PAGES = Number(process.env.PAGES || 3);   // (12/25) 좁은 검색어는 3쪽(60건)까지, 「부산」은 2쪽만 — 한 회차 약 600건
const API = "https://naverapihub.apigw.ntruss.com/search/v1/news";
const sleep = ms => new Promise(r => setTimeout(r, ms));
const strip = s => String(s || "").replace(/<[^>]+>/g, "").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;|&apos;/g, "'");
const keyOf = it => String(it.originallink || it.link || "").trim();
const normT = t => strip(t).replace(/\[[^\]]*\]|\([^)]*\)/g, "").replace(/[^0-9A-Za-z가-힣]/g, "").slice(0, 18);

// 기준(지금 방식)으로 볼 검색어와, 새 조건으로 시험할 검색어
const BASE_Q = ["부산", "전재수", "박홍배", "이성권"];
const NEW_Q = ["부산", "부산시", "부산시장", "전재수", "부산시의회", "박홍배", "이성권"];

let calls = 0, errors = 0; const errSamples = [];
async function naver(q, display, start, sort) {
  calls++;
  const u = `${API}?query=${encodeURIComponent(q)}&display=${display}&start=${start}${sort ? `&sort=${sort}` : ""}`;
  try {
    const r = await fetch(u, { headers: H });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !Array.isArray(j.items)) { errors++; if (errSamples.length < 5) errSamples.push(`${q} d=${display} s=${start} sort=${sort || "-"} → HTTP ${r.status} ${JSON.stringify(j).slice(0, 160)}`); return null; }
    return j;
  } catch (e) { errors++; if (errSamples.length < 5) errSamples.push(`${q}: ${e.message}`); return null; }
}
const normU = u => String(u || "").replace(/^https?:\/\/(www\.)?/, "").replace(/#.*$/, "").replace(/\/$/, "");
const fUrl = new Map();        // 직접 수집: 주소 → poll
let feedLast = 0, feedOk = "";

const base = Object.fromEntries(BASE_Q.map(q => [q, new Map()]));   // 검색어 → key → {t, poll, cat, titleHit, pubMs}
const simSeen = new Map();     // key → {poll, hits:{검색어: 처음 잡힌 순위}}
const simTitle = new Map();    // 제목 앞 18자 → poll (다른 매체가 같은 기사를 실은 경우까지 치는 느슨한 대조)
const gSeen = new Map();       // 제목 앞 18자 → poll
let gFail = 0, gPolls = 0;
const probe = {};

const t0 = Date.now(); let poll = 0;
// 시작할 때 한 번: 정렬을 안 주면 무엇이 오는지, 관련도순 1쪽의 기사가 얼마나 최근 것인지
{
  const a = await naver("부산", 20, 1, "sim"), b = await naver("부산", 20, 1, "");
  const ages = (a?.items || []).map(it => Math.round((Date.now() - new Date(it.pubDate)) / 60000));
  probe.simAgesMin = ages; probe.noSortSameAsSim = !!(a && b && a.items.map(keyOf).join() === b.items.map(keyOf).join());
  probe.total = a?.total;
  console.log(`[탐색] 관련도순 1쪽 20건의 나이(분): ${ages.join(", ")}`);
  console.log(`[탐색] 정렬을 생략한 결과가 관련도순과 같은가: ${probe.noSortSameAsSim}`);
}

while (Date.now() - t0 < DUR_MIN * 60000) {
  const started = Date.now();
  // 기준: 지금 방식
  for (const q of BASE_Q) {
    const j = await naver(q, 100, 1, "date");
    for (const it of j?.items || []) {
      const k = keyOf(it); if (!k || base[q].has(k)) continue;
      const t = strip(it.title);
      base[q].set(k, { t, poll, titleHit: t.includes(q), pubMs: +new Date(it.pubDate), cat: q === "부산" ? categorize({ t, ctx: strip(it.description).slice(0, 300), nlink: it.link, url: it.originallink }) : "" });
    }
  }
  // 경로 A: 새 조건
  for (const q of NEW_Q) {
    for (let p = 0; p < (q === "부산" ? 2 : PAGES); p++) {
      const j = await naver(q, 20, 1 + p * 20, "sim");
      const items = j?.items || [];
      items.forEach((it, i) => {
        const k = keyOf(it); if (!k) return;
        const rank = p * 20 + i + 1;
        let e = simSeen.get(k); if (!e) { e = { poll, hits: {} }; simSeen.set(k, e); }
        if (!(q in e.hits)) e.hits[q] = rank;
        const nt = normT(it.title); if (nt.length >= 8 && !simTitle.has(nt)) simTitle.set(nt, poll);
      });
      if (items.length < 20) break;
      await sleep(60);
    }
  }
  // 경로 B: 언론사 직접 수집 (매체당 5분에 한 번)
  if (Date.now() - feedLast >= 5 * 60000) {
    feedLast = Date.now(); gPolls++;
    try {
      const { items, report } = await collectFeeds();
      feedOk = `${report.filter(r => r.ok).length}/${report.length}`;
      if (!items.length) gFail++;
      for (const it of items) {
        const u = normU(it.link); if (!fUrl.has(u)) fUrl.set(u, poll);
        const nt = normT(it.title); if (nt.length >= 8 && !gSeen.has(nt)) gSeen.set(nt, poll);
      }
    } catch { gFail++; }
  }
  console.log(`[${new Date().toISOString().slice(11, 19)}] ${poll}회차 — 기준(부산) 누적 ${base["부산"].size} · 새 조건 누적 ${simSeen.size} · 직접 수집 누적 ${gSeen.size} · 호출 ${calls} · 오류 ${errors}`);
  poll++;
  const wait = INTERVAL - (Date.now() - started);
  if (wait > 0 && Date.now() - t0 + wait < DUR_MIN * 60000) await sleep(wait); else if (wait > 0) break;
}

// ---- 집계: 시험 도중에 새로 나타난 기사(0회차에 이미 있던 것은 제외)만 대상 ----
const pct = (a, b) => b ? `${Math.round(a / b * 100)}% (${a}/${b})` : "- (0건)";
const out = { startedAt: new Date(t0).toISOString(), polls: poll, calls, errors, errSamples, probe, google: { polls: gPolls, fail: gFail }, groups: {}, narrow: {}, missed: [] };
const fresh = [...base["부산"].entries()].filter(([, v]) => v.poll > 0).map(([k, v]) => ({ k, ...v }));
const evalGroup = (name, rows) => {
  const within = n => rows.filter(r => { const e = simSeen.get(r.k); return e && e.hits["부산"] <= n; }).length;
  const anyQ = rows.filter(r => simSeen.has(r.k)).length;
  const narrowOnly = rows.filter(r => { const e = simSeen.get(r.k); return e && Object.keys(e.hits).some(q => q !== "부산"); }).length;
  const simT = rows.filter(r => simSeen.has(r.k) || simTitle.has(normT(r.t))).length;
  const gU = rows.filter(r => fUrl.has(normU(r.k))).length;                       // 같은 기사(주소 일치)
  const g = rows.filter(r => fUrl.has(normU(r.k)) || gSeen.has(normT(r.t))).length;   // 같은 제목의 다른 매체 기사까지
  const both = rows.filter(r => simSeen.has(r.k) || simTitle.has(normT(r.t)) || fUrl.has(normU(r.k)) || gSeen.has(normT(r.t))).length;
  out.groups[name] = { n: rows.length, sim20: within(20), sim60: within(60), sim100: within(100), sim200: within(200), simAnyQuery: anyQ, simNarrowQueries: narrowOnly, simIncludingSameTitle: simT, feedSameArticle: gU, feed: g, combined: both };
  return `| ${name} | ${rows.length} | ${pct(within(20), rows.length)} | ${pct(within(40), rows.length)} | ${pct(narrowOnly, rows.length)} | ${pct(gU, rows.length)} | ${pct(g, rows.length)} | ${pct(both, rows.length)} |`;
};
const lines = [];
lines.push(`## 수집 경로 비교 — ${new Date(t0 + 9 * 3600e3).toISOString().slice(0, 16).replace("T", " ")} KST 시작, ${poll}회차`);
lines.push(`네이버 호출 ${calls}건 · 오류 ${errors}건 · 직접 수집 ${gPolls}회(빈 회차 ${gFail}) · 응답한 피드 ${feedOk}`);
// 대조가 제대로 되는지 보는 기준선: 시작할 때 이미 있던 기사(0회차)는 관련도순에도 있어야 정상
const old0 = [...base["부산"].entries()].filter(([, v]) => v.poll === 0).map(([k]) => k);
lines.push(`대조 기준선 — 시작 때 이미 있던 「부산」 기사 ${old0.length}건 중 관련도순에도 있던 것: ${old0.filter(k => simSeen.has(k)).length}건 (0이면 대조 방식 자체를 의심)`);
lines.push(`관련도순 1쪽 기사 나이(분): ${(probe.simAgesMin || []).join(", ")} · 정렬 생략 = 관련도순: ${probe.noSortSameAsSim}`);
if (errSamples.length) lines.push("오류 예: " + errSamples.join(" / "));
lines.push("", "### 「부산」 — 지금 방식이 시험 중 새로 잡은 기사를 새 경로가 잡은 비율", "| 묶음 | 새 기사 | 네이버 새 조건 1쪽(20) | 2쪽(40) | 좁은 검색어로 | 직접 수집(같은 기사) | 직접 수집(같은 제목 포함) | 합쳐서 |", "|---|---|---|---|---|---|---|---|");
lines.push(evalGroup("전체", fresh));
lines.push(evalGroup("제목에 부산", fresh.filter(r => r.titleHit)));
lines.push(evalGroup("본문에만 부산", fresh.filter(r => !r.titleHit)));
for (const c of [...new Set(fresh.map(r => r.cat))].sort()) lines.push(evalGroup(`분야: ${c}`, fresh.filter(r => r.cat === c)));
lines.push("", "### 좁은 검색어 — 지금 방식(최신순 100)의 새 기사를 새 조건(관련도순)이 잡은 비율", "| 검색어 | 새 기사 | 1쪽(20) | 2쪽(40) | 3쪽(60) |", "|---|---|---|---|---|");
for (const q of BASE_Q.filter(q => q !== "부산")) {
  const rows = [...base[q].entries()].filter(([, v]) => v.poll > 0).map(([k]) => k);
  const w = n => rows.filter(k => { const e = simSeen.get(k); return e && e.hits[q] <= n; }).length;
  out.narrow[q] = { n: rows.length, sim20: w(20), sim40: w(40), sim60: w(60) };
  lines.push(`| ${q} | ${rows.length} | ${pct(w(20), rows.length)} | ${pct(w(40), rows.length)} | ${pct(w(60), rows.length)} |`);
}
const missed = fresh.filter(r => r.titleHit && !simSeen.has(r.k) && !simTitle.has(normT(r.t)) && !fUrl.has(normU(r.k)) && !gSeen.has(normT(r.t)));
out.missed = missed.slice(0, 60).map(r => ({ cat: r.cat, t: r.t, url: r.k }));
lines.push("", `### 어느 경로로도 못 잡은 기사(제목에 부산) ${missed.length}건 중 앞 25건`, ...missed.slice(0, 25).map(r => `- [${r.cat}] ${r.t}`));
const text = lines.join("\n");
console.log("\n" + text);
writeFileSync("feed-compare-result.json", JSON.stringify(out, null, 1));
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text + "\n");
