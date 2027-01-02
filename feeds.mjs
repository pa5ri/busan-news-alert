// 언론사 직접 수집(공식 RSS) — 네이버 검색 API 변경(2027-01-25: 20건·관련도순만·일 5,000건) 대비.
// 네이버 「부산」 최신순 검색을 대신할 본체 입구. 각 언론사가 스스로 내보내는 RSS만 읽는다(robots 허용 확인분).
//   · 구글 뉴스 RSS는 쓰지 않는다(구글이 자동 접근을 막아 둠 — 12/25 전문가 토론 결론).
//   · 매체당 5분에 한 번만 읽는다(alert.mjs가 주기를 지킨다). 제목·링크·요약·발행 시각만 쓴다.
//   · 결과는 네이버 검색 결과와 같은 모양 { title, link, originallink, description, pubDate } — 뒤 흐름을 그대로 쓴다.
// 주소가 바뀌어 0건이 이어지면 alert.mjs의 수집 경보가 알려 준다. 고칠 곳은 아래 FEEDS 한 줄.

export const FEEDS = [
  // 통신 3사 — 부산 기사 물량의 16%
  { name: "연합뉴스", url: "https://www.yna.co.kr/rss/news.xml" },
  { name: "연합뉴스", url: "https://www.yna.co.kr/rss/local.xml" },
  { name: "연합뉴스", url: "https://www.yna.co.kr/rss/politics.xml" },
  { name: "뉴시스", url: "https://www.newsis.com/RSS/sokbo.xml" },
  { name: "뉴시스", url: "https://www.newsis.com/RSS/country.xml" },
  { name: "뉴시스", url: "https://www.newsis.com/RSS/politics.xml" },
  { name: "뉴스1", url: "https://www.news1.kr/api/feeds/google/" },
  { name: "뉴스1", url: "https://www.news1.kr/api/feeds/google/?category_id=20" },
  // 지역지
  { name: "국제신문", url: "https://www.kookje.co.kr/news2011/rss/newslist.xml" },
  // 중앙지·경제지·인터넷
  { name: "동아일보", url: "https://rss.donga.com/total.xml" },
  { name: "경향신문", url: "https://www.khan.co.kr/rss/rssdata/total_news.xml" },
  { name: "한겨레", url: "https://www.hani.co.kr/rss/" },
  { name: "매일경제", url: "https://www.mk.co.kr/rss/30000001/" },
  { name: "한국경제", url: "https://www.hankyung.com/feed/all-news" },
  { name: "서울경제", url: "https://www.sedaily.com/rss/newsall" },
  { name: "아시아경제", url: "https://www.asiae.co.kr/rss/all.htm" },
  { name: "국민일보", url: "https://www.kmib.co.kr/rss/data/kmibRssAll.xml" },
  { name: "세계일보", url: "https://www.segye.com/Articles/RSSList/segye_recent.xml" },
  { name: "파이낸셜뉴스", url: "https://www.fnnews.com/rss/r20/fn_realnews_all.xml" },
  { name: "이투데이", url: "https://rss.etoday.co.kr/eto/etoday_news_all.xml" },
  { name: "노컷뉴스", url: "https://rss.nocutnews.co.kr/nocutnews.xml" },
  { name: "프레시안", url: "https://www.pressian.com/api/v3/site/rss/news" },
  { name: "헤럴드경제", url: "https://biz.heraldcorp.com/rss/google/newsAll" },
  { name: "머니투데이", url: "https://rss.mt.co.kr/mt_news.xml" },
  { name: "서울신문", url: "https://www.seoul.co.kr/xml/rss/rss_top.xml" },
  { name: "국제뉴스", url: "https://www.gukjenews.com/rss/allArticle.xml" },
  { name: "아이뉴스24", url: "https://www.inews24.com/rss/news_inews.xml" },
];

// 전체 기사 피드에서 우리 것만 고르는 거름말 — 네이버 「부산」·전재수·시당위원장 검색에 해당
export const FEED_WORDS = /부산|전재수|박홍배|이성권/;

const UA = "Mozilla/5.0 (compatible; busan-monitor-rss/1.0)";
const ENT = { "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'", "&#39;": "'", "&nbsp;": " ", "&amp;": "&" };
const unent = s => String(s).replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&(lt|gt|quot|apos|#39|nbsp|amp);/g, m => ENT[m] || m);
const clean = s => unent(String(s || "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const tag = (block, name) => (block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i")) || [])[1] || "";

