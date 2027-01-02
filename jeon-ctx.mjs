// 「전재수 언론보도」 카드의 본문 발췌 보강 (2027-01-01 사용자 요청)
// 네이버가 돌려주는 발췌는 「…올해 초매식에서는, 전재수...」처럼 이름 바로 뒤에서 잘릴 때가 있어 무슨 맥락인지 알 수 없다.
// 그럴 때만 언론사 원문을 한 번 열어, 이름이 나오는 문장부터 이어지는 대목을 가져온다.
//  - 언론사가 robots.txt로 수집을 막아 둔 곳(부산일보·부산MBC 등)과 네이버·조선일보 본문은 열지 않는다 → 네이버 발췌 그대로.
//  - 원문에서 네이버 발췌의 바로 앞 글자들을 찾아 그 자리를 쓴다(옆 칸 「많이 본 뉴스」의 이름을 잘못 집지 않게). 못 찾으면 그대로.
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
const NAME = "전재수";
const NEVER = /(^|\.)(naver\.com|chosun\.com)$/;
const robotsCache = new Map();

/** 발췌가 약한가 — 이름이 없거나, 이름 뒤에 남은 글이 40자도 안 된다 */
export function weakSnippet(d) {
  const s = String(d || ""), i = s.lastIndexOf(NAME);
  if (i < 0) return true;
  return s.slice(i + NAME.length).replace(/[.…\s]+$/, "").length < 40 && s.indexOf(NAME) === i;
}

