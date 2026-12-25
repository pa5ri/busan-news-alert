// 나이틀리 오케스트레이터: 수집 → 엑셀 생성 → 텔레그램 전송
// 사용: node run.mjs [YYYYMMDD]  (생략 시 오늘 KST)
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { sendDocument, sendMessage } from "./telegram.mjs";

const dateArg = process.argv[2] || "";

console.log("① 수집…");
execSync(`node scrape.mjs ${dateArg}`.trim(), { stdio: "inherit" });
console.log("② 엑셀 생성…");
execSync("node build_matrix.mjs", { stdio: "inherit" });

const data = JSON.parse(readFileSync("data/broadcasters.json", "utf8"));
const sources = data.sources;                      // v2: {date, sources}
const dDash = data.date;                           // YYYY-MM-DD
const d = new Date(dDash + "T12:00:00+09:00");
const days = ["일","월","화","수","목","금","토"];
const dateStr = `${dDash.replace(/-/g,".")}(${days[d.getDay()]})`;
const fstamp = dDash.replace(/-/g,"");

const byName = Object.fromEntries(sources.map(s => [s.source, s]));
const central = ["KBS 뉴스9","MBC 뉴스데스크","SBS 8뉴스","JTBC 뉴스룸","TV조선 뉴스9"];
const busan   = ["KBS부산 뉴스9","부산MBC 뉴스데스크","KNN 뉴스아이","SBS 부산관련"];
// (12/17 사용자) 지면(내일 자 예고)·온라인 결산은 뺐다 — 중앙방송·부산방송만.
const cnt = n => byName[n]?.items.length || 0;
const total = [...central, ...busan].reduce((a,n)=>a+cnt(n), 0);
const line = n => {
  const s = byName[n];
  const warn = s?.note && s.items.length === 0 && !/\(정상\)$/.test(s.note) ? " ⚠" : "";
  const kwN = kwHits.filter(h => h._main && h._source === s?.source).length;   // (2026-10-23) 매체별 전재수 언급 수를 옆에 — 0건이면 생략
  return `· ${s?.label || n}: ${cnt(n)}건${kwN ? ` <b>(언급 ${kwN}건)</b>` : ""}${warn}`;
};
// "(정상)"으로 끝나는 노트는 안내(ℹ️)로, 나머지는 경고(⚠)로 표시
const notes = sources.filter(s => s.note).map(s => `${/\(정상\)$/.test(s.note) ? "ℹ️" : "⚠"} ${s.source}: ${s.note}`).join("\n");
const KW = data.keywords || [];
// 같은 리포트가 메인뉴스 칸과 24시간 검색에 함께 잡히면 한 번만 센다(제목 앞 14자 비교). 순서는 중앙방송 → 부산방송 → 그 밖(24시간 검색).
const kwSeen = new Set();
const GROUP_ORDER = ["중앙방송", "부산방송"];
const gi = g => { const i = GROUP_ORDER.indexOf(g); return i < 0 ? GROUP_ORDER.length : i; };
const kwHits = [...sources].sort((a, b) => gi(a.group) - gi(b.group)).flatMap(s => s.items.filter(it => it.kw).map(it => ({ src: it.srcName || s.source, ...it, _source: s.source, _main: GROUP_ORDER.includes(s.group) })))
  .filter(h => { const k = String(h.title).replace(/^\[[^\]]*\]\s*/, "").replace(/[^0-9A-Za-z가-힣]/g, "").slice(0, 14); if (kwSeen.has(k)) return false; kwSeen.add(k); return true; });
