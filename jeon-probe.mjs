// 「전재수」 새 조건 포착률 측정 (2026-12-30) — 네이버 검색 API 변경(2027-01-25 16시: 20건씩·최대 200건·관련도순만) 대비.
// 질문: 지금 방식(최신순)으로 잡아 둔 최근 기사가, 새 조건(관련도순)으로는 "시간이 얼마나 지나야" "몇 건째까지 훑어야" "어떤 검색어로" 잡히는가.
//   정답지 = archive/jeon/ 의 최근 48시간 기사(지금 방식이 실제로 잡은 것). 발송·상태 저장 없음. 네이버 호출은 한 번 실행에 검색어 수 × 10회.
// 사용: NAVER_ID·NAVER_SECRET 환경변수, node jeon-probe.mjs   (QUERIES="전재수|전재수 부산시장" 로 검색어를 바꿀 수 있다)
import fs from "node:fs";
const { NAVER_ID, NAVER_SECRET } = process.env;
if (!NAVER_ID || !NAVER_SECRET) { console.error("NAVER_ID·NAVER_SECRET 가 필요합니다"); process.exit(1); }
const H = { "X-NCP-APIGW-API-KEY-ID": NAVER_ID, "X-NCP-APIGW-API-KEY": NAVER_SECRET };
const API = "https://naverapihub.apigw.ntruss.com/search/v1/news";
const QUERIES = (process.env.QUERIES || "전재수|전재수 부산시장|전재수 시장|부산시장 전재수|전재수 부산").split("|").map(s => s.trim()).filter(Boolean);
const HOURS = Number(process.env.HOURS || 48);
const strip = s => String(s || "").replace(/<[^>]+>/g, "").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;|&apos;/g, "'");
const normU = u => String(u || "").replace(/^https?:\/\/(www\.)?/, "").replace(/#.*$/, "").replace(/\/$/, "");
const sleep = ms => new Promise(r => setTimeout(r, ms));
let calls = 0, errors = 0; const errSamples = [];
async function naver(q, start) {
  calls++;
  try {
    const r = await fetch(`${API}?query=${encodeURIComponent(q)}&display=20&start=${start}&sort=sim`, { headers: H });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !Array.isArray(j.items)) { errors++; if (errSamples.length < 5) errSamples.push(`${q} s=${start} → HTTP ${r.status} ${JSON.stringify(j).slice(0, 120)}`); return null; }
    return j;
  } catch (e) { errors++; if (errSamples.length < 5) errSamples.push(`${q}: ${e.message}`); return null; }
}
// 정답지: 최근 HOURS시간에 보도된 색인 기사
const now = Date.now(), truth = new Map();
for (const f of fs.readdirSync("archive/jeon").filter(f => f.endsWith(".jsonl")).sort().slice(-4)) {
  for (const l of fs.readFileSync("archive/jeon/" + f, "utf8").split("\n").filter(Boolean)) {
    try {
      const r = JSON.parse(l); const pub = Date.parse(r.pub); if (!(now - pub < HOURS * 3600e3) || pub > now) continue;
      const rec = truth.get(normU(r.url)) || { t: r.t, ageH: (now - pub) / 3600e3, hit: {} };
      truth.set(normU(r.url), rec); if (r.link) truth.set(normU(r.link), rec);
    } catch {}
  }
}
const rows = [...new Set(truth.values())];
// 새 조건으로 검색어마다 200건까지
const recent = {};   // 검색어 → 관련도순 200건 가운데 최근 기사 수
for (const q of QUERIES) {
  recent[q] = { got: 0, recent: 0, notInIndex: 0 };
  for (let p = 0; p < 10; p++) {
    const j = await naver(q, 1 + p * 20); if (!j || !j.items.length) break;
    j.items.forEach((it, i) => {
      const rank = p * 20 + i + 1; recent[q].got++;
      const rec = truth.get(normU(it.originallink)) || truth.get(normU(it.link));
      if (rec && !(rec.hit[q] <= rank)) rec.hit[q] = rank;
      const pub = Date.parse(it.pubDate);
      if (now - pub < HOURS * 3600e3) { recent[q].recent++; if (!rec && !/옥천/.test(strip(it.title) + strip(it.description))) recent[q].notInIndex++; }
    });
    if (j.items.length < 20) break;
    await sleep(150);
  }
}
const BUCKETS = [[0, 1], [1, 3], [3, 6], [6, 12], [12, 24], [24, 48]].filter(b => b[0] < HOURS);
const pct = (a, b) => b ? `${Math.round(a / b * 100)}% (${a}/${b})` : "-";
const lines = [`## 「전재수」 새 조건 포착률 — ${new Date(now + 9 * 3600e3).toISOString().slice(0, 16).replace("T", " ")} KST`, "",
  `정답지: 지금 방식이 잡은 최근 ${HOURS}시간 기사 ${rows.length}건 · 네이버 호출 ${calls}회 · 오류 ${errors}회${errSamples.length ? " — " + errSamples.join(" / ") : ""}`, "",
  "### 검색어별 — 정답지 기사 중 새 조건으로 잡힌 비율(훑은 깊이별)", "| 검색어 | 20건 | 60건 | 100건 | 200건 | 관련도순 결과 중 최근 기사 | 그중 색인에 없는 것 |", "|---|---|---|---|---|---|---|"];
