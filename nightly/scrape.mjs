// 방송사 메인뉴스 스크래퍼 v2 — 날짜 지정형
// 사용: node scrape.mjs [YYYYMMDD]  (생략 시 오늘, KST 기준)
// 결과: data/broadcasters.json  [{group, source, items:[{title,url}], note?}]
//
// 날짜 지원 방식 (2026-07-19 검증):
//  KBS 뉴스9            → 공식 API broadCode=0001+broadDate                [프로그램+날짜]
//  KBS부산 뉴스9        → 지역API+클로징~오프닝 구간 절단+21시 이후 필터     [프로그램+날짜]
//  SBS 8뉴스            → programMain.do?broad_date=YYYYMMDD              [완전한 날짜 지정]
//  KNN 뉴스아이          → /news/program/newseye?date=YYYYMMDD             [완전한 날짜 지정]
//  부산MBC 뉴스데스크    → 목록 날짜필터 + 상세 게시시각 20~21시대만(뉴스데스크)  [프로그램+날짜]
//  TV조선 뉴스9         → broadcast 뉴스9 전용판 + URL 날짜 필터            [프로그램+날짜]
//  SBS 부산관련          → keywordList.do?keyword=부산 (프로그램 아님: 부산 태그 기사, 날짜 필터)
//  MBC 뉴스데스크        → 다시보기 인덱스=최신 방송분. 페이지 날짜 검증 후 수집 [최신+검증]
//  JTBC 뉴스룸          → /program/NG10000002 전용판(video/NB), 페이지 날짜 검증 [프로그램+검증]
import puppeteer from "puppeteer";
import { writeFileSync, mkdirSync, readFileSync } from "node:fs";
import { naverNews, naverMode } from "../naver.mjs";

process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0"; // 부산MBC 등 인증서 문제 사이트 본문 조회용

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";

// 본문에서 찾을 인물/주제 키워드 (별도 탭으로 정리됨)
const KEYWORDS = ["전재수"];

// ---- 대상 날짜 (KST) ----
const kstNow = new Date(Date.now() + 9 * 3600 * 1000);
const todayKST = kstNow.toISOString().slice(0, 10).replace(/-/g, "");
const D = (process.argv[2] || todayKST).replace(/-/g, "");        // YYYYMMDD
const dayShift = (ymd, n) => { const d = new Date(`${ymd.slice(0,4)}-${ymd.slice(4,6)}-${ymd.slice(6,8)}T12:00:00Z`); d.setUTCDate(d.getUTCDate()+n); return d.toISOString().slice(0,10).replace(/-/g,""); };
const D_PREV = dayShift(D, -1);
const D_DASH = `${D.slice(0,4)}-${D.slice(4,6)}-${D.slice(6,8)}`; // YYYY-MM-DD
const D_DOT  = `${D.slice(0,4)}.${D.slice(4,6)}.${D.slice(6,8)}`; // YYYY.MM.DD
const D_URL  = `${D.slice(0,4)}/${D.slice(4,6)}/${D.slice(6,8)}`; // YYYY/MM/DD
console.log(`대상 날짜: ${D_DASH}`);

const results = [];
// (2026-10-27) 부산 방송 칸은 부산 기사만 — KNN·부산MBC·KBS부산은 경남·울산 기사도 함께 내보낸다
//   (예: 「양산시 청소년 버스비 무료화 사업 시기 조정」). 부산 밖 지명이 나오고 부산 낱말이 없으면 뺀다.
//   지명이 없는 전국·일반 기사는 판단할 근거가 없어 그대로 둔다. 김해공항은 부산 관문이라 부산 낱말로 친다.
const BUSAN_WORD = /부산|김해공항|가덕|해운대|광안|서면|기장|영도|동래|사하|사상|금정|수영구|연제|강서구|북항|남포|센텀|BNK|부울경/;
const NON_BUSAN = /경남|경상남도|창원|김해|양산|거제|통영|진주|밀양|사천|함안|창녕|고성군|남해|하동|산청|함양|거창|합천|의령|울산|대구|경북|제주|전남|광주|대전|세종|충남|충북|전북|강원|인천|경기도|수도권/;
const busanOnly = items => items.filter(it => { const t = String(it.title); return BUSAN_WORD.test(t) || !NON_BUSAN.test(t); });
const push = (group, source, items, note) => {
  if (group === "부산방송") {
    const kept = busanOnly(items);
    if (kept.length < items.length) console.log(`  ${source}: 부산 밖 기사 ${items.length - kept.length}건 제외 — ${items.filter(x => !kept.includes(x)).map(x => x.title).join(" / ").slice(0, 200)}`);
    items = kept;
  }
  console.log(`${source.padEnd(14)} ${String(items.length).padStart(3)}건${note ? "  ⚠ " + note : ""}`);
  results.push({ group, source, items, ...(note ? { note } : {}) });
};
const cleanTitle = t => String(t).replace(/https?:\/\/\S+/g,"").replace(/\s+/g," ").trim();

// ================= ① KBS (공식 API) =================
const KBS_H = { "User-Agent": UA, "Referer": "https://news.kbs.co.kr/" };
const kbsMap = n => ({ title: cleanTitle(n.newsTitle), url: `https://news.kbs.co.kr/news/view.do?ncd=${n.newsCode}` });
const isMarker = t => /^\[?(오프닝|클로징)|\[(뉴스9|930뉴스|뉴스광장|뉴스7).*(오프닝|클로징)\]|헤드라인\]?$/.test(t);

