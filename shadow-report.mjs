// 병행 기록 대조 — 네이버로 모은 하루치(archive/날짜.jsonl)를 언론사 직접 수집분(archive/shadow/날짜.jsonl)이 얼마나 덮는지 잰다.
// 네이버 검색 API 변경(2027-01-25) 전에 "직접 수집으로 갈아타면 무엇을 잃는가"를 숫자로 보려는 것. 발송·상태 변경 없음.
// 사용: node shadow-report.mjs [날짜 YYYY-MM-DD, 기본 어제(KST)] [폴더, 기본 archive]
import { readFileSync, existsSync } from "node:fs";
const day = process.argv[2] || new Date(Date.now() + 9 * 3600e3 - 86400e3).toISOString().slice(0, 10);
const dir = process.argv[3] || "archive";
const read = p => existsSync(p) ? readFileSync(p, "utf8").split("\n").filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean) : [];
const nav = read(`${dir}/${day}.jsonl`), sh = read(`${dir}/shadow/${day}.jsonl`);
if (!sh.length) { console.log(`${day}: 직접 수집 기록이 없습니다(${dir}/shadow/${day}.jsonl).`); process.exit(0); }
const normU = u => String(u || "").replace(/^https?:\/\/(www\.)?/, "").replace(/[?#].*$/, "").replace(/\/$/, "");
const normT = t => String(t || "").replace(/\[[^\]]*\]|\([^)]*\)/g, "").replace(/[^0-9A-Za-z가-힣]/g, "").slice(0, 18);
const STOP = new Set(["부산", "부산시", "관련", "오늘", "내일", "올해", "지난", "위해", "대해", "통해", "종합", "속보", "단독"]);
const toks = t => [...new Set(String(t || "").replace(/\[[^\]]*\]/g, " ").split(/[^0-9A-Za-z가-힣]+/).filter(w => w.length >= 2 && !STOP.has(w)))];
// 직접 수집이 돌기 시작한 시각 이후의 네이버 기사만 견준다(그 전 것은 잡을 기회가 없었다)
const since = Math.min(...sh.map(r => Date.parse(r.at || r.pub) || Infinity));
const base = nav.filter(r => (Date.parse(r.pub) || 0) >= since - 30 * 60e3);
const shU = new Set(sh.map(r => normU(r.url))), shT = new Set(sh.map(r => normT(r.t)).filter(t => t.length >= 8));
const shTok = sh.map(r => new Set(toks(r.t)));
const sameStory = t => { const a = toks(t); if (a.length < 3) return false; return shTok.some(s => a.filter(w => s.has(w)).length >= 3); };
const grade = r => shU.has(normU(r.url)) ? "기사" : shT.has(normT(r.t)) ? "제목" : sameStory(r.t) ? "사안" : "";
const rows = base.map(r => ({ ...r, g: grade(r) }));
const pct = (a, b) => b ? `${Math.round(a / b * 100)}%` : "-";
const line = (name, rs) => { const a = rs.filter(r => r.g === "기사").length, b = rs.filter(r => r.g === "제목").length, c = rs.filter(r => r.g === "사안").length;
  return `| ${name} | ${rs.length} | ${pct(a, rs.length)} | ${pct(a + b, rs.length)} | ${pct(a + b + c, rs.length)} |`; };
const out = [];
out.push(`## 병행 기록 대조 — ${day}`);
out.push(`네이버 수집 ${nav.length}건 중 견줄 대상 ${base.length}건(직접 수집 가동 이후) · 직접 수집 기록 ${sh.length}건`);
out.push("", "| 묶음 | 네이버 수집 | 같은 기사 | +같은 제목 | +같은 사안(낱말 3개 겹침) |", "|---|---|---|---|---|");
out.push(line("전체", rows));
for (const c of [...new Set(rows.map(r => r.cat))].sort((a, b) => rows.filter(r => r.cat === b).length - rows.filter(r => r.cat === a).length)) out.push(line(`분야: ${c || "?"}`, rows.filter(r => r.cat === c)));
for (const w of ["전재수", "부산시", "시의회"]) out.push(line(`제목에 ${w}`, rows.filter(r => String(r.t).includes(w))));
const miss = rows.filter(r => !r.g);
const bySrc = {}; for (const r of miss) bySrc[r.src] = (bySrc[r.src] || 0) + 1;
out.push("", `### 직접 수집이 놓친 ${miss.length}건 — 매체 상위`, Object.entries(bySrc).sort((a, b) => b[1] - a[1]).slice(0, 15).map(([s, n]) => `${s} ${n}`).join(", "));
out.push("", "### 놓친 기사 예(정치·제목에 부산시/전재수 우선)", ...miss.sort((a, b) => (/전재수|부산시|시장|시의회/.test(b.t) - /전재수|부산시|시장|시의회/.test(a.t)) || ((b.cat === "정치") - (a.cat === "정치"))).slice(0, 20).map(r => `- [${r.cat}] ${r.src} · ${r.t}`));
const navU = new Set(nav.map(r => normU(r.url))), navT = new Set(nav.map(r => normT(r.t)));
const only = sh.filter(r => !navU.has(normU(r.url)) && !navT.has(normT(r.t)));
out.push("", `### 직접 수집에만 있는 기사 ${only.length}건(네이버 수집에는 없음) — 앞 10건`, ...only.slice(0, 10).map(r => `- ${r.src} · ${r.t}`));
console.log(out.join("\n"));