// RSS 본문(XML 문자열) → 기사 배열. RSS 2.0(<item>)과 Atom(<entry>) 둘 다 받는다.
export function parseFeed(xml, name) {
  const out = [];
  const blocks = xml.match(/<item[\s>][\s\S]*?<\/item>/gi) || xml.match(/<entry[\s>][\s\S]*?<\/entry>/gi) || [];
  for (const b of blocks) {
    const title = clean(tag(b, "title"));
    let link = clean(tag(b, "link"));
    if (!/^https?:\/\//.test(link)) link = (b.match(/<link[^>]*href=["']([^"']+)["']/i) || [])[1] || clean(tag(b, "guid"));
    if (!title || !/^https?:\/\//.test(link)) continue;
    const when = clean(tag(b, "pubDate") || tag(b, "dc:date") || tag(b, "published") || tag(b, "updated"));
    const t = Date.parse(when);
    out.push({
      title, link: unent(link), originallink: unent(link),
      description: clean(tag(b, "description") || tag(b, "summary") || tag(b, "content:encoded")).slice(0, 300),
      pubDate: Number.isFinite(t) ? new Date(t).toUTCString() : "",
      feed: name,
    });
  }
  return out;
}

async function fetchFeed(f) {
  const ac = new AbortController(); const to = setTimeout(() => ac.abort(), 12000);
  try {
    const r = await fetch(f.url, { headers: { "User-Agent": UA, "Accept": "application/rss+xml, application/xml, text/xml, */*" }, signal: ac.signal });
    if (!r.ok) return { ...f, ok: false, why: `HTTP ${r.status}`, items: [] };
    const buf = Buffer.from(await r.arrayBuffer());
    // 글자 깨짐 방지: 응답 머리글·XML 선언의 인코딩을 따른다(EUC-KR 피드 대비)
    const enc = ((r.headers.get("content-type") || "").match(/charset=([\w-]+)/i) || buf.subarray(0, 200).toString("latin1").match(/encoding=["']([\w-]+)["']/i) || [])[1] || "utf-8";
    let xml; try { xml = new TextDecoder(enc.toLowerCase()).decode(buf); } catch { xml = buf.toString("utf8"); }
    const items = parseFeed(xml, f.name);
    return { ...f, ok: items.length > 0, why: items.length ? "" : "기사 0건(주소·형식 변경 의심)", items };
  } catch (e) { return { ...f, ok: false, why: e.name === "AbortError" ? "시간 초과" : e.message, items: [] }; }
  finally { clearTimeout(to); }
}

// ── RSS가 없는 매체의 자체 통로 (2027-01-02) ──
// 부산일보: 자체 검색 자료 주소에 「전재수」로 묻는다 — 최신순, 본문까지 함께 온다(그래서 본문 확인이 따로 필요 없다).
// 부산MBC: 뉴스 목록 화면의 최근 이틀치 — 지역 방송이라 거름말 없이 전부 넘기고, 이름은 뒤에서 본문을 열어 확인한다.
// 돌려주는 모양은 fetchFeed와 같다. 항목의 keep=true 는 거름말을 건너뛴다는 뜻, jeon 은 이미 확인된 이름 위치.
const SITE_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
const kstDay = (off = 0) => new Date(Date.now() + 9 * 3600e3 - off * 86400e3).toISOString().slice(0, 10);
async function busanIlbo() {
  const f = { name: "부산일보", url: "https://search.busan.com/openSearch/totalSearch" };
  try {
    const r = await fetch(f.url, { method: "POST", signal: AbortSignal.timeout(12000),
      headers: { "User-Agent": SITE_UA, "Content-Type": "application/x-www-form-urlencoded", "Referer": "https://www.busan.com/search/index.php" },
      body: new URLSearchParams({ query: "전재수", startCount: "0", listCount: "30", sfield: "TITLE,CONTENTS" }) });
    if (!r.ok) return { ...f, ok: false, why: `HTTP ${r.status}`, items: [] };
    const list = (await r.json()).CONTENTS_LIST || [];
    const items = [];
    for (const x of list) {
      const title = clean(x.ART_TITLE), body = clean(x.ART_CONTENT), id = String(x.ARTICLE_ID || "");
      if (!/^\d{15,}$/.test(id) || !title) continue;
      const inTitle = /전재수/.test(title), i = body.indexOf("전재수");
      if (!inTitle && i < 0) continue;                                   // 검색이 느슨하게 잡은 것은 버린다
      const t = Date.parse(String(x.PRESSDATE || "").replace(" ", "T") + "+09:00");
      items.push({ title, link: `https://www.busan.com/view/busan/view.php?code=${id}`, originallink: `https://www.busan.com/view/busan/view.php?code=${id}`,
        description: (i >= 0 ? body.slice(Math.max(0, i - 60), i + 220) : body.slice(0, 280)), pubDate: new Date(t || Date.now()).toUTCString(), feed: f.name, keep: true, jeon: inTitle ? "제목" : "본문" });
    }
    return { ...f, ok: list.length > 0, why: list.length ? "" : "검색 결과 0건(주소·형식 변경 의심)", items };
  } catch (e) { return { ...f, ok: false, why: e.name === "TimeoutError" ? "시간 초과" : e.message, items: [] }; }
}
async function busanMbc() {
  const f = { name: "부산MBC", url: "https://busanmbc.co.kr/01_new/new01.asp" };
  try {
    const r = await fetch(f.url, { headers: { "User-Agent": SITE_UA, "Accept-Language": "ko-KR,ko;q=0.9" }, signal: AbortSignal.timeout(12000) });
    if (!r.ok) return { ...f, ok: false, why: `HTTP ${r.status}`, items: [] };
    const buf = Buffer.from(await r.arrayBuffer()); let html = buf.toString("utf8");
    if (/euc-kr/i.test(html.slice(0, 1500)) || /charset=euc-kr/i.test(r.headers.get("content-type") || "")) html = new TextDecoder("euc-kr").decode(buf);
    const days = new Set([kstDay(0), kstDay(1)]), seen = new Set(), items = []; let all = 0;
    for (const m of html.matchAll(/NewsViewFunc\((\d+)\)["'][^>]*title=["']([^"']+)["']([\s\S]{0,1500}?)<\/a>/g)) {
      all++;
      const day = (m[3].match(/20\d\d-\d\d-\d\d/) || [])[0] || "";
      if (seen.has(m[1]) || !days.has(day)) continue; seen.add(m[1]);
      const link = `https://busanmbc.co.kr/01_new/new01_view.asp?idx=${m[1]}`;
      items.push({ title: clean(m[2]), link, originallink: link, description: "", pubDate: new Date().toUTCString(), feed: f.name, keep: true });
    }
    return { ...f, ok: all > 0, why: all ? "" : "목록 0건(화면 구조 변경 의심)", items };
  } catch (e) { return { ...f, ok: false, why: e.name === "TimeoutError" ? "시간 초과" : e.message, items: [] }; }
}
export const SITES = [busanIlbo, busanMbc];

// 모든 피드를 한 번 읽는다. { items: 거름말에 걸린 기사(주소 중복 제거), report: 피드별 성공·실패 }
export async function collectFeeds(feeds = FEEDS) {
  const results = await Promise.all([...feeds.map(fetchFeed), ...(feeds === FEEDS ? SITES.map(fn => fn()) : [])]);
  const seen = new Set(), items = [];
  for (const r of results) for (const it of r.items) {
    if (!it.keep && !FEED_WORDS.test(it.title) && !FEED_WORDS.test(it.description)) continue;
    const k = it.link.replace(/^https?:\/\/(www\.)?/, "").replace(/#.*$/, "");
    if (seen.has(k)) continue; seen.add(k); items.push(it);
  }
  return { items, report: results.map(r => ({ name: r.name, url: r.url, ok: r.ok, why: r.why, n: r.items.length })) };
}

// 손으로 돌려 보는 점검:  node feeds.mjs
if (process.argv[1] && process.argv[1].replace(/\\/g, "/").endsWith("/feeds.mjs")) {
  const { items, report } = await collectFeeds();
  for (const r of report) console.log(`${r.ok ? "✓" : "✗"} ${r.name.padEnd(8)} ${String(r.n).padStart(3)}건 ${r.why || ""}  ${r.url}`);
  console.log(`\n거름말에 걸린 기사 ${items.length}건 (피드 ${report.filter(r => r.ok).length}/${report.length} 성공)`);
  for (const it of items.slice(0, 12)) console.log(` · [${it.feed}] ${it.title.slice(0, 50)} | ${it.pubDate.slice(5, 22)}`);
}