async function get(url, ms = 8000) {
  const ac = new AbortController(); const to = setTimeout(() => ac.abort(), ms);
  try {
    const r = await fetch(url, { headers: { "User-Agent": UA, "Accept-Language": "ko-KR,ko;q=0.9" }, signal: ac.signal, redirect: "follow" });
    if (!r.ok) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    const head = buf.slice(0, 3000).toString("latin1");
    const cs = ((r.headers.get("content-type") || "").match(/charset=([\w-]+)/i) || head.match(/charset=["']?([\w-]+)/i) || [])[1] || "utf-8";
    try { return new TextDecoder(/euc-kr|ks_c|cp949/i.test(cs) ? "euc-kr" : "utf-8").decode(buf); } catch { return buf.toString("utf8"); }
  } catch { return null; } finally { clearTimeout(to); }
}

/** 이 언론사가 모든 수집기에 전체 금지(Disallow: /)를 걸어 두었는가 */
// (2027-01-02 사용자 결정) 부산일보·부산MBC는 robots 전체 금지지만 기준을 풀고 직접 읽는다 — 개인 수집, 요청은 드물게(5분에 한 번·기사당 한 번).
const ROBOTS_LIFTED = /(^|\.)busan\.com$|(^|\.)busanmbc\.co\.kr$/;
export async function blockedByRobots(origin) {
  try { if (ROBOTS_LIFTED.test(new URL(origin).hostname)) return false; } catch {}
  if (robotsCache.has(origin)) return robotsCache.get(origin);
  let blocked = false;
  const t = await get(origin + "/robots.txt", 5000);
  if (t && !/<html/i.test(t.slice(0, 300))) {
    let star = false;
    for (const raw of t.split(/\r?\n/)) {
      const l = raw.replace(/#.*$/, "").trim(); if (!l) continue;
      const m = l.match(/^([A-Za-z-]+)\s*:\s*(.*)$/); if (!m) continue;
      const k = m[1].toLowerCase(), v = m[2].trim();
      if (k === "user-agent") star = v === "*";
      else if (star && k === "disallow" && v === "/") blocked = true;
    }
  }
  robotsCache.set(origin, blocked);
  return blocked;
}

const JUNK = /바로가기|기사입력|공유하기|로그인|회원가입|전체메뉴|구독하기|글자크기|스크랩|글씨|상태바|기사제보/;
// 기사가 끝나고 붙는 것들(기자 메일·저작권·추천 기사·태그) — 여기서 자른다
const TAIL = /\s(?:[가-힣]{2,4}\s?(?:기자|특파원|PD)?\s)?[\w.+-]+@[\w-]+\.[\w.]+|\s-->|\sTag\s?#|\s#[가-힣A-Za-z0-9]+\s#|추천\s?뉴스|관련\s?기사|저작권자|무단\s?전재|Copyright|ⓒ|©/;
const toText = html => String(html)
  .replace(/<(script|style|noscript|iframe|svg)[\s\S]*?<\/\1>/gi, " ")
  .replace(/<br\s*\/?>|<\/p>|<\/div>|<\/li>|<\/h\d>/gi, "\n")
  .replace(/<[^>]+>/g, " ")
  .replace(/&nbsp;/g, " ").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;|&apos;|&#x27;/g, "'").replace(/&[lr]squo;/g, "'").replace(/&[lr]dquo;/g, '"').replace(/&middot;/g, "·").replace(/&hellip;/g, "…").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
  .replace(/[ \t\u00a0]+/g, " ").replace(/\s*\n\s*/g, "\n");

/** 원문 글에서, 네이버 발췌(d)의 이름 앞 글자들이 놓인 자리를 찾아 그 문장부터 max자까지 돌려준다. 못 찾으면 "" */
export function extractContext(pageText, d, max = 280) {
  const text = String(pageText), s = String(d || "");
  let at = -1;
  const i = s.lastIndexOf(NAME);
  if (i >= 0) {
    // 이름 앞 글자(빈칸·문장부호 빼고 최대 10자)를 빈칸이 달라도 맞게 찾는다
    const pre = s.slice(Math.max(0, i - 30), i).replace(/[^0-9A-Za-z가-힣]/g, "").slice(-10);
    if (pre.length >= 4) {
      // 같은 글자가 제목·부제·본문에 다 나올 수 있다 → 뒤따르는 글이 가장 본문다운 자리(문장 끝이 많고 메뉴 낱말이 없는 곳)를 고른다
      const re = new RegExp(pre.split("").join("[^0-9A-Za-z가-힣]{0,6}") + "[^0-9A-Za-z가-힣]{0,6}" + NAME, "g");
      let m, best = -1e9;
      while ((m = re.exec(text))) {
        const p = m.index + m[0].length - NAME.length, nxt = text.slice(p, p + 260);
        const score = (nxt.match(/다[.”"]|요[.”"]|\]/g) || []).length * 2 - (JUNK.test(nxt) ? 10 : 0);
        if (score > best) { best = score; at = p; }
      }
    }
  } else {
    // 발췌에 이름이 없으면: 발췌 첫머리가 원문에 있을 때만(=본문 자리 확인) 그 뒤에서 처음 나오는 이름
    const head = s.replace(/[^0-9A-Za-z가-힣]/g, "").slice(0, 12);
    if (head.length >= 8) {
      const m = new RegExp(head.split("").join("[^0-9A-Za-z가-힣]{0,6}")).exec(text);
      if (m) { const j = text.indexOf(NAME, m.index); if (j >= 0 && j - m.index < 6000) at = j; }
    }
  }
  if (at < 0) return "";
  // 이름이 든 문장의 첫머리: 앞쪽 160자 안에서 가장 가까운 문장 끝(. ? ! 줄바꿈) 다음
  const back = text.slice(Math.max(0, at - 160), at);
  const cut = Math.max(back.lastIndexOf("\n"), back.search(/[.?!]["'”’)]?\s[^.?!]*$/) >= 0 ? back.search(/[.?!]["'”’)]?\s[^.?!]*$/) + 1 : -1);
  const start = Math.max(0, at - 160) + (cut >= 0 ? cut + 1 : Math.max(0, back.length - 60));
  let out = text.slice(start, start + max + 80).replace(/\n+/g, " ").trim();
  if (out.length > max) {
    const part = out.slice(0, max), e = Math.max(part.lastIndexOf(". "), part.lastIndexOf("다."), part.lastIndexOf("? "), part.lastIndexOf('." '));
    out = e > max * 0.5 ? part.slice(0, e + (part[e] === "다" ? 2 : 1)) : part.replace(/\S*$/, "").trim() + "…";
  }
  const t = out.search(TAIL); if (t > 0) out = out.slice(0, t).trim();
  if (JUNK.test(out)) return "";   // 메뉴·기사 머리 정보가 섞였으면 본문 자리를 못 찾은 것 — 네이버 발췌를 그대로 쓴다
  return out.includes(NAME) && out.slice(out.indexOf(NAME)).length >= 40 ? out : "";
}

/** 카드에 쓸 발췌를 돌려준다: 네이버 발췌가 약하고 원문을 읽을 수 있으면 원문 대목, 아니면 "" (호출부는 네이버 발췌를 그대로 쓴다) */
export async function betterContext(originalUrl, d) {
  try {
    if (!weakSnippet(d)) return "";
    const u = new URL(originalUrl);
    if (!/^https?:$/.test(u.protocol) || NEVER.test(u.hostname)) return "";
    if (await blockedByRobots(u.origin)) return "";
    const html = await get(u.href);
    if (!html) return "";
    return extractContext(toText(html), d);
  } catch { return ""; }
}

// ── 같은 매체가 같은 때 낸 같은 내용(사진 기사 묶음) 접기 (2027-01-02 사용자 요청) ──
// 1/2 실측: 연합뉴스가 10:16에 초매식 사진 5장을 기사 5건으로 냈다(제목 두 가지, 설명글 같음) → 방에 같은 글이 줄줄이 올라왔다.
// 규칙: 매체가 같고, 보도 시각이 30분 안이고, 제목이 같거나 발췌 앞 60자가 같으면 한 건만 보낸다(첫 건에 "외 n건" 표시).
//   시각 차이가 크면 접지 않는다 — KBS 7시·9시, 부산MBC 아침·저녁처럼 같은 제목의 다른 방송분은 각각 보낸다.
//   줄이는 것은 방에 보내는 것뿐이고, 기록(archive/jeon)에는 전부 남는다.
const norm = x => String(x || "").replace(/[^0-9A-Za-z가-힣]/g, "");
const WINDOW_MS = 30 * 60e3;
const sameShot = (a, b) => a.n === b.n && Math.abs(a.pm - b.pm) <= WINDOW_MS && ((a.tk.length >= 6 && a.tk === b.tk) || (a.dk.length >= 40 && a.dk === b.dk));
/** items: [{t,n,p,d,…}] (보낼 순서) · recent: 최근에 보낸 것의 열쇠 목록(state에 보관). 돌려줌: { keep(보낼 것, 묶음 대표엔 more=n), dropped(접힌 것), recent(갱신) } */
export function collapseSameShots(items, recent = [], now = Date.now()) {
  const rec = (recent || []).filter(r => now - r.at < 6 * 3600e3);
  const keep = [], dropped = [], members = [];   // members: 접힌 것까지 포함한 열쇠 → 대표 (제목만 같은 장이 접힌 장을 거쳐 이어지는 경우)
  for (const it of items) {
    const k = { n: it.n, pm: new Date(it.p).getTime() || now, tk: norm(it.t), dk: norm(it.d).slice(0, 60) };
    const hit = members.find(m => sameShot(m.k, k));
    if (hit) { hit.head.more = (hit.head.more || 0) + 1; dropped.push(it); members.push({ k, head: hit.head }); continue; }
    if (rec.some(r => sameShot(r, k))) { dropped.push(it); rec.push({ ...k, at: now }); continue; }   // 앞선 확인 때 이미 대표가 나간 묶음의 뒤늦은 한 장
    const head = { ...it, _k: k }; keep.push(head); members.push({ k, head });
  }
  for (const m of members) rec.push({ ...m.k, at: now });
  for (const x of keep) delete x._k;
  return { keep, dropped, recent: rec.slice(-200) };
}