const out = { at: new Date(now).toISOString(), hours: HOURS, truth: rows.length, calls, errors, errSamples, byQuery: {}, byAge: [], union: {} };
for (const q of QUERIES) {
  const w = n => rows.filter(r => r.hit[q] <= n).length;
  out.byQuery[q] = { d20: w(20), d60: w(60), d100: w(100), d200: w(200), ...recent[q] };
  lines.push(`| ${q} | ${pct(w(20), rows.length)} | ${pct(w(60), rows.length)} | ${pct(w(100), rows.length)} | ${pct(w(200), rows.length)} | ${recent[q].recent}/${recent[q].got} | ${recent[q].notInIndex} |`);
}
const any = (r, n) => QUERIES.some(q => r.hit[q] <= n);
out.union = { d20: rows.filter(r => any(r, 20)).length, d60: rows.filter(r => any(r, 60)).length, d200: rows.filter(r => any(r, 200)).length };
lines.push(`| **검색어 전부 합침** | ${pct(out.union.d20, rows.length)} | ${pct(out.union.d60, rows.length)} | - | ${pct(out.union.d200, rows.length)} | | |`);
lines.push("", "### 기사 나이별 — 보도된 지 얼마나 지나야 잡히는가", `| 보도 후 경과 | 기사 수 | 「${QUERIES[0]}」 20건 | 「${QUERIES[0]}」 200건 | 검색어 전부 200건 |`, "|---|---|---|---|---|");
for (const [a, b] of BUCKETS) {
  const g = rows.filter(r => r.ageH >= a && r.ageH < b), q0 = QUERIES[0];
  const row = { from: a, to: b, n: g.length, q0d20: g.filter(r => r.hit[q0] <= 20).length, q0d200: g.filter(r => r.hit[q0] <= 200).length, union200: g.filter(r => any(r, 200)).length };
  out.byAge.push(row);
  lines.push(`| ${a}~${b}시간 | ${g.length} | ${pct(row.q0d20, g.length)} | ${pct(row.q0d200, g.length)} | ${pct(row.union200, g.length)} |`);
}
const missed = rows.filter(r => !any(r, 200)).sort((x, y) => x.ageH - y.ageH);
out.missed = missed.slice(0, 40).map(r => ({ ageH: +r.ageH.toFixed(1), t: r.t }));
lines.push("", `### 어느 검색어로도 200건 안에 없던 기사 ${missed.length}건 중 앞 15건`, ...missed.slice(0, 15).map(r => `- ${r.ageH.toFixed(1)}시간 전 · ${r.t}`));
// (12/30) 카카오(다음) 웹문서 검색 대조 — 뉴스 전용 검색은 없지만 최신순(sort=recency)이 있다. 기사가 실제로 섞여 나오는지 재 본다.
//   저장소 비밀값 KAKAO_REST_KEY 가 없으면 이 부분만 건너뛴다. 한 번에 50건 × 4쪽 = 검색어마다 4회.
const KAKAO = process.env.KAKAO_REST_KEY;
if (!KAKAO) lines.push("", "### 카카오(다음) 웹문서 검색 — 건너뜀(KAKAO_REST_KEY 없음)");
else {
  const kq = (process.env.KAKAO_QUERIES || "전재수|전재수 부산시장").split("|").map(s => s.trim()).filter(Boolean);
  lines.push("", "### 카카오(다음) 웹문서 검색 — 최신순 200건", "| 검색어 | 받은 문서 | 그중 최근 " + HOURS + "시간 | 정답지 기사 중 잡힌 것 | 가장 최근 문서 | 오류 |", "|---|---|---|---|---|---|");
  out.kakao = {}; const kHit = new Set(), hosts = {};
  for (const q of kq) {
    let got = 0, rec = 0, err = "", newest = 0; const hit = new Set();
    for (let page = 1; page <= 4; page++) {
      try {
        const r = await fetch(`https://dapi.kakao.com/v2/search/web?query=${encodeURIComponent(q)}&sort=recency&size=50&page=${page}`, { headers: { Authorization: `KakaoAK ${KAKAO}` } });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || !Array.isArray(j.documents)) { err = `HTTP ${r.status} ${String(j.message || j.msg || "").slice(0, 60)}`; break; }
        for (const d of j.documents) {
          got++; const t = Date.parse(d.datetime); if (t > newest) newest = t;
          if (now - t < HOURS * 3600e3) { rec++; try { const h = new URL(d.url).host.replace(/^www\./, ""); hosts[h] = (hosts[h] || 0) + 1; } catch {} }
          const m = truth.get(normU(d.url)); if (m) { hit.add(m); kHit.add(m); }
        }
        if (j.meta && j.meta.is_end) break;
      } catch (e) { err = e.message; break; }
      await sleep(150);
    }
    out.kakao[q] = { got, recent: rec, hit: hit.size, newestMinAgo: newest ? Math.round((now - newest) / 60e3) : null, err };
    lines.push(`| ${q} | ${got} | ${rec} | ${pct(hit.size, rows.length)} | ${newest ? Math.round((now - newest) / 60e3) + "분 전" : "-"} | ${err || "-"} |`);
  }
  const both = rows.filter(r => any(r, 200) || kHit.has(r)).length;
  out.kakaoUnion = { kakao: kHit.size, naverNewOrKakao: both, onlyKakao: rows.filter(r => !any(r, 200) && kHit.has(r)).length };
  lines.push("", `카카오가 잡은 정답지 기사: ${pct(kHit.size, rows.length)} · 네이버 새 조건이 놓친 것 중 카카오가 잡은 것: ${out.kakaoUnion.onlyKakao}건 · 둘을 합치면 ${pct(both, rows.length)}`,
    `카카오 최근 문서의 출처 상위: ${Object.entries(hosts).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([h, n]) => `${h} ${n}`).join(", ") || "-"}`);
}
const text = lines.join("\n");
console.log(text);
fs.writeFileSync("jeon-probe-result.json", JSON.stringify(out, null, 1));
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, text + "\n");
