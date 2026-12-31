// 부산시청 입법예고 보조 수집 — 이 PC(국내) 전용. (2026-12-31)
// 배경: 깃허브(해외)에서는 시청 누리집 접속이 자주 끊긴다(12/27~30 대부분 실패, 12/30 공고 2건이 하루 넘게 밀림).
// 하는 일: 게시판 최근 2쪽에서 "깃허브 장부(state.json의 cityLawSeen)에 없는 공고"를 찾아 카드 문안까지 만들어
//   citylaw-local.json 으로 저장소에 올린다. 발송은 깃허브의 수집 회차가 그 파일을 읽어 한다 — 이 PC에는 텔레그램 토큰이 필요 없고,
//   보냈는지 판단하는 장부도 깃허브 한 곳뿐이라 같은 공고가 두 번 나가지 않는다. PC가 꺼져 있으면 깃허브가 하던 대로 직접 시도한다.
// 실행: node local/citylaw-local.mjs   (작업 스케줄러 「부산시청입법예고수집」이 local/citylaw-run.vbs로 호출)
//       --dry 를 붙이면 파일만 만들고 저장소에는 올리지 않는다.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { listCityLaw, buildCityLawCard } from "../ordinance.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = resolve(ROOT, "citylaw-local.json");
const DRY = process.argv.includes("--dry");
const log = (...a) => console.log(`[${new Date().toLocaleString("ko-KR")}]`, ...a);
const git = cmd => execSync(`git ${cmd}`, { cwd: ROOT, stdio: "pipe", maxBuffer: 256 * 1024 * 1024 }).toString().trim();

// ① 깃허브 장부(가장 최근 것)에서 이미 본 공고 번호를 읽는다 — 작업 폴더의 파일은 낡았을 수 있어 저장소에서 직접 받는다.
let seen = null;
try { git("fetch -q origin main"); seen = new Set(JSON.parse(git("show origin/main:state.json")).cityLawSeen || []); }
catch (e) { log("깃허브 장부를 읽지 못함(이번 회차는 건너뜀):", String(e.message || e).slice(0, 120)); process.exit(1); }
if (!seen.size) { log("깃허브 장부에 본 공고가 하나도 없음 — 첫 실행 전이라 건너뜀"); process.exit(0); }

// ② 게시판 최근 2쪽(의회사무처 글 제외)
let rows;
try { rows = await listCityLaw("", 2); } catch (e) { log("시청 게시판 읽기 실패:", e.message); process.exit(1); }
if (rows.length < 5) { log(`게시판 글이 ${rows.length}건뿐 — 응답이 이상해 건너뜀`); process.exit(1); }
const fresh = rows.filter(p => !seen.has(p.sno)).sort((a, b) => a.date.localeCompare(b.date) || a.sno - b.sno);

// ③ 카드 문안 만들기 — 전에 만들어 둔 것은 다시 받지 않는다. 첨부를 못 읽으면 두 번까지는 다음 회차로 미루고, 세 번째엔 요약 없이라도 만든다(깃허브 쪽과 같은 규칙).
let prev = { cards: [], fails: {} };
if (existsSync(OUT)) { try { prev = { cards: [], fails: {}, ...JSON.parse(readFileSync(OUT, "utf8")) }; } catch {} }
const cards = [], fails = {};
for (const p of fresh) {
  const had = prev.cards.find(c => c.sno === p.sno && c.card);
  if (had) { cards.push(had); continue; }
  await new Promise(r => setTimeout(r, 2500));
  const n = (prev.fails[p.sno] || 0) + 1;
  try {
    let card;
    try { card = await buildCityLawCard(p); } catch (e) { if (n < 3) throw e; card = await buildCityLawCard(p, true); }
    cards.push({ sno: p.sno, date: p.date, dept: p.dept, title: p.title, card });
    log(`카드 작성: ${p.date} · ${p.sno} · ${p.title.slice(0, 40)}`);
  } catch (e) { fails[p.sno] = n; log(`카드 작성 실패(${n}번째, 다음 회차에 다시): ${p.sno} · ${e.message}`); }
}

// ④ 내용이 달라졌을 때만 쓰고 올린다(받은 시각만 바뀐 것은 올리지 않는다 — 저장소에 쓸데없는 기록이 쌓이지 않게)
const body = o => JSON.stringify({ cards: (o.cards || []).map(c => [c.sno, c.card]), fails: o.fails || {} });
// 내용이 같아도 2시간 반에 한 번은 "확인한 시각"을 새로 올린다 — 깃허브 쪽이 이 PC가 살아 있는지 알아야 접속 실패 경보를 참는다.
const stale = !prev.fetchedAt || Date.now() - Date.parse(prev.fetchedAt) > 150 * 60 * 1000;
if (body({ cards, fails }) === body(prev) && !stale) { log(`바뀐 것 없음 (게시판 ${rows.length}건 · 장부에 없는 공고 ${fresh.length}건 · 올려 둔 카드 ${cards.length}건)`); process.exit(0); }
writeFileSync(OUT, JSON.stringify({ fetchedAt: new Date().toISOString(), source: "local-pc", cards, fails }, null, 1) + "\n");
log(`citylaw-local.json 갱신: 카드 ${cards.length}건${Object.keys(fails).length ? ` · 미룬 것 ${Object.keys(fails).length}건` : ""}`);
if (DRY) { log("--dry: 저장소에는 올리지 않음"); process.exit(0); }
try {
  git("add citylaw-local.json");
  let changed = true;
  try { git("diff --cached --quiet"); changed = false; } catch { changed = true; }   // exit 1 = 변경 있음
  if (changed) git(`commit -q -m "시청 입법예고 이 PC 확인 (올려 둔 카드 ${cards.length}건) [skip ci]"`);
  git("pull --rebase --autostash -X theirs origin main -q");
  git("push origin main -q");
  log("올리기 완료");
} catch (e) { log("저장소 반영 실패(파일은 남아 다음 회차에 함께 올라감):", String(e.message || e).slice(0, 200)); process.exit(1); }
