// 「전재수 언론보도」 방 소급 발송 — 전재수 색인(archive/jeon/날짜.jsonl)의 하루치를 시간순으로 8건씩 묶어 보낸다.
// 사용: node jeon-backfill.mjs [YYYY-MM-DD]   (날짜를 비우면 오늘, 한국 시각)
// 방 주소는 JEON_CHAT(저장소 변수). 워크플로 jeon-backfill.yml에서 손으로 돌린다.
import { readFileSync, existsSync } from "node:fs";
const day = process.argv[2] || new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
const chat = (process.env.JEON_CHAT || "").trim(), token = process.env.TG_BOT_TOKEN;
if (!chat || !token) { console.error("JEON_CHAT 또는 봇 설정이 없습니다."); process.exit(1); }
const f = `archive/jeon/${day}.jsonl`;
if (!existsSync(f)) { console.log(`${day} 색인 파일이 없습니다.`); process.exit(0); }
const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const host = u => String(u).replace(/^https?:\/\/(www\.)?/, "").split("/")[0];
const seen = new Set();
const rows = readFileSync(f, "utf8").split("\n").filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } })
  .filter(r => r && !seen.has(r.url) && seen.add(r.url)).sort((a, b) => Date.parse(a.pub) - Date.parse(b.pub));
const hm = p => new Date(Date.parse(p) + 9 * 3600e3).toISOString().slice(11, 16);
console.log(`${day} 색인 ${rows.length}건 → ${Math.ceil(rows.length / 8)}장`);
let sent = 0;
for (let i = 0; i < rows.length; i += 8) {
  const part = rows.slice(i, i + 8);
  const text = `🧭 <b>전재수 언론보도</b> ${day.slice(5)} 소급 ${i + 1}~${i + part.length}/${rows.length}\n\n` +
    part.map((x, k) => `${i + k + 1}. <b>[${esc(host(x.url))}]</b> ${esc(x.t)} <i>${hm(x.pub)}</i>\n${x.link || x.url}`).join("\n\n");
  for (let a = 1; a <= 4; a++) {
    const j = await (await fetch(`https://api.telegram.org/bot${token}/sendMessage`, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chat, text, parse_mode: "HTML", disable_web_page_preview: true }) })).json();
    if (j.ok) { sent += part.length; break; }
    if (j.parameters?.retry_after) { await new Promise(r => setTimeout(r, (j.parameters.retry_after + 1) * 1000)); continue; }
    console.error("전송 실패:", JSON.stringify(j).slice(0, 200)); process.exit(1);
  }
  await new Promise(r => setTimeout(r, 3500));
}
console.log(`전송 ${sent}/${rows.length}건`);