// (12/25) 합계와 방송사별 (언급 n건)의 합이 어긋나 보이던 문제: 합계에는 메인뉴스 목록에 없는 방송사 홈페이지 기사(24시간 검색)도 들어간다.
//   → 합계 옆에 내역을 적고, 방송사별 숫자도 아래 링크 목록(중복 제거 뒤)과 같은 기준으로 센다.
const kwMain = kwHits.filter(h => h._main).length, kwOther = kwHits.length - kwMain;
// (12/25) 사후 검증용 기록 — 합계·방송사별 숫자·링크 목록이 서로 맞는지 실행 기록만 보고 따질 수 있게 전부 남긴다.
{
  const marked = sources.flatMap(s => s.items.filter(it => it.kw).map(it => ({ source: s.source, title: it.title })));
  console.log(` [언급 검증] 표시된 기사 ${marked.length}건 → 같은 제목 정리 뒤 ${kwHits.length}건 (메인뉴스 ${kwMain} + 메인뉴스 밖 ${kwOther})`);
  for (const s of sources) { const n = kwHits.filter(h => h._source === s.source).length; if (n) console.log(`   · ${s.source}: ${n}건`); }
  kwHits.forEach((h, i) => console.log(`   ${i + 1}. [${h.src}] ${String(h.title).slice(0, 60)} | ${h.url}`));
  const kept = new Set(kwHits.map(h => h.url));
  for (const s of sources) for (const it of s.items) if (it.kw && !kept.has(it.url)) console.log(`   (같은 제목이라 뺌) [${it.srcName || s.source}] ${String(it.title).slice(0, 60)} | ${it.url}`);
}
const kwLine = KW.length ? `🔎 <b>${KW.join("·")} 언급: ${kwHits.length}건</b>${kwOther ? ` (메인뉴스 ${kwMain} + 메인뉴스 밖 방송사 기사 ${kwOther})` : ""}` : "";

const summary = [
  `📡 <b>${dateStr} 뉴스 모니터링</b>  총 ${total}건`,
  kwLine,
  ``,
  `[중앙방송]`, ...central.map(line),
  ``,
  `[부산방송]`, ...busan.map(line),
  notes ? `\n${notes}` : "",
].join("\n").trim();

// 전재수 언급 리포트: 집계 아래에 「[매체] 제목 / 주소」로 붙여 한 장으로 보낸다(12/17 사용자).
//   주소는 제목 뒤에 숨기지 않고 글자 그대로 — 복사해 붙이기 쉽게. 전량을 싣는다(그전엔 따로 한 장, 25건에서 잘랐다).
const esc = s => String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
const cleanUrl = u => String(u).replace(/&recCode=.*$/, "").replace(/&invenCode=.*$/, "");
const blocks = (KW.length ? kwHits : []).map((h, i) => `${i+1}. [${esc(h.src)}] ${esc(String(h.title).replace(/\s+/g, " ").trim())}\n${esc(cleanUrl(h.url))}`);
const linkHead = `🔗 <b>${KW.join("·")} 언급 링크</b>`;
const full = blocks.length ? `${summary}\n\n${linkHead}\n\n${blocks.join("\n\n")}` : summary;
const visible = t => t.replace(/<[^>]+>/g, "").replace(/&(amp|lt|gt);/g, "&").length;   // 텔레그램 한도는 태그를 뺀 보이는 글자 기준

const file = `부산_뉴스모니터링_${fstamp}.xlsx`;
console.log("③ 텔레그램 전송…");
if (visible(full) <= 1000) {
  // 엑셀 설명글 한도(1,024자) 안이면 엑셀 한 장에 집계와 링크를 모두 싣는다
  await sendDocument(file, full);
} else {
  // 언급이 많아 설명글 한도를 넘는 날: 집계+링크를 글 한 장으로(4,096자 한도, 넘치면 이어서) 보내고 엑셀은 한 줄 설명으로 뒤에 붙인다
  const pages = [summary + (blocks.length ? `\n\n${linkHead}` : "")];
  for (const b of blocks) { const k = pages.length - 1; if (visible(pages[k]) + b.length + 2 > 3800) pages.push(`${linkHead} (이어서)\n\n${b}`); else pages[k] += "\n\n" + b; }
  for (const p of pages) await sendMessage(p);
  await sendDocument(file, `📎 ${dateStr} 방송 뉴스 전체 목록(엑셀)`);
}