// 중앙 뉴스9: broadCode=0001 + broadDate (프로그램·날짜 완전 지정)
async function kbs9Central() {
  const u = `https://news.kbs.co.kr/api/getNewsList?currentPageNo=1&rowsPerPage=64&exceptPhotoYn=Y&broadCode=0001&broadDate=${D}&needReporterInfo=Y&orderBy=broadDate_desc%2CbroadOrder_asc`;
  const j = await (await fetch(u, { headers: KBS_H })).json();
  const out = (j.data || []).map(kbsMap).filter(it => it.title.length > 4 && !isMarker(it.title)).reverse();
  out.closed = (j.data || []).some(n => /^\[?클로징/.test(cleanTitle(n.newsTitle)));   // 클로징 표시가 게시됐는가
  return out;
}
// KBS부산 뉴스9: 지역 API는 그날 부산 지역 '전 프로그램'(뉴스광장·930뉴스·뉴스7·뉴스9)을
// 시간 역순으로 한꺼번에 준다. 각 방송분은 [클로징] → 리포트들 → [헤드라인/오프닝] 순서이므로,
// 뉴스9 클로징(21~22시대)부터 그 방송분의 시작 마커(헤드라인/오프닝)까지만 잘라낸다.
// ※ 마커가 누락된 날을 대비해 방송 시각(21:00 이후)으로 2차 방어.
async function kbsBusan() {
  const u = `https://news.kbs.co.kr/api/getNewsList?currentPageNo=1&rowsPerPage=80&exceptPhotoYn=Y&datetimeBegin=${D}000000&datetimeEnd=${D}235959&localCode=10&localCodeWithLocalReporterStationCode=10&orderBy=datetime_desc`;
  const j = await (await fetch(u, { headers: KBS_H })).json();
  const rows = (j.data || []).map(n => ({
    ...kbsMap(n),
    time: String(n.serviceTime || n.newsTime || n.broadDate || ""),   // "YYYY-MM-DD HH:mm..."
  }));
  const hhmm = r => { const m = r.time.match(/(\d{2}):(\d{2})/); return m ? Number(m[1]) * 60 + Number(m[2]) : -1; };

  const iClose = rows.findIndex(r => /뉴스9 부산 클로징/.test(r.title));
  let seg;
  if (iClose >= 0) {
    // 클로징 다음부터 이 방송분의 시작 마커(뉴스9 헤드라인/오프닝) 직전까지
    const rest = rows.slice(iClose + 1);
    let end = rest.findIndex(r => /뉴스9 부산 (헤드라인|오프닝)/.test(r.title));
    if (end < 0) {                                   // 시작 마커가 없으면 다른 프로그램 마커 전까지
      end = rest.findIndex(r => /(뉴스7|930뉴스|뉴스광장) 부산/.test(r.title));
    }
    seg = end >= 0 ? rest.slice(0, end) : rest;
  } else {
    seg = rows;                                       // 클로징도 없으면 시간 필터에 위임
  }
  // 2차 방어: 뉴스9 방송 시간대(21:00~23:59)만 — 마커 오류로 타 프로그램이 섞이는 것 차단
  const inNine = seg.filter(r => { const t = hhmm(r); return t < 0 || t >= 21 * 60; });
  const picked = (inNine.length ? inNine : seg);
  // 중복 제거(같은 리포트가 뉴스7·뉴스9에 재방송되는 경우 대비) 후 방송 순서대로
  const seen = new Set();
  const out = picked
    .filter(it => it.title.length > 4 && !isMarker(it.title))
    .filter(it => { const k = it.title.replace(/\s+/g, ""); if (seen.has(k)) return false; seen.add(k); return true; })
    .reverse();
  out.closed = iClose >= 0;          // 뉴스9 클로징 마커가 게시됐는가(= 방송 종료)
  return out;
}

// ================= 브라우저 기반 소스들 =================
const browser = await puppeteer.launch({ headless: true, args: ["--no-sandbox","--disable-dev-shm-usage","--ignore-certificate-errors"] });
async function withPage(url, fn, wait = 1500) {
  // 느린 응답·간헐 차단(해외 러너) 대비: URL 변형을 돌며 최대 4회, 점증 대기(0/3/8/15초).
  // 부산일보 ERR_EMPTY_RESPONSE·국제신문 ERR_BLOCKED_BY_CLIENT가 하룻밤 걸러 재발해 강화(2026-08-15).
  const urls = Array.isArray(url) ? url : [url];
  const BACKOFF = [0, 3000, 8000, 15000];
  let lastErr;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (BACKOFF[attempt]) await new Promise(r => setTimeout(r, BACKOFF[attempt]));
    const p = await browser.newPage();
    try {
      await p.setUserAgent(UA);
      await p.setViewport({ width: 1366, height: 900 });   // 기본 800×600은 모바일 레이아웃이 되는 사이트가 있다(JTBC)
      await p.setExtraHTTPHeaders({ "Accept-Language": "ko-KR,ko;q=0.9,en;q=0.5" });
      await p.goto(urls[attempt % urls.length], { waitUntil: attempt === 0 ? "networkidle2" : "domcontentloaded", timeout: 60000 });
      await new Promise(r => setTimeout(r, attempt === 0 ? wait : wait + 2000));
      return await fn(p);
    } catch (e) { lastErr = e; }
    finally { await p.close(); }
  }
  throw lastErr;
}

