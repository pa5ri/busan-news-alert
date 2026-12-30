// 놓친 기사 모으기 (2026-12-30) — jeon-probe 여러 회차의 결과(jeon-probe-result.json)를 모아, 새 조건(관련도순 200건)으로
//   ① 끝내 못 잡은 기사 ② 늦게 잡힌 기사(처음 잡힌 때의 나이) ③ 매체별 놓침 ④ 검색어별 단독 기여 를 낸다. 네이버 호출 없음.
// 사용: gh run download 로 받은 폴더를 넘긴다 —  node jeon-miss.mjs <폴더>   (폴더 아래 어디든 jeon-probe-result.json 을 찾는다)
import fs from "node:fs";
import path from "node:path";
const root = process.argv[2];
if (!root || !fs.existsSync(root)) { console.error("사용: node jeon-miss.mjs <측정 결과 폴더>"); process.exit(1); }
const files = [];
(function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (e.name === "jeon-probe-result.json") files.push(p); } })(root);
const runs = files.map(f => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return null; } }).filter(r => r && Array.isArray(r.rows)).sort((a, b) => a.at.localeCompare(b.at));
if (!runs.length) { console.error("기사별 기록(rows)이 든 측정 결과가 없습니다 — 2026-12-30 이후 회차만 해당합니다"); process.exit(1); }
const host = u => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return "?"; } };
const arts = new Map();   // 주소 → { t, pub, seen: 본 회차 수, firstHitAge: 처음 잡힌 때의 나이(시간), lastAge: 마지막으로 본 때의 나이, qs: 잡은 검색어들 }
for (const run of runs) for (const r of run.rows) {
  const a = arts.get(r.u) || { u: r.u, t: r.t, pub: r.pub, seen: 0, firstHitAge: null, lastAge: 0, qs: new Set() };
  arts.set(r.u, a); a.seen++; a.lastAge = Math.max(a.lastAge, r.ageH);
  const hitQs = Object.keys(r.hit || {});
  if (hitQs.length) { hitQs.forEach(q => a.qs.add(q)); if (a.firstHitAge == null || r.ageH < a.firstHitAge) a.firstHitAge = r.ageH; }
}
const all = [...arts.values()];
// 판정은 충분히 지켜본 기사만: 마지막으로 본 때 나이가 6시간 이상(갓 나온 기사는 아직 잡힐 수 있으므로 보류)
const settled = all.filter(a => a.lastAge >= 6), never = settled.filter(a => a.firstHitAge == null), caught = settled.filter(a => a.firstHitAge != null);
const pct = (a, b) => b ? `${(a / b * 100).toFixed(1)}% (${a}/${b})` : "-";
const out = [`## 놓친 기사 모음 — 회차 ${runs.length}개 (${runs[0].at.slice(0, 16)} ~ ${runs.at(-1).at.slice(0, 16)} UTC)`, "",
  `기사 ${all.length}건 · 판정 대상(6시간 이상 지켜본 것) ${settled.length}건 · 잡힘 ${pct(caught.length, settled.length)} · **끝내 못 잡음 ${pct(never.length, settled.length)}**`, "",
  "### 처음 잡힌 때의 기사 나이 (측정이 하루 6번이라 실제보다 늦게 보인다 — 상한으로 읽을 것)"];
for (const [lo, hi] of [[0, 1], [1, 3], [3, 6], [6, 12], [12, 48]]) out.push(`- ${lo}~${hi}시간: ${caught.filter(a => a.firstHitAge >= lo && a.firstHitAge < hi).length}건`);
const byHost = new Map();
for (const a of settled) { const h = byHost.get(host(a.u)) || { n: 0, miss: 0 }; byHost.set(host(a.u), h); h.n++; if (a.firstHitAge == null) h.miss++; }
out.push("", "### 매체별 놓침 (놓친 건수 순)", "| 매체 주소 | 기사 | 놓침 |", "|---|---|---|",
  ...[...byHost].filter(([, h]) => h.miss).sort((x, y) => y[1].miss - x[1].miss).slice(0, 25).map(([k, h]) => `| ${k} | ${h.n} | ${h.miss} |`));
const solo = {};
for (const a of caught) if (a.qs.size === 1) { const q = [...a.qs][0]; solo[q] = (solo[q] || 0) + 1; }
out.push("", "### 검색어별 단독 기여 (그 검색어로만 잡힌 기사 수 — 0이면 빼도 되는 후보)",
  ...Object.keys(runs.at(-1).byQuery || {}).map(q => `- ${q}: ${solo[q] || 0}건`));
out.push("", `### 끝내 못 잡은 기사 ${never.length}건 (최근 순, 시각은 UTC)`, ...never.sort((x, y) => y.pub.localeCompare(x.pub)).map(a => `- ${a.pub.slice(5, 16).replace("T", " ")} · ${host(a.u)} · ${a.t}`));
console.log(out.join("\n"));
