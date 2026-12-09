// 부산시청(집행부) 입법예고 누적 게시(2026-12-09, 사용자 요청): 민선 9기(2026-07-01~) 시청 입법예고를 오래된 순서로 「시청 입법예고」 방에 올린다.
// 실행: node city-law-backfill.mjs [--since 2026-07-01] [--send] [--after-date YYYY.MM.DD --after-sno N] [--limit N]
//   --send 없으면 시험(카드만 city-law-preview.txt에 저장, 텔레그램 발송 없음).
//   --send: env TG_BOT_TOKEN · TG_TOPIC_GROUP · CITY_THREAD 필요. 알림 없이 3.3초 간격(그룹 분당 20건 한도), 429면 retry_after만큼 쉼.
//   도중에 끊기면 로그의 마지막 「공고일 번호」를 --after-date / --after-sno로 넘겨 이어서.
import { writeFileSync, appendFileSync } from "node:fs";
import { listCityLaw, buildCityLawCard } from "./ordinance.mjs";

const args = process.argv.slice(2);
const arg = (k, d = "") => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const SINCE = arg("--since", "2026-07-01"), SEND = args.includes("--send"), LIMIT = Number(arg("--limit", 0)) || Infinity;
const AFTER_DATE = arg("--after-date"), AFTER_SNO = Number(arg("--after-sno", 0));
const { TG_BOT_TOKEN, TG_TOPIC_GROUP, CITY_THREAD } = process.env;
if (SEND && !(TG_BOT_TOKEN && TG_TOPIC_GROUP && CITY_THREAD)) { console.error("발송 모드엔 TG_BOT_TOKEN·TG_TOPIC_GROUP·CITY_THREAD가 필요"); process.exit(1); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
const PREVIEW = "city-law-preview.txt";
if (!SEND) writeFileSync(PREVIEW, "");

let sent = 0, failed = 0;
async function post(text, label) {
  if (!SEND) { appendFileSync(PREVIEW, `\n────────── ${label}\n${text.replace(/<a href="[^"]+">/g, "").replace(/<\/?[abi]>/g, "")}\n`); sent++; return true; }
  for (let i = 0; i < 5; i++) {
    const j = await fetch(`https://api.telegram.org/bot${TG_BOT_TOKEN}/sendMessage`, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: TG_TOPIC_GROUP, message_thread_id: Number(CITY_THREAD), text, parse_mode: "HTML", disable_web_page_preview: true, disable_notification: true }) }).then(r => r.json()).catch(e => ({ ok: false, description: e.message }));
    if (j.ok) { sent++; await sleep(3300); return true; }
    const wait = j.parameters?.retry_after;
    if (wait) { console.log(`  429 — ${wait}초 대기`); await sleep((wait + 1) * 1000); continue; }
    console.log(`  발송 실패(${label}): ${j.description}`); await sleep(3000);
  }
  failed++; return false;
}
const retry = async (fn, label) => { for (let i = 0; i < 6; i++) { try { return await fn(); } catch (e) { console.log(`  ${label} 읽기 실패(${i + 1}/6): ${e.message}`); await sleep(Math.min(10000 * (i + 1), 60000)); } } return null; };

const since = SINCE.replace(/-/g, ".");
// 목록은 두 번 읽어 합친다 — 시청 사이트가 가끔 빈 쪽을 돌려줘(ordinance.mjs cityLawPage 주석) 한 번만 읽으면 과거분이 잘릴 수 있다
const pass1 = await retry(() => listCityLaw(since), "목록"), pass2 = await retry(() => listCityLaw(since), "목록(대조)");
if (!pass1 || !pass2) { console.error("목록을 읽지 못함"); process.exit(1); }
const all = [...new Map([...pass1, ...pass2].map(p => [p.sno, p])).values()];
console.log(`목록 대조: 1차 ${pass1.length}건 · 2차 ${pass2.length}건 → 합쳐 ${all.length}건${pass1.length !== pass2.length ? "  ⚠ 두 번의 결과가 달랐음" : ""}`);
const after = (a, b) => a.date.localeCompare(b.date) || a.sno - b.sno;
const posts = all.sort(after).filter(p => !AFTER_DATE || after(p, { date: AFTER_DATE, sno: AFTER_SNO }) > 0);
const kinds = {}; for (const p of posts) { const k = /규칙/.test(p.title) && !/조례안\s*입법/.test(p.title) ? "규칙안" : "조례안"; kinds[k] = (kinds[k] || 0) + 1; }
console.log(`시청 입법예고 ${posts.length}건(${since} 이후)`, kinds);
if (!AFTER_DATE) await post(`🏢 <b>부산시청 입법예고 — 민선 9기 누적</b>\n${SINCE} 이후 시장이 낸 조례·규칙안 입법예고 ${posts.length}건(${Object.entries(kinds).map(([k, n]) => `${k} ${n}`).join(" · ")})을 오래된 순서로 올립니다. 이후 새 예고는 올라오는 대로 이어집니다. #조례개정 #규칙개정 같은 해시태그로 갈래별로, #기획조정실 #조직담당관처럼 실국·부서별로 모아 볼 수 있습니다.`, "머리글");
for (const p of posts.slice(0, LIMIT)) {
  // 여섯 번 다시 읽어도 안 되면 건너뛰지 않고 요약 없는 카드라도 올린다(전량 게시가 먼저)
  const card = await retry(() => buildCityLawCard(p), `시청 입법예고 ${p.sno}`) || await buildCityLawCard(p, true).catch(() => null);
  if (!card) { console.log(`  ✗ ${p.sno} 건너뜀: ${p.title.slice(0, 30)}`); failed++; continue; }
  if (await post(card, `${p.date} ${p.sno} ${p.title.slice(0, 30)}`)) console.log(`🏢 ${p.date} ${p.sno} ${p.title.slice(0, 40)}${/세부내용은 원문 참조/.test(card) ? "  (요약 없음)" : ""}`);
  await sleep(1200);   // 시청 사이트 연속 요청 완화
}
console.log(`\n${SEND ? "발송" : "시험"} 완료: ${sent}건${failed ? ` · 실패 ${failed}건` : ""}${SEND ? "" : ` → ${PREVIEW}`}`);
if (failed) process.exitCode = 1;