// ---- 메인 ----
try {
  // KBS 중앙 + 부산 (공식 API, 날짜 완전 지정)
  try { push("중앙방송", "KBS 뉴스9", await kbs9Central()); } catch (e) { push("중앙방송","KBS 뉴스9",[],"API 실패: "+e.message); }

  // MBC 뉴스데스크 (최신 인덱스 + 날짜 검증)
  try {
    const { pageDate, items } = // (12/31) 주소의 연도는 대상 날짜에서 — "2026"으로 박혀 있어 2027-01-01 밤부터 작년 마지막 방송분만 보고 0건이 될 뻔했다.
    await withPage(`https://imnews.imbc.com/replay/${D.slice(0, 4)}/nwdesk/`, p => p.evaluate(() => {
      const pageDate = (document.body.innerHTML.match(/20\d{2}-\d{2}-\d{2}/) || [])[0] || "";
      const m = new Map();
      document.querySelectorAll('a[href*="/nwdesk/article/"]').forEach(a => {
        const tit = a.querySelector('.tit');
        const t = (tit ? tit.textContent : a.textContent || '').replace(/\s+/g,' ').trim();
        if (t.length > 6 && !m.has(a.href)) m.set(a.href, { title: t, url: a.href });
      });
      return { pageDate, items: [...m.values()] };
    }));
    if (pageDate === D_DASH) push("중앙방송", "MBC 뉴스데스크", items);
    else push("중앙방송", "MBC 뉴스데스크", [], `사이트 최신분이 ${pageDate||"?"} — 대상(${D_DASH})과 불일치`);
  } catch (e) { push("중앙방송","MBC 뉴스데스크",[],"실패: "+e.message); }

  // SBS 8뉴스 (broad_date)
  try {
    const items = await withPage(`https://news.sbs.co.kr/news/programMain.do?prog_cd=R1&broad_date=${D}`, p => p.evaluate(() => {
      const m = new Map();
      document.querySelectorAll('a[href*="endPage.do?news_id="]').forEach(a => {
        let t = (a.textContent||'').replace(/\s+/g,' ').trim()
          .replace(/^(동영상 기사|알림|속보)\s*/,'').replace(/^\d{1,2}:\d{2}\s*/,'')
          .replace(/^(정치|경제|사회|국제|문화|스포츠|생활)\s*/,'').replace(/^\d+시간 전\s*/,'');
        const id = (a.href.match(/news_id=(N\d+)/)||[])[1];
        if (id && t.length > 8 && !m.has(id)) m.set(id, { title: t, url: `https://news.sbs.co.kr/news/endPage.do?news_id=${id}` });
      });
      return [...m.values()];
    }));
    push("중앙방송", "SBS 8뉴스", items.slice(0, 40));
  } catch (e) { push("중앙방송","SBS 8뉴스",[],"실패: "+e.message); }

  // JTBC 뉴스룸 — 프로그램 전용 페이지(/program/NG10000002). 리포트는 /video/NB… 형태.
  try {
    // ① 로컬 PC(한국 IP)가 21:40에 올려둔 파일을 우선 사용 — 해외 러너는 프로그램 페이지가 「공지사항」으로
    //    리다이렉트돼 목록을 못 받는다(2026-08-23 확인). 방송일이 오늘과 일치할 때만.
    let local = null;
    try { const j = JSON.parse(readFileSync("jtbc-latest.json", "utf8")); if (j.date === `${D.slice(0,4)}-${D.slice(4,6)}-${D.slice(6,8)}` && j.items?.length) local = j; } catch {}
    const { items, pageDate } = local ? { items: local.items, pageDate: `${D.slice(4,6)}-${D.slice(6,8)}` } : await withPage("https://news.jtbc.co.kr/program/NG10000002", async p => {
      // 목록이 실제로 그려질 때까지 대기 — 빈 껍데기만 받고 networkidle이 끝나기도 한다(0건 '성공' 방지)
      await p.waitForSelector('a[href*="/video/NB"]', { timeout: 30000 });
      // 목록은 첫 11건만 그려지고 「더보기」 버튼으로 펼쳐진다(스크롤로는 안 늘어남 — 2026-08-23 확인:
      // 그동안 매일 정확히 11건만 잡힌 원인). ⚠ 좁은 화면(기본 800×600)에선 헤더의 다른 "더보기" 링크가
      // 먼저 잡혀 공지사항 페이지로 이동해 버린다 → <button> 요소 중 텍스트가 정확히 "더보기"인 것만,
      // 목록 쪽(마지막 것)을 누르고, 주소가 바뀌면 즉시 중단.
      const pageUrl = p.url();
      for (let i = 0; i < 8; i++) {
        const before = await p.evaluate(() => document.querySelectorAll('a[href*="/video/NB"]').length);
        const clicked = await p.evaluate(() => {
          const bs = [...document.querySelectorAll("button")].filter(e => /^더\s?보기$/.test((e.textContent || "").trim()));
          if (!bs.length) return false; bs[bs.length - 1].click(); return true;
        });
        if (!clicked) break;
        await new Promise(r => setTimeout(r, 1500));
        if (p.url() !== pageUrl) { console.log("  JTBC: 더보기 클릭이 페이지 이동을 일으켜 중단 → " + p.url()); await p.goBack().catch(() => {}); break; }
        const after = await p.evaluate(() => document.querySelectorAll('a[href*="/video/NB"]').length);
        if (after <= before) break;
      }
      return p.evaluate(() => {
        const m = new Map();
        document.querySelectorAll('a[href*="/video/NB"]').forEach(a => {
          const t = (a.textContent||'').replace(/\s+/g,' ').trim();
          const id = (a.href.match(/(NB\d+)/)||[])[1];
          if (id && t.length > 8 && !m.has(id)) m.set(id, { title: t, url: `https://news.jtbc.co.kr/article/${id}` });
        });
        const dm = document.body.innerText.match(/(\d{1,2})월\s*(\d{1,2})일/);
        return { items: [...m.values()], pageDate: dm ? `${dm[1].padStart(2,"0")}-${dm[2].padStart(2,"0")}` : "" };
      });
    }, 2000);
    const want = `${D.slice(4,6)}-${D.slice(6,8)}`;
    if (!pageDate || pageDate === want) push("중앙방송", "JTBC 뉴스룸", items.slice(0, 40));
    else push("중앙방송", "JTBC 뉴스룸", [], `사이트 최신 방송분이 ${pageDate} — 대상(${want})과 불일치`);
  } catch (e) { push("중앙방송","JTBC 뉴스룸",[],"실패: "+e.message); }

  // TV조선 뉴스9 — 프로그램 전용 페이지(broadcast 뉴스판) + URL 날짜 필터로 그 방송분만
  try {
    const items = await withPage("https://broadcast.tvchosun.com/news/newspan/ch19.cstv", p => p.evaluate((dUrl) => {
      const m = new Map();
      document.querySelectorAll(`a[href*="html_dir/${dUrl}/"]`).forEach(a => {
        let t = (a.textContent||'').replace(/\s+/g,' ').trim()
          .replace(/^(정치|경제|사회|국제|문화|스포츠|생활|연예|날씨)\s+/, '');   // 앞 카테고리 라벨 제거
        if (t.length > 52) t = t.slice(0, 50) + '…';
        if (t.length > 8 && !m.has(a.href)) m.set(a.href, { title: t, url: a.href });
      });
      return [...m.values()];
    }, D_URL), 2000);
    // 주말 0건은 정상: 뉴스9 게시판(ch19)은 평일 방영분만 게시된다
    // (2026-07-26 일요일 실측 — 게시판에 금요일자 27건만 존재, 주말 뉴스 전용 게시판 자체가 없음)
    const dow = new Date(D_DASH + "T12:00:00Z").getUTCDay();
    const zeroNote = (dow === 0 || dow === 6)
      ? "주말은 뉴스9 미편성 — 게시판에 주말 방영분이 올라오지 않음 (정상)"
      : `뉴스9 페이지에 ${D_DASH}자 리포트 없음`;
    push("중앙방송", "TV조선 뉴스9", items.slice(0, 40), items.length === 0 ? zeroNote : undefined);
  } catch (e) { push("중앙방송","TV조선 뉴스9",[],"실패: "+e.message); }

  // 부산MBC (목록 항목 날짜 필터)
  try {
    const items = await withPage("https://busanmbc.co.kr/01_new/new01.asp", p => p.evaluate((dDash) => {
      const m = new Map();
      document.querySelectorAll('a[href*="NewsViewFunc"]').forEach(a => {
        const idx = ((a.getAttribute('href')||'').match(/NewsViewFunc\((\d+)/)||[])[1];
        const text = (a.textContent||'').replace(/\s+/g,' ').trim();
        if (!idx) return;
        const hasDate = text.includes(dDash);
        // (10/27) 목록형 항목은 <a> 안에 제목+요약 본문+기자명이 함께 들어 있어 textContent가 본문까지 붙는다 → title 속성·.ns_tit만 쓴다
        let t = ((a.getAttribute('title') || a.querySelector('.ns_tit, .h3')?.textContent || text).replace(/\s+/g,' ').replace(/20\d{2}-\d{2}-\d{2}/g,'').trim());
        if (hasDate && t.length > 6 && !m.has(idx))
          m.set(idx, { title: t.slice(0, 80), url: `https://busanmbc.co.kr/01_new/new01_view.asp?idx=${idx}` });
      });
      return [...m.values()];
    }, D_DASH), 2500);
    // 부산MBC 목록은 프로그램 구분이 없다(뉴스데스크 리포트 + 아침·낮 기사 혼재).
    // 상세 페이지의 게시 시각으로 판별: 뉴스데스크 방송분 = 20:00~21:59, 아침 기사 = 07시대.
    // 목록은 한 페이지 20건 — 바쁜 날(그날 20건↑)은 2페이지로 넘어간다. 1페이지 마지막 행이 아직 대상일이면 2페이지도 읽는다(2026-08-23).
    try {
      const lastDate = await withPage("https://busanmbc.co.kr/01_new/new01.asp", p => p.evaluate(() => {
        const rows = [...document.querySelectorAll('a[href*="NewsViewFunc"]')].map(a => ((a.textContent || '').match(/20\d{2}-\d{2}-\d{2}/) || [])[0]).filter(Boolean);
        return rows[rows.length - 1] || "";
      }), 1000);
      if (lastDate === D_DASH) {
        const more = await withPage("https://busanmbc.co.kr/01_new/new01.asp?page=2&mt=A&subt=4&smat=A&sl=", p => p.evaluate((dDash) => {
          const m = new Map();
          document.querySelectorAll('a[href*="NewsViewFunc"]').forEach(a => {
            const idx = ((a.getAttribute('href')||'').match(/NewsViewFunc\((\d+)/)||[])[1];
            const text = (a.textContent||'').replace(/\s+/g,' ').trim();
            if (!idx || !text.includes(dDash)) return;
            const t = (a.getAttribute('title') || a.querySelector('.ns_tit, .h3')?.textContent || text).replace(/\s+/g,' ').replace(/20\d{2}-\d{2}-\d{2}/g,'').trim();
            if (t.length > 6 && !m.has(idx)) m.set(idx, { title: t.slice(0, 80), url: `https://busanmbc.co.kr/01_new/new01_view.asp?idx=${idx}` });
          });
          return [...m.values()];
        }, D_DASH), 2000);
        const have = new Set(items.map(x => x.url));
        for (const it of more) if (!have.has(it.url)) items.push(it);
        if (more.length) console.log(`  부산MBC: 2페이지에서 ${more.length}건 추가`);
      }
    } catch {}
    // 2026-09-13부터 22시 실행에서만 브라우저 경로가 0건(낮 시간 러너 재현 시 정상 89링크). 원인 불명이라
    // 0건이면 진단 로그를 남기고 HTML 직접 파싱(서버 렌더링 목록)으로 한 번 더 긁는다. 1·2페이지.
    if (!items.length) {
      try {
        const diag = await withPage("https://busanmbc.co.kr/01_new/new01.asp", p => p.evaluate(() => ({
          url: location.href, title: document.title, n: document.querySelectorAll('a[href*="NewsViewFunc"]').length,
          dates: [...new Set(document.body.innerText.match(/20\d{2}-\d{2}-\d{2}/g) || [])].slice(0, 6) })), 2500);
        console.log(`  부산MBC 진단(브라우저 0건): ${JSON.stringify(diag)}`);
      } catch (e) { console.log(`  부산MBC 진단 실패: ${e.message}`); }
      for (const pg of ["", "?page=2&mt=A&subt=4&smat=A&sl="]) {
        try {
          const html = await (await fetch(`https://busanmbc.co.kr/01_new/new01.asp${pg}`, { headers: { "User-Agent": UA, "Accept-Language": "ko-KR,ko;q=0.9" } })).text();
          const re = /NewsViewFunc\((\d+)\)"[^>]*title="([^"]*)"[\s\S]{0,1500}?(20\d{2}-\d{2}-\d{2})<\/p>/g;
          let m, add = 0;
          while ((m = re.exec(html))) {
            if (m[3] !== D_DASH) continue;
            const url = `https://busanmbc.co.kr/01_new/new01_view.asp?idx=${m[1]}`;
            const title = m[2].replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&#39;/g, "'").trim().slice(0, 80);
            if (title.length > 6 && !items.some(x => x.url === url)) { items.push({ title, url }); add++; }
          }
          console.log(`  부산MBC HTML 직접 파싱${pg ? "(2p)" : ""}: ${add}건`);
          if (!add) break;
        } catch (e) { console.log(`  부산MBC HTML 직접 파싱 실패: ${e.message}`); break; }
      }
    }
    let deskItems = items;
    if (items.length) {
      const timed = await withPage("https://busanmbc.co.kr/01_new/new01.asp", p => p.evaluate(async (list) => {
        const out = [];
        for (const it of list.slice(0, 40)) {
          const idx = (String(it.url).match(/idx=(\d+)/) || [])[1];
          let hm = "";
          try {
            const h = await (await fetch(`/01_new/new01_view.asp?idx=${idx}`)).text();
            const m = h.replace(/<[^>]+>/g, " ").match(/\d{4}-\d{2}-\d{2}\s+(\d{1,2}):(\d{2})/);
            if (m) hm = `${m[1].padStart(2, "0")}:${m[2]}`;
          } catch {}
          out.push({ ...it, hm });
        }
        return out;
      }, items), 1500);
      const desk = timed.filter(x => /^(20|21):/.test(x.hm));
      if (desk.length) deskItems = desk.map(({ title, url }) => ({ title, url }));
    }
    push("부산방송", "부산MBC 뉴스데스크", deskItems.slice(0, 35),
      deskItems.length === 0 ? `목록에 ${D_DASH}자 기사 없음` : undefined);
  } catch (e) { push("부산방송","부산MBC 뉴스데스크",[],"실패: "+e.message); }

  // KNN 뉴스아이 (?date=)
  try {
    const items = await withPage(`https://news.knn.co.kr/news/program/newseye?date=${D}`, p => p.evaluate(() => {
      const m = new Map();
      document.querySelectorAll('a[href*="/news/article/"]').forEach(a => {
        const tit = a.querySelector('.tit');
        let t = (tit ? tit.textContent : a.textContent||'').replace(/\s+/g,' ').trim();
        t = t.replace(/\s*(사회|정치|경제|사건사고|날씨|문화|스포츠|국제|생활문화)$/,'');
        if (t.length > 6 && !m.has(a.href)) m.set(a.href, { title: t, url: a.href });
      });
      return [...m.values()];
    }));
    // (12/25) 0건이면 경고를 붙여 자동 보충이 돌게 한다 — 11/29·12/19·12/20에 경고 없이 0건으로 지나갔다(다른 주말은 3~6건).
    push("부산방송", "KNN 뉴스아이", items.slice(0, 40), items.length ? undefined : "수집 0건 — 방송이 없었거나 목록이 아직 안 올라옴(자동 보충 시도)");
  } catch (e) { push("부산방송","KNN 뉴스아이",[],"실패: "+e.message); }

  // SBS 부산 키워드 (부산 관련 SBS 보도 — 항목 날짜 필터)
  // ⚠ SBS 목록은 최근 기사에 절대날짜 대신 상대 표기("방금 전"·"N분 전"·"N시간 전"·"어제")를 섞어 쓴다
  //   (2026-07-26 실측 — 당일 기사가 전부 상대 표기라 0건 오탐). 상대 표기를 날짜로 환산해 함께 매칭한다.
  try {
    // (12/31) 목록은 한 쪽에 10건 — 그날 기사가 10건을 넘으면 1쪽만으로는 잘린다. 한 쪽이 전부 대상일 기사면 다음 쪽도 읽는다(최대 4쪽).
    const sbsKwPage = pg => withPage("https://news.sbs.co.kr/news/keywordList.do?keyword=%EB%B6%80%EC%82%B0" + (pg > 1 ? "&pageIdx=" + pg : ""), p => p.evaluate((dDot, nowKstMs) => {
      const dayOf = ms => new Date(ms).toISOString().slice(0, 10).replace(/-/g, ".");
      const m = new Map(); let rows = 0;
      document.querySelectorAll('a[href*="endPage.do?news_id="]').forEach(a => {
        const box = a.closest('li,div') || a;
        const boxText = (box.textContent||'').replace(/\s+/g,' ');
        const id = (a.href.match(/news_id=(N\d+)/)||[])[1];
        // (11/3) <a> 안에 제목(strong.sub)+요약(span.read)+매체·날짜가 함께 있어 textContent엔 본문이 붙는다 → title 속성·strong.sub만 쓴다
        let t = (a.getAttribute('title') || a.querySelector('strong.sub')?.textContent || a.textContent || '').replace(/\s+/g,' ').trim().replace(/^(동영상 기사|알림|속보)\s*/,'');
        if (!id || t.length <= 8 || m.has(id)) return;
        // 부산 칸은 부산 기사만(10/27 사용자 기준) — 키워드 목록에 전국 날씨가 섞여 온다(「[날씨] 오늘 대체로 맑고 건조…」). 부산이 제목에 있는 날씨만 남긴다.
        if (/^\[날씨\]/.test(t) && !/부산/.test(t)) return;
        let ok = boxText.includes(dDot);                          // 절대 표기 YYYY.MM.DD
        if (!ok) {
          const hr = boxText.match(/(\d+)\s*시간\s*전/);
          if (/방금 전|(\d+)\s*분\s*전|오늘/.test(boxText)) ok = dayOf(nowKstMs) === dDot;
          else if (hr) ok = dayOf(nowKstMs - Number(hr[1]) * 3600000) === dDot;
          else if (/어제/.test(boxText)) ok = dayOf(nowKstMs - 86400000) === dDot;
        }
        rows++;
        if (ok) m.set(id, { title: t, url: `https://news.sbs.co.kr/news/endPage.do?news_id=${id}` });
      });
      return { list: [...m.values()], rows };
    }, D_DOT, Date.now() + 9 * 3600 * 1000));
    const items = [];
    for (let pg = 1; pg <= 4; pg++) {
      const r = await sbsKwPage(pg);
      for (const it of r.list) if (!items.some(x => x.url === it.url)) items.push(it);
      if (pg > 1) console.log(`  SBS 부산관련: ${pg}쪽에서 ${r.list.length}건`);
      if (!r.rows || r.list.length < r.rows) break;   // 이 쪽에 다른 날 기사가 섞여 있으면 그날 기사는 여기서 끝
    }
    push("부산방송", "SBS 부산관련", items.slice(0, 25), items.length === 0 ? `${D_DOT}자 부산 태그 기사 없음` : undefined);
  } catch (e) { push("부산방송","SBS 부산관련",[],"실패: "+e.message); }

  // (12/17 사용자) 지면(내일 자 예고)·온라인 결산은 뺐다 — 이 보고는 중앙방송·부산방송만 본다. 지면은 아침 「부산 지면」 방이 맡는다.

  // ---- 맨 마지막: KBS부산 뉴스9 (방송 종료까지 대기) ----
  // KBS부산 뉴스9는 21:40쯤 시작해 22:10~22:20에 끝나고 리포트가 방송 중 순차 게시된다(2026-08-23 실측: 헤드라인 21:39 → 클로징 22:12).
  // 22:01에 긁으면 방송 도중이라 3~6건만 잡히고 클로징 마커도 없다 → 대상일이 오늘이면 22:20(KST)까지 기다렸다가 수집.
  // 시각이 아니라 '클로징 마커가 게시될 때까지' 2분마다 확인(최대 22:40 KST) — 8/20처럼 클로징이 22:21에 올라온 날도 마지막 리포트까지 담는다.
  // 완결성 > 즉시성 (사용자 결정 2026-08-23). 22:40이 넘어도 마커가 없으면 그때까지 게시된 것으로 보고한다.
  let kbsB = null;
  try {
    for (let i = 0; i < 20; i++) {
      kbsB = await kbsBusan();
      const nowK = new Date(Date.now() + 9 * 3600 * 1000);
      const kMin = nowK.getUTCHours() * 60 + nowK.getUTCMinutes();
      if (D !== todayKST || kbsB.closed || kMin >= 22 * 60 + 40 || kMin < 21 * 60) break;
      console.log(`KBS부산 뉴스9: 아직 방송 중(클로징 없음, ${kbsB.length}건) — 2분 뒤 재확인`);
      await new Promise(r => setTimeout(r, 120000));
    }
    push("부산방송", "KBS부산 뉴스9", kbsB, kbsB.closed ? undefined : (kbsB.length ? "클로징 마커 없이 마감 — 방송 중 게시분까지만" : undefined));
  } catch (e) { push("부산방송","KBS부산 뉴스9",[],"API 실패: "+e.message); }
  // ---- (12/31) KBS 뉴스9 다시 받기 ----
  // 리포트가 방송 뒤에 순서대로 올라온다(12/30 실측: 마지막 게시 22:13). 22:01에 받은 목록은 최근 열흘 중 닷새가 1~9건 모자랐다.
  // 클로징 표시가 있고, 2분 간격으로 두 번 받아 건수가 같을 때 확정한다(클로징 뒤에 올라오는 리포트도 있어 표시만으로는 모자라다). 최대 22:40.
  try {
    let prev = -1, fin = null, settled = false;
    for (let i = 0; i < 20; i++) {
      fin = await kbs9Central();
      const nowK = new Date(Date.now() + 9 * 3600 * 1000), kMin = nowK.getUTCHours() * 60 + nowK.getUTCMinutes();
      if (D !== todayKST) { settled = true; break; }
      if (fin.closed && fin.length === prev) { settled = true; break; }
      if (kMin >= 22 * 60 + 40 || kMin < 21 * 60) break;
      prev = fin.length;
      console.log(`KBS 뉴스9: 게시가 아직 이어지는 중(${fin.length}건${fin.closed ? "" : ", 클로징 없음"}) — 2분 뒤 재확인`);
      await new Promise(r => setTimeout(r, 120000));
    }
    const slot = results.find(r => r.source === "KBS 뉴스9");
    if (slot && fin && fin.length >= slot.items.length) {
      if (fin.length > slot.items.length) console.log(`KBS 뉴스9: 처음 ${slot.items.length}건 → 다시 받아 ${fin.length}건`);
      slot.items = fin; delete slot.note;
      if (!settled && fin.length) slot.note = "게시가 끝났는지 확인하지 못하고 마감 — 그때까지 올라온 것만";
    }
  } catch (e) { console.log("KBS 뉴스9 다시 받기 실패(처음 받은 목록을 쓴다):", e.message); }
} finally {
  await browser.close();
}

// ===== 키워드 스캔 1단계: 수집기사 제목 매치 (정확·오탐 없음) =====
// ※ 본문 언급은 아래 네이버 24시간 창 검색이 담당 — 네이버는 기사 '본문만' 색인하므로
//   페이지 사이드바("많이 본 뉴스" 등)로 인한 오탐이 원천적으로 없다.
if (KEYWORDS.length) {
  const all = results.flatMap(s => s.items);
  for (const it of all) if (KEYWORDS.some(k => it.title.includes(k))) it.kw = true;
  console.log(`\n키워드 제목 매치(수집기사): ${all.filter(it => it.kw).length}건`);
}

// ===== 키워드 스캔 2단계: 24시간 창 전체매체 검색 (네이버 뉴스 API) =====
// 전날 22:01 ~ 당일 22:01 사이 발행된, 우리 모니터링 방송 7개사의 키워드 언급(제목+본문) 기사 전부.
if (KEYWORDS.length && process.env.NAVER_ID && process.env.NAVER_SECRET) {
  const KW_DOMAINS = [
    { host: "news.kbs.co.kr",  name: "KBS" },
    { host: "imnews.imbc.com", name: "MBC" },
    { host: "news.sbs.co.kr",  name: "SBS" },
    { host: "jtbc.co.kr",      name: "JTBC" },
    { host: "tvchosun.com",    name: "TV조선" },
    { host: "knn.co.kr",       name: "KNN" },
    { host: "busanmbc.co.kr",  name: "부산MBC" },
  ];
  const end   = new Date(`${D_DASH}T22:01:00+09:00`);
  const start = new Date(end.getTime() - 24 * 3600 * 1000);
  // NAVER API HUB (신규 체계, 2026-06 이관): naverapihub.apigw.ntruss.com + X-NCP-APIGW-* 헤더
  const naverH = { "X-NCP-APIGW-API-KEY-ID": process.env.NAVER_ID, "X-NCP-APIGW-API-KEY": process.env.NAVER_SECRET };
  const stripB = s => String(s).replace(/<[^>]+>/g, "").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g,"<").replace(/&gt;/g,">");
  const winItems = [];
  const takeIfInWindow = it => {
    const pub = new Date(it.pubDate);
    if (!(pub > start && pub <= end)) return;
    const dom = KW_DOMAINS.find(d => (it.originallink || it.link || "").includes(d.host));
    if (!dom || /옥천/.test(stripB(it.title))) return;   // 옥천군의원 동명이인 제외(실시간 수집과 같은 기준)
    winItems.push({ title: stripB(it.title), url: it.originallink || it.link, kw: true, srcName: dom.name, time: pub.toISOString() });
  };
  try {
    // (12/31) 새 조건(2027-01-25 16시~, 최신순 없음·검색어당 200건): 「전재수」 하나로는 최근 기사의 37%만 잡힌다(12/30 실측).
    //   실시간 수집과 같은 검색어 묶음(alert.mjs의 JEON_NEW_Q·JEON_NEW_WIDE)을 전부 200건씩 훑는다 — 밤에 한 번, 약 110회 호출.
    if (naverMode() === "new") {
      let qs = KEYWORDS;
      try {
        const src = readFileSync("../alert.mjs", "utf8");
        const listOf = name => (src.match(new RegExp("process\\.env\\." + name + " \\|\\| \"([^\"]+)\"")) || [])[1] || "";
        const got = (listOf("JEON_NEW_Q") + "|" + listOf("JEON_NEW_WIDE")).split("|").map(x => x.trim()).filter(Boolean);
        if (got.length) qs = got;
      } catch (e) { console.error("  검색어 묶음을 읽지 못해 기본 검색어만 씁니다:", e.message); }
      for (const q of qs) {
        const res = await naverNews(naverH, q, { offset: 0, newWant: 200 });
        if (!res.ok) console.error(`  네이버 검색 실패(${q}):`, res.status, res.why || "");
        res.items.forEach(takeIfInWindow);
        await new Promise(r => setTimeout(r, 150));
      }
      console.log(`  새 조건 검색: 검색어 ${qs.length}개`);
    }
    else for (const kw of KEYWORDS) {
      for (let startIdx = 1; startIdx <= 901; startIdx += 100) {
        const res = await naverNews(naverH, kw, { offset: startIdx - 1, newWant: 100 });   // 새 조건: 200건 창까지
        if (!res.ok) console.error(`  네이버 검색 실패(${kw}, ${startIdx}):`, res.status, res.why || "");
        const items = res.items;
        items.forEach(takeIfInWindow);
        if (items.length < 100) break; // 마지막 페이지
        const oldest = items.length ? new Date(items[items.length-1].pubDate) : null;
        if (oldest && oldest < start) break; // 창 밖으로 벗어남
      }
    }
    // (12/31) 실시간 수집이 쌓아 둔 색인(archive/jeon)에서도 같은 창의 방송사 기사를 더한다 — 밤 검색이 놓친 것을 메운다.
    //   색인은 한 시간에 한 번 저장소에 올라오므로 마지막 한 시간분은 없을 수 있다(그 몫은 위 검색이 맡는다).
    try {
      const before = winItems.length, have = new Set(winItems.map(w => w.url));
      for (const day of [D_PREV, D]) {
        let txt = ""; try { txt = readFileSync(`../archive/jeon/${day.slice(0,4)}-${day.slice(4,6)}-${day.slice(6,8)}.jsonl`, "utf8"); } catch { continue; }
        for (const l of txt.split("\n")) { if (!l) continue; try { const r = JSON.parse(l); if (!have.has(r.url)) { have.add(r.url); takeIfInWindow({ title: r.t, originallink: r.url, link: r.link, pubDate: r.pub }); } } catch {} }
      }
      console.log(`  실시간 색인에서 더한 방송사 기사: ${winItems.length - before}건`);
    } catch (e) { console.error("  실시간 색인 읽기 실패:", e.message); }
    // 기사 고유 ID 추출 (같은 기사가 다른 URL 형태로 와도 매칭되도록)
    const keyOf = u => {
      u = String(u);
      const pats = [/ncd=(\d+)/, /news_id=(N\d+)/, /(NB\d{6,})/, /article\/(\d+_\d+)/, /html_dir\/([\d/]+\d+)\.html/,
                    /knn\.co\.kr\/news\/article\/(\d+)/, /idx=(\d+)/, /key=([\d.]+)/, /view\.php\?code=(\d+)/];
      for (const p of pats) { const m = u.match(p); if (m) return m[1]; }
      return u.replace(/^https?:\/\//, "").replace(/\?.*$/, "").replace(/\/$/, "");
    };
    // 창 검색 히트가 이미 수집된 기사면 → 그 기사에 kw 마킹(엑셀 표에서 강조됨), 아니면 신규 목록으로
    const byKey = new Map();
    for (const s of results) for (const it of s.items) byKey.set(keyOf(it.url), it);
    const freshList = [];
    for (const w of winItems) {
      const k = keyOf(w.url);
      if (byKey.has(k)) byKey.get(k).kw = true;
      else freshList.push(w);
    }
    const dedup = [...new Map(freshList.map(it => [keyOf(it.url), it])).values()];
    results.push({ group: "키워드검색", source: `${KEYWORDS.join("·")} 24시간(전체매체)`, items: dedup });
    console.log(`키워드 24시간 창 검색: ${winItems.length}건 (신규 ${dedup.length}건) [${start.toISOString().slice(0,16)} ~ ${end.toISOString().slice(0,16)} UTC]`);
  } catch (e) {
    results.push({ group: "키워드검색", source: `${KEYWORDS.join("·")} 24시간(전체매체)`, items: [], note: "네이버 API 실패: " + e.message });
  }
} else if (KEYWORDS.length) {
  console.log("(네이버 API 키 미설정 — 24시간 창 검색 생략, 수집기사 본문 스캔만 수행)");
}

mkdirSync("data", { recursive: true });
writeFileSync("data/broadcasters.json", JSON.stringify({ date: D_DASH, keywords: KEYWORDS, sources: results }, null, 2));
console.log(`\n저장: data/broadcasters.json (${D_DASH})`);
