// 「전재수 언론보도」 방 소급 발송 — 네이버 검색 API에 「전재수」를 지금 다시 물어, 그날 보도분을 시간순으로 8건씩 묶어 보낸다.
// 사용: node jeon-backfill.mjs [YYYY-MM-DD]   (날짜를 비우면 오늘, 한국 시각)
// 방 주소는 JEON_CHAT(저장소 변수). 워크플로 jeon-backfill.yml에서 손으로 돌린다. 저장된 색인은 쓰지 않는다.
import { readFileSync } from "node:fs";
import { naverNews } from "./naver.mjs";
const day = process.argv[2] || new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
const chat = (process.env.JEON_CHAT || "").trim(), bot = process.env.TG_BOT_TOKEN;
const naverH = { "X-NCP-APIGW-API-KEY-ID": process.env.NAVER_ID, "X-NCP-APIGW-API-KEY": process.env.NAVER_SECRET };
if (!chat || !bot || !process.env.NAVER_ID) { console.error("JEON_CHAT·봇·네이버 설정 중 빠진 것이 있습니다."); process.exit(1); }

// 매체 이름표는 alert.mjs의 것을 그대로 읽는다(poll-merge.mjs와 같은 방식).
const PRESS = Function("return " + readFileSync("alert.mjs", "utf8").match(/const PRESS = (\{[\s\S]*?\n\});/)[1])();
const pressName = url => { const h = String(url).replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0]; const d = Object.keys(PRESS).find(d => h === d || h.endsWith("." + d) || d.endsWith(h)); return d ? PRESS[d] : h || "언론"; };
const strip = s => String(s).replace(/<[^>]+>/g, "").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&apos;|&#39;/g, "'");
const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const kday = p => new Date(Date.parse(p) + 9 * 3600e3).toISOString().slice(0, 10);
const hm = p => new Date(Date.parse(p) + 9 * 3600e3).toISOString().slice(11, 16);

// 최신순으로 100건씩 거슬러 올라가며 그날 기사만 모은다. 그날보다 오래된 기사가 나오면 멈춘다.
const seen = new Set(), rows = [];
let calls = 0, older = false;
for (let offset = 0; offset < 1000 && !older; offset += 100) {
  const res = await naverNews(naverH, "전재수", { offset, newWant: 100 }); calls++;
  if (!res.ok) { console.error("네이버 검색 실패:", res.status, res.why || ""); process.exit(1); }
  if (!res.items.length) break;
  for (const it of res.items) {
    const d = kday(it.pubDate);
    if (d < day) { older = true; continue; }
    if (d > day) continue;
    const url = it.originallink || it.link;
    if (seen.has(url)) continue; seen.add(url);
    if (/옥천/.test(strip(it.title) + " " + strip(it.description || ""))) continue;   // 동명이인(옥천군의원)
    rows.push({ t: strip(it.title), n: pressName(url), l: it.link || url, p: it.pubDate });
  }
  if (res.items.length < 100) break;
  await new Promise(r => setTimeout(r, 200));
}
rows.sort((a, b) => Date.parse(a.p) - Date.parse(b.p));
console.log(`네이버 호출 ${calls}회 · ${day} 보도분 ${rows.length}건 → ${Math.ceil(rows.length / 8)}장`);

let sent = 0;
for (let i = 0; i < rows.length; i += 8) {
  const part = rows.slice(i, i + 8);
  const text = `🧭 <b>전재수 언론보도</b> ${day.slice(5)} 보도분 ${i + 1}~${i + part.length}/${rows.length}\n\n` +
    part.map((x, k) => `${i + k + 1}. <b>[${esc(x.n)}]</b> ${esc(x.t)} <i>${hm(x.p)}</i>\n${x.l}`).join("\n\n");
  for (let a = 1; ; a++) {
    const j = await (await fetch(`https://api.telegram.org/bot${bot}/sendMessage`, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chat, text, parse_mode: "HTML", disable_web_page_preview: true }) })).json();
    if (j.ok) { sent += part.length; break; }
    if (j.parameters?.retry_after && a < 4) { await new Promise(r => setTimeout(r, (j.parameters.retry_after + 1) * 1000)); continue; }
    console.error("전송 실패:", JSON.stringify(j).slice(0, 200)); process.exit(1);
  }
  await new Promise(r => setTimeout(r, 3500));
}
console.log(`전송 ${sent}/${rows.length}건`);