// (2026-11-02) 언급 기사 가운데 시장 인터뷰를 〈인터뷰〉 방으로 교차 발송.
// 계기: 10/31 JTBC 뉴스룸 「[인터뷰] '부캉이' 힘입어 전재수…」 — 이 보고엔 '언급 1건'으로 잡혔는데, 실시간 루프는 본문 조회 실패로 인터뷰 방에서 빠뜨림.
// 실시간 루프가 이미 보낸 링크(state.json ivSent)는 건너뛴다. 실패해도 밤 보고에는 영향이 없다.
try { await crossInterview(kwHits); } catch (e) { console.log("인터뷰 교차 확인 실패:", e.message); }
console.log("완료:", file);

async function crossInterview(hits) {
  const group = process.env.TG_TOPIC_GROUP; let topics = {};
  try { topics = JSON.parse(process.env.TG_TOPICS || "{}"); } catch {}
  if (!group || !topics["인터뷰"] || !hits.length) return;
  const { interviewCheck } = await import("../interview.mjs");
  let sent = new Set(); try { sent = new Set(JSON.parse(readFileSync("../state.json", "utf8")).ivSent || []); } catch {}
  // 방송사 원문 링크 → 실시간 루프가 쌓는 전재수 색인(archive/jeon)에서 같은 기사의 네이버 링크를 찾는다(JTBC 등은 원문 본문이 스크립트로 그려져 못 읽음)
  const jeon = [];
  for (const dd of [dDash, new Date(d.getTime() + 86400e3).toISOString().slice(0, 10)])
    try { for (const l of readFileSync(`../archive/jeon/${dd}.jsonl`, "utf8").split("\n")) if (l) jeon.push(JSON.parse(l)); } catch {}
  // 국제신문 key=20261106.22001005는 통째로 한 토큰이다 — 숫자를 나누면 앞의 날짜만으로 같은 날 다른 기사와 잘못 이어진다(11/5 수정)
  const ids = u => { const k = String(u).match(/key=([\d.]+)/); return new Set(k ? [k[1]] : (String(u).match(/[A-Za-z]{0,3}\d{6,}/g) || [])); };
  const naverOf = u => { const a = ids(u); if (!a.size) return ""; const r = jeon.find(j => [...ids(j.url)].some(x => a.has(x))); return r && /n\.news\.naver\.com/.test(r.link || "") ? r.link : ""; };
  const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const seenNow = new Set();
  for (const h of hits) {
    const nv = naverOf(h.url); const link = nv || h.url;
    const key = link.replace(/[?#].*$/, ""), orig = String(h.url || "").replace(/[?#].*$/, "");
    if (!key || seenNow.has(key) || [...sent].some(s => s.replace(/[?#].*$/, "") === key || (orig && s.includes(orig)))) continue;
    seenNow.add(key);
    await new Promise(r => setTimeout(r, 800));   // (11/22) 천천히 — 연달아 읽다 429로 판별을 못 한 건이 있었다
    const c = await interviewCheck(link, String(h.src).split(/[ (]/)[0]);
    console.log(`  인터뷰 교차 확인: ${String(h.title).slice(0, 40)} → ${c.ok ? "인터뷰" : "아님"}(${c.why})`);
    if (!c.ok || process.env.DRY_IV) continue;
    const text = `🎤 <b>[인터뷰 · 밤 보고 교차 확인]</b> <b>${esc(h.title)}</b>\n<i>${esc(h.src)}</i>\n${link}`;
    const r = await fetch(`https://api.telegram.org/bot${process.env.TG_BOT_TOKEN}/sendMessage`, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: group, message_thread_id: topics["인터뷰"], text, parse_mode: "HTML" }) }).then(r => r.json());
    console.log(`  → 인터뷰 방 ${r.ok ? "발송" : "실패: " + r.description}`);
  }
}
