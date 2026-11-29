// 기사 분야 판별 — ① 네이버 섹션코드(sid) 우선 ② 없으면 제목/맥락 키워드로 추정
// 분야: 정치 / 경제 / 사회 / 문화 / 스포츠 / 기타
export const CATS = ["정치", "경제", "사회", "생활/문화", "IT/과학", "세계", "스포츠", "기타"];

// 네이버 sid → 우리 분야 (네이버 섹션 체계 그대로)
const SID_MAP = {
  "100": "정치", "101": "경제", "102": "사회",
  "103": "생활/문화",
  "104": "세계",
  "105": "IT/과학",
  "107": "스포츠",
  // 106(연예)는 수집 단계에서 이미 제외됨
};

// 키워드 규칙 (sid가 없는 기사용). 제목에서 먼저 판정하고, 위에서부터 우선순위.
// 스포츠·정치를 앞에 두는 이유: 이 둘은 고유 어휘가 뚜렷해 오분류가 적다.
const RULES = [
  ["스포츠", /롯데 자이언츠|자이언츠|아이파크|BNK ?썸|프로야구|프로축구|K리그|KBO|MLB|타율|홈런|투수|타자|선발 ?등판|우승|구단|사직구장|야구장|월드컵|올림픽|축구협회|프로농구|프로배구|감독 ?선임|스포츠/],
  ["정치", /시의회|의원|국회|당원|민주당|국민의힘|개혁신당|조국혁신당|시정질문|공천|선거|재검표|대통령|장관|청문회|당대표|여야|야당|여당|시장|구청장|군수|교육감|조례|법안|정무|시정|행정|공무원|당직|정책|예산|국정|정부/],
  ["IT/과학", /인공지능|AI|반도체|데이터센터|클라우드|플랫폼|앱|스마트폰|갤럭시|아이폰|통신|5G|6G|로봇|드론|배터리|이차전지|바이오|백신|우주|위성|발사체|연구진|연구원|논문|과학|기술 ?개발|특허|디지털|사이버|해킹|블록체인|코인|양자/],
  ["세계", /트럼프|바이든|시진핑|푸틴|미국|중국|일본|러시아|우크라이나|이스라엘|이란|유럽|EU|UN|외교|정상회담|관세 ?협상|수교|해외|국제/],
  ["생활/문화", /유네스코|세계유산|문화재|국가유산|공연|전시|축제|영화|영화제|음악|콘서트|오페라|미술|박물관|도서관|한류|웹툰|드라마|예술|작가|문학|건축|관광|여행|맛집|카페|문화|생활/],
  ["경제", /기업|매출|영업이익|투자|증시|주가|코스피|금리|물가|수출|무역|산업|공장|일자리|고용|취업|창업|스타트업|은행|금융|부동산|아파트 ?값|분양|집값|전세|상권|소상공인|관세|조선업|항만|물류|크루즈|면세|백화점|유통|경제/],
  ["사회", /사고|화재|사망|부상|구조|추락|침수|폭염|한파|태풍|장마|호우|지진|교통|버스|지하철|경찰|검찰|법원|재판|구속|입건|기소|징역|피해|범죄|사기|마약|음주운전|학교|교육|병원|의료|복지|환경|미세먼지|쓰레기|안전|소방|실종|날씨|기온/],
];

// 연예/예능성 기사 (수집 단계 필터를 빠져나온 사진·인터뷰 기사) → 분류에서 '기타'로 격리
const ENT_HINT = /\[사진\]|\[포토\]|연예|예능|배우|가수|아이돌|개그|코미디|방송인|유튜버|드라마 ?출연|열애|결혼 ?발표|프러포즈|SNS ?화제|부코페|웃음|스타|팬미팅|화보/;

// 시정 핵심 공약·현안(전재수 시정 어젠다)은 어떤 워딩과 섞여도 '정치'로 — 2026-08-26 사용자 결정.
// 예: 조선일보가 돔구장 유치 경쟁을 '폭염'에 빗댄 기사 → 날씨가 아니라 정치. 스포츠 규칙('야구장')보다도 우선.
// 2026-09-01 '중요시책'으로 재정의(공약이 아닌 시정 현안도 포함) — 8월 실측 물량으로 정교화:
//   추가: 해수부 부산 이전·신청사(30건/월), 북항 복합환승센터(시정 현안), 민생 100일(전재수 시책 브랜드)
//   조임: '글로벌 허브'는 허브도시·특별법 맥락만(부산대 'AI 글로벌 허브' 같은 오탐 제외)
//   제외 유지: 북항·산업은행 단독어(일반 기사 다수), 엑스포·광역철도(부산 시책 아님), 정무직·조직개편(정치 갈등 → 정치/시의회)
// 2026-10-02: 키워드를 agenda.json(데이터 파일)으로 분리 — 코드 수정 없이 텔레그램 명령·파일 편집으로 최신화.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
const AGENDA_FILE = join(dirname(fileURLToPath(import.meta.url)), "agenda.json");
let AGENDA = { terms: [] };
let MAYOR_AGENDA = /(?!)/;
export function agendaReload() {
  try { AGENDA = JSON.parse(readFileSync(AGENDA_FILE, "utf8")); } catch (e) { console.error("agenda.json 읽기 실패:", e.message); }
  const pats = (AGENDA.terms || []).map(t => t.pattern).filter(Boolean);
  MAYOR_AGENDA = pats.length ? new RegExp(pats.join("|")) : /(?!)/;
  return AGENDA.terms.length;
}
agendaReload();
export const agendaTerms = () => AGENDA.terms.map(t => ({ ...t }));
/** 어느 시책어에 걸렸는지(없으면 null) */
export const agendaHit = t => { const s = String(t || ""); for (const x of AGENDA.terms) { try { if (new RegExp(x.pattern).test(s)) return x.name; } catch {} } return null; };
export function agendaAdd(name, pattern) {
  name = String(name || "").trim(); pattern = String(pattern || name).trim();
  if (!name) throw new Error("이름이 비었습니다");
  new RegExp(pattern);   // 패턴 검증(틀리면 throw)
  const i = AGENDA.terms.findIndex(t => t.name === name);
  const rec = { name, pattern, since: new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10), note: "텔레그램 명령" };
  if (i >= 0) AGENDA.terms[i] = { ...AGENDA.terms[i], ...rec }; else AGENDA.terms.push(rec);
  writeFileSync(AGENDA_FILE, JSON.stringify(AGENDA, null, 2) + "\n"); agendaReload(); return i < 0;
}
export function agendaRemove(name) {
  name = String(name || "").trim();
  const before = AGENDA.terms.length;
  AGENDA.terms = AGENDA.terms.filter(t => t.name !== name);
  if (AGENDA.terms.length === before) return false;
  writeFileSync(AGENDA_FILE, JSON.stringify(AGENDA, null, 2) + "\n"); agendaReload(); return true;
}
/** 시정 핵심공약 기사인가 — 전용 방(핵심공약) 라우팅용. 아카이브 분야 태그는 categorize()가 '정치'로 남긴다. */
export const isAgenda = t => MAYOR_AGENDA.test(String(t || ""));

export function categorize(item) {
  const title = String(item.t || item.title || "");
  if (ENT_HINT.test(title)) return "기타";
  if (MAYOR_AGENDA.test(title)) return "정치";
  // ① 제목 키워드가 뚜렷하면 그것을 신뢰 (통신사 사진캡션 등 sid가 엉뚱한 경우 방지)
  for (const [cat, re] of RULES) if (re.test(title)) return cat;
  // ② 네이버 섹션코드
  const m = String(item.nlink || item.url || "").match(/[?&]sid=(\d+)/);
  if (m && SID_MAP[m[1]]) return SID_MAP[m[1]];
  // ③ 맥락(본문 앞부분)으로 마지막 추정
  const ctx = String(item.ctx || "");
  for (const [cat, re] of RULES) if (re.test(ctx)) return cat;
  return "기타";
}

// ── 단독·속보 판별 + 부산 관련성 판정 ──
// 부산 지명(구·군·주요 지역)
export const BUSAN_PLACE = /부산|해운대|기장|사하|사상|영도|동래|금정|수영구|부산진|강서구|연제|남포|서면|센텀|광안|자갈치|북항|사직|구덕|가덕|낙동강|온천천|을숙도|다대포|송정|태종대|감천|초량|덕천|하단|명지|정관|일광/;
// 부산 기관·기업 (본문 언급만으로도 부산 사안임을 보증)
export const BUSAN_ORG = /부산시|부산광역시|부산시의회|부산시교육청|부산경찰청|부산소방|부산항|부산항만공사|부산은행|BNK|부산대|부경대|동아대|부산교통공사|벡스코|부산국제|에어부산|부산상의|부산상공회의소|부산지법|부산지검|부산고법|롯데 ?자이언츠|KNN|부산일보|국제신문|김해공항|부산박물관|부산의료원|부산연구원|부산관광공사|부산신항/;
// 여러 지역을 나란히 열거하는 '스침' 패턴 (부산이 그중 하나로만 등장)
const LIST_MENTION = /부산[,·\s]*(대전|대구|광주|인천|울산|경남|경북|전남|전북|충남|충북|강원|제주|서울|세종)|(대전|대구|광주|인천|울산|경남|경북|전남|전북|충남|충북|강원|제주|서울|세종)[,·\s]*부산/;

export const isExclusive = t => /\[단독\]|【단독】|^단독\s/.test(String(t));
export const isBreaking  = t => /\[속보\]|【속보】|^속보\s/.test(String(t));
export const isScoop = t => isExclusive(t) || isBreaking(t);

/**
 * 부산 사안인지 판정 (단독·속보 방에 넣을지 결정)
 * ① 제목에 부산 지명/기관 → 통과
 * ② 제목엔 없어도 본문에 부산 기관 언급 → 통과
 * ③ 본문에 부산 지명이 2회 이상 → 통과
 * ④ 다른 시·도와 나란히 열거된 스침만 있으면 → 제외
 */
export function isBusanRelevant(item) {
  const title = String(item.t || item.title || "");
  const ctx = String(item.ctx || item.description || "");
  // ① 제목에 부산 지명/기관이 있으면 부산 사안 (가장 강한 신호)
  if (BUSAN_PLACE.test(title) || BUSAN_ORG.test(title)) return true;
  // ② 제목에 없다면, 본문 언급이 '스침'인지 판별해 걸러낸다
  //    - 개최지 언급형: "부산 벡스코에서 열린 제48차…" (부산이 장소일 뿐, 사안은 전국·해외)
  //    - 경력 나열형:  "부산지검 부장, 대검 과장 등을 거친" (인물 프로필)
  //    - 지점 나열형:  "서울 인천 부산 제주에 각각 1개소" (기업 사업장 열거)
  const isVenueOnly  = /부산\s*(벡스코|해운대구? 벡스코)?\S*\s*에서\s*(열린|열리고|열리는|개최|개막)/.test(ctx) && !BUSAN_ORG.test(title);
  const isCareerList = /부산(지검|고검|지법|고법|경찰서|지방국세청)[^.]{0,40}(거친|지낸|역임|출신|부장|과장|차장)/.test(ctx);
  const isBranchList = LIST_MENTION.test(ctx);
  // 전국 단위 사안(제도·정책·통계·정치일정)에서 부산이 예시로만 스친 경우
  const isNationwide = /(전국|모든|전 지역|시중·지방은행|권역별|지자체)[^.]{0,30}(시행|도입|확대|추진|설명회|협약)/.test(ctx)
                    || /(당대표|전당대회|여론조사|지지율|권한쟁의|국정조사|헌재)/.test(title);
  if (isVenueOnly || isCareerList || isBranchList || isNationwide) return false;
  // ③ 부산 기관이 사안의 주체로 등장하면 통과
  if (BUSAN_ORG.test(ctx)) return true;
  // ④ 부산 지명이 2회 이상 반복되면 부산 사안으로 인정
  const hits = (ctx.match(new RegExp(BUSAN_PLACE.source, "g")) || []).length;
  return hits >= 2;
}

// ── 별도 관리 유형: 인터뷰(시장) / 르포 / 기고 ──
// 분야 방과 별개로 전용 방에도 보낸다. 물량이 적어(3주간 인터뷰5·르포32·기고16건)
// 매체 필터(메이저만 전송)를 우회한다 — 시장 인터뷰는 군소·전문지 비중이 오히려 높다(실측).
const RE_INTERVIEW = /인터뷰/;                              // 제목에 '인터뷰' + 시장 지칭이 함께 있어야 함
const RE_MAYOR     = /전재수|부산시장/;
// ⚠ 괄호 안 글자 수를 제한하면 연재물 제목을 놓친다(2026-08-12: "[2026 부산청소년극지체험탐험대 현장르포]"
//   가 12자 제한에 걸려 10회분 전량 누락). 괄호 안 어디든 있으면 잡는다.
const RE_REPORTAGE = /\[[^\]]*르포[^\]]*\]/;                // [르포] [현장르포] [○○○ 연재 현장르포]
// 기고·칼럼 전부: [기고] [특별기고] [○○칼럼] [데스크 칼럼] [시론] [기자수첩] [취재수첩] [기자의 눈] [세상읽기] [논단] [발언대] [시평] [오피니언]
// 괄호가 제목 뒤에 붙는 형식("…[김세동의 시론]")도 잡는다. [사설]은 사설 방이 따로 있어 제외.
// 2026-08-24: 기존엔 '기고'만 봐서 15일간 칼럼류 45건이 기고방에 0건(분야방에만) — 사용자 지적으로 확장.
const RE_CONTRIB   = /\[[^\]]*(기고|칼럼|시론|기자수첩|취재수첩|기자의 ?눈|데스크|세상읽기|논단|발언대|시평|오피니언)[^\]]*\]/;
const LOCAL_SRC    = /부산일보|국제신문|KNN|부산MBC/;        // 부산 지역지는 그 자체로 지역 사안

// 제목에 든 타 광역지명 — 제목이 곧 그 기사의 주인공이므로, 부산이 아닌 지역명이 제목에 있으면
// 부산은 스침(출신지·통계 나열·시설 나열)일 가능성이 높다(2026-08-12 실측 9건 중 5건이 이 패턴).
const OTHER_REGION = /서울|인천|대구|대전|광주|울산|세종|경기|수원|성남|용인|안양|부천|고양|충청|충북|충남|청주|천안|전북|전주|전남|여수|순천|목포|강원|춘천|원주|강릉|제주|경북|포항|구미|경주|안동|경남|창원|진주|김해|양산|거제|통영/;

/**
 * 별도 방으로 뺄 유형 판별. 해당 없으면 null.
 * 르포·기고 수집 원칙(2026-08-12 확정): "부산 언급 + 제목에 말머리" — 단 제목에 타 지역명이 있으면 제외.
 *   ⚠ 우리 파이프라인은 네이버 '부산' 검색 결과만 담으므로 '본문에 부산'은 사실상 항상 참이다.
 *     따라서 부산 관련성 판정(isBusanRelevant)을 통과하지 못해도, 제목이 타 지역 기사가 아니면 받는다.
 *     놓치는 손실(진짜 부산 르포)이 노이즈 손실보다 크다고 보고 느슨한 쪽을 택했다. 물량 영향 +0.2건/일.
 */
export function specialKind(item) {
  const t = String(item.t || item.title || "");
  if (RE_INTERVIEW.test(t) && RE_MAYOR.test(t)) return "인터뷰";
  const local = LOCAL_SRC.test(String(item.src || "")) || isBusanRelevant(item) || !OTHER_REGION.test(t);
  if (RE_REPORTAGE.test(t) && local) return "르포";
  if (RE_CONTRIB.test(t) && local) return "기고";
  return null;
}
export const SPECIAL_EMOJI = { "인터뷰": "🎤", "르포": "📷", "기고": "🖋" };

// ── 여야 부산시당위원장 전용 방 ──
// 인물명 + 시당 조직명을 함께 본다. 제목에 있을 때만 —
// 본문까지 보면 전당대회·타 인사 행사 기사가 통째로 딸려온다(실측: 이성권 본문전용 43건 중 대부분 무관).
// 2026-08-13: 인물명만 보던 규칙이 「국민의힘 부산시당, 공공기관 이전 토론회」류 시당 활동 기사를
//   26일간 37건(하루 1.4건) 놓쳐 조직명을 추가했다. 양당이 한 제목에 같이 나온 사례는 0건.
// 2026-08-13(2차): 위원장 이름은 본문(요약)까지 본다 — 사용자 요청. 다른 방이 '부산'을 본문까지
//   훑는 것과 같은 기준. 조직명은 제목만(본문 조직명은 단순 인용이 많다).
const PARTY_CHIEF = [
  { topic: "민주당시당",   name: /박홍배/, org: /(?:더불어)?민주당\s?부산\s?시당/, emoji: "🔵", label: "민주당 부산시당" },
  { topic: "국민의힘시당", name: /이성권/, org: /(?:국민의힘|국힘)\s?부산\s?시당/, emoji: "🔴", label: "국민의힘 부산시당" },
];
/** 여야 시당위원장 방 판별. 해당 없으면 null. → { topic, emoji, label } */
export function partyChief(item) {
  const t = String(item.t || item.title || "");
  const body = String(item.ctx || "");
  // 제목 매치가 본문 매치보다 우선 — 제목이 「국민의힘 부산시당…」인데 본문에 박홍배가 스쳐
  // 민주당 방으로 새는 것을 막는다(배열 순서만으로는 앞쪽 당이 이긴다).
  const q = re => String(re.source);   // 인물명 정규식 → 이름 문자열(동명이인 검사 키)
  for (const { topic, name, org, emoji, label } of PARTY_CHIEF)
    if ((name.test(t) && !chiefHomonym(q(name), t + " " + body)) || org.test(t)) return { topic, emoji, label };
  for (const { topic, name, emoji, label } of PARTY_CHIEF)
    if (name.test(body) && !chiefHomonym(q(name), t + " " + body)) return { topic, emoji, label };
  return null;
}

// ── 부산시의회 전용 방 ──
// 조직명 + 개별 의원 활동(제목에 '부산시의원')을 함께 담는다 — 의원 발언·간담회·연구단체도
// 시의회 동향의 일부(실측 25일: 조직명 148건 + 시의원 108건 ≈ 10건/일).
// 제목 매칭만 사용(본문 매칭은 시정 일반 기사가 통째로 딸려옴 — 본문전용 374건 대부분 무관).
const RE_COUNCIL = /부산시의회|부산광역시의회|부산광역시\s?시의회|부산\s시의회|부산시의원|부산\s시의원/;
/** 시의회 방 판별. 해당 없으면 null. → { topic, emoji, label } (partyChief와 동일 형태) */
// ── 시의회 방 의원 해시태그 (2026-11-29 사용자 요청) ──
// 10대 부산시의회 의원 명단: 의회 홈페이지 「의원소개 > 인명별」(https://council.busan.go.kr/council/past08, 2026-11-29 수집 48명 — 의원정수 47).
// 의안정보 카드와 같은 꼴(#○○○의원)이라 해시태그 하나로 그 의원의 기사·의안을 함께 모아 볼 수 있다. 보궐·사직이 생기면 이 목록만 고친다.
export const COUNCIL_MEMBERS = "강무길,강승주,강영두,강주택,견미령,김동하,김보언,김은명,김재운,김재헌,김정원,김태효,김태희,김효정,남명숙,라기오,류도희,박미순,박상현,박정순,박종철,박준영,박희용,배관구,배영숙,서경태,서국보,서성부,성현달,송상조,송우현,윤지영,윤태한,이상욱,이열,이용운,이종진,이준호,정영수,조병제,조상진,조용우,채창섭,최은영,최종원,최홍찬,하은미,한갑용".split(",");
const CM_ROLE = String.raw`(?:\s?부산)?(?:\s?시의회)?\s?(?:[가-힣]{2,8}위원회\s?)?(?:시의원|의원|부의장|의장|위원장|대표의원|원내대표)`;
const CM_NAME = COUNCIL_MEMBERS.map(x => [x, new RegExp(String.raw`(^|[^가-힣])${x}(?![가-힣])`), new RegExp(String.raw`(^|[^가-힣])${x}${CM_ROLE}|(?:시의원|의원|위원장|의장)\s?${x}(?![가-힣])`)]);
/** 시의회 방 기사의 핵심 의원 → ["조용우", …] (최대 3명).
 *  ① 제목에 이름이 있으면 그 의원(실측 10~11월 1,013건 중 394건, 동명이인 오탐 0) — 단 「조례 동향」(조례 키워드로 들어온 기사)은 직함이 붙은 것만
 *  ② 제목에 없으면 본문 요약에서 「이름+직함」으로 나온 첫 의원 1명(135건 — 대부분 의장의 기관 행사)
 *  제목에 4명 이상이면 공동 발의·명단 기사라 태그하지 않는다. */
export function councilMembers(item, label = "") {
  const t = String(item.t || item.title || ""), c = String(item.ctx || item.description || "").replace(/<[^>]+>/g, "");
  const strict = label === "조례 동향";
  const inTitle = CM_NAME.filter(([, n, r]) => strict ? r.test(t) : n.test(t)).map(([x]) => x);
  if (inTitle.length) return inTitle.length > 3 ? [] : inTitle;
  const inCtx = CM_NAME.filter(([, , r]) => r.test(c)).map(([x]) => x);
  return inCtx.slice(0, 1);
}

// ── 사회 분야 세분화: 사건·사고 / 날씨·재난 (2026-08-26) ──
// 사회방이 하루 285건(전체의 40%)으로 과밀 — 내부의 두 덩어리(사건사고·법원 24%, 날씨·재난 20%)를
// 전용 방으로 분리한다. 사회 분야로 분류된 기사에만 적용하고, 아카이브 cat은 '사회' 그대로(모집단 불변).
const RE_INCIDENT = /사고|화재|사망|숨져|숨진|부상|구조|추락|매몰|침수|익사|실종|충돌|전복|붕괴|범죄|사기|마약|음주운전|폭행|살해|살인|절도|성폭|스토킹|보이스피싱|검찰|경찰|법원|재판|구속|기소|송치|입건|영장|징역|선고|무혐의|수사|고발|고소|쓰러져|병원 이송|심정지/;
// 2026-08-26 정교화: 소나기·무더위·온열질환 계열이 사회방에 하루 11건 잔류(7일 실측 77건) → 어휘 확장
const RE_DISASTER = /날씨|기온|폭염|열대야|호우|태풍|장마|폭우|한파|지진|미세먼지|가뭄|특보|무더위|더위|찜통|소나기|돌풍|천둥|번개|온열|열사병|낙뢰|벼락|강풍|풍랑|해일|황사|오존|자외선|우박|폭설|대설|안개|처서|입추|장맛비|물폭탄|산사태/;
/** 사회성 기사 세부 방 판별. 해당 없으면 null. → "사건사고" | "날씨재난"
 *  2026-08-29 확장: 네이버가 날씨·사건 기사를 생활/문화(sid=103)나 기타로 송고하는 경우가 주 57건 —
 *  사회 외에 생활/문화·기타에도 적용한다. 정치·경제·IT는 제외(그 분야의 정상 기사가 수사·화재 단어를 품는 경우가 많음). */
export function socialSub(cat, item) {
  if (!["사회", "생활/문화", "기타"].includes(cat)) return null;
  const t = String(item.t || item.title || "");
  if (RE_INCIDENT.test(t)) return "사건사고";   // 사건이 우선 — "호우 속 추락 사고"는 사건사고로
  if (RE_DISASTER.test(t)) return "날씨재난";
  // '비'는 한 글자라 단독으로 잡으면 비상·비판·준비가 걸린다 → 앞뒤에 한글이 없는 홀로 쓰인 '비'
  // + 날씨 맥락어(전국·내일·㎜·예보 등)가 함께 있을 때만 (2026-08-30: "월요일까지 전국 강한 비" 누락 건)
  if (/(?<![가-힣])비(?![가-힣])/.test(t)
      && /(전국|곳곳|내일|모레|주말|휴일|아침|오전|오후|밤|새벽|낮|시간당|㎜|mm|예보|기상|우산|맑|흐리|구름|무더|더위|기온)/.test(t)) return "날씨재난";
  return null;
}

export function councilNews(item) {
  const t = String(item.t || item.title || "");
  if (RE_COUNCIL.test(t)) return { topic: "시의회", emoji: "🏛", label: "부산시의회" };
  // 조례 기사는 의정 사안 — 부산 관련이면 시의회방으로(2026-08-31, 전용 방 대신 흡수: 하루 0.5건이라 방 신설 실익 없음).
  // 타 지역 조례(제목에 타 광역지명, 부산 없음)는 제외. 라벨은 [조례 동향]으로 구분.
  if (/조례/.test(t) && !(OTHER_REGION.test(t) && !/부산/.test(t))
      && (BUSAN_PLACE.test(t) || BUSAN_ORG.test(t) || isBusanRelevant(item)))
    return { topic: "시의회", emoji: "🏛", label: "조례 동향" };
  return null;
}

// 분야별 이모지 (메시지 머리표)
export const CAT_EMOJI = {
  "정치": "🗳", "경제": "💼", "사회": "👮", "생활/문화": "🏡",
  "IT/과학": "🔬", "세계": "✈️", "스포츠": "⚾", "기타": "📰",
};

// ── 여론조사 전용 방 (2026-09-19) ──
// 중앙 여론조사: 갤럽·NBS·리얼미터 등 정례 국정·정당 조사. 부산 여론조사: 조사 대상·수치가 부산(시정 평가·시장 직무평가·부산 현안 찬반)인 것만.
// 판정은 '제목' 기준 — 본문에서 조사 수치를 인용만 한 해설·공방 기사는 제외(실측: 본문 기준이면 절반 이상이 인용 기사).
const POLL_AGENCY = [
  ["한국갤럽", /갤럽|\[한국갤/], ["리얼미터", /리얼미터|\[리얼/], ["NBS", /NBS|전국지표조사/], ["KSOI", /KSOI|한국사회여론연구소/],
  ["한길리서치", /한길리서치/], ["미디어토마토", /미디어토마토/], ["여론조사꽃", /여론조사\s?꽃/], ["여론조사공정", /여론조사\s?공정/],
  ["코리아정보리서치", /코리아정보리서치/], ["조원씨앤아이", /조원씨앤아이/], ["에이스리서치", /에이스리서치/],
  ["한국리서치", /한국리서치/], ["엠브레인", /엠브레인/], ["케이스탯", /케이스탯/], ["메타보이스", /메타보이스/], ["입소스", /입소스/],
];
const RE_POLL_T = /여론조사|지지율|지지도|국정\s?(수행|지지|운영)|직무\s?(수행|평가|만족도)|(긍정|부정)\s?평가|데드크로스|정당지표|잘한다|잘못한다|(찬성|반대)\s?(의견|여론|\d)|시정\s?(운영\s?)?평가/;
const RE_POLL_X = /선출|당선|득표|투표율|가결|부결|명태균|자작극|여론조사\s?(의뢰|조작|비용|대납|왜곡|업체|기관\s?대표)|공표\s?금지|경선|주요\s?일정|입주민|이용객|고객|관광객|만족도\s?조사|브랜드/;
const RE_PCT = /\d+(\.\d+)?\s?%(?!대)|\d+(\.\d+)?%p|\d위/;
// 지수·평판(여론조사는 아니지만 매달 나오는 정례 지표, 2026-09-19 사용자 결정으로 부산 여론조사 방에 포함):
//  ① K-브랜드지수(아시아브랜드연구소) 광역단체장 — 전재수 시장 순위 / 부산 구청장·군수 부문
//  ② 도시 브랜드평판(한국기업평판연구소) — 부산시 순위   ③ 국제 도시지수(GFCI 등) — 부산 순위
// 은행·공공기관·CEO 브랜드평판은 시정 지표가 아니라 제외.
function indexKind(t, ctx) {
  if (/은행|공공기관|공사|CEO|행장|병원|대학/.test(t)) return null;
  const busanT = /전재수|부산/.test(t), busanC = /전재수|부산시장|부산 전재수|부산시/.test(ctx);
  let agency = null;
  if (/K-?\s?브랜드\s?지수|브랜드\s?지수|(광역|자치)단체장.{0,10}(평판|빅데이터)/.test(t)) agency = "K-브랜드지수";
  else if (/도시.{0,8}브랜드\s?평판|브랜드\s?평판.{0,25}(도시|부산시)|(서울|부산)시.{0,20}브랜드\s?평판/.test(t)) agency = "도시 브랜드평판";
  else if (/GFCI|금융센터\s?지수|살기\s?좋은\s?도시|스마트\s?(시티|도시)\s?지수|글로벌\s?도시\s?지수|도시\s?경쟁력\s?(지수|순위)|부산.{0,20}(지수|경쟁력).{0,20}\d+위/.test(t)) agency = busanT ? "도시지수" : null;
  if (!agency || !(busanT || busanC)) return null;
  return { topic: "부산여론조사", emoji: "📍", label: "부산 지수·평판", agency, num: "", index: true, indirect: !busanT };
}
export function pollKind(item) {
  const t = String(item.t || item.title || ""), ctx = String(item.ctx || item.description || "");
  const idx = indexKind(t, ctx);
  if (idx) return idx;
  if (RE_POLL_X.test(t)) return null;
  const agT = POLL_AGENCY.find(([, re]) => re.test(t));
  const ag = agT || POLL_AGENCY.find(([, re]) => re.test(ctx));
  const sig = RE_POLL_T.test(t);
  if (!((sig && (ag || RE_PCT.test(t))) || (agT && RE_PCT.test(t)))) return null;
  const agency = ag ? ag[0] : "기타";
  const busanT = /전재수|부울경/.test(t) || BUSAN_PLACE.test(t) || BUSAN_ORG.test(t) || MAYOR_AGENDA.test(t);
  // 광역단체장 직무평가(리얼미터 월례)는 제목이 타 시도지사여도 본문에 전재수 시장 순위가 있으면 부산 여론조사
  const mayorEval = /직무\s?(수행|평가|만족도)|광역단체장|시도지사|시·도지사|정당지표/.test(t) && /전재수|부산시장|부산 전재수/.test(ctx);
  // 대표 수치(제목의 첫 %) — 같은 발표의 매체별 받아쓰기를 묶는 열쇠(예: 33.8)
  const num = (t.match(/\d+(?:\.\d+)?(?=\s?%)/) || [""])[0];
  if (busanT || mayorEval) return { topic: "부산여론조사", emoji: "📍", label: "부산 여론조사", agency, num, indirect: !busanT };
  // 타 시도지사·교육감 평가(부산 수치 없음)는 국정·정당 조사가 아니므로 여론조사 방 대상 아님 → 기존 분야방
  if (/시장|지사|교육감|단체장|군수|구청장|\d위/.test(t) && !/대통령|국정/.test(t)) return null;
  return { topic: "중앙여론조사", emoji: "📊", label: "중앙 여론조사", agency, num };
}

// ── 시당위원장 동명이인 제외 (2026-10-01) ──
// 실측(chief 아카이브 45일): '이성권' 603건 중 기공 강좌의 '이성권 원장'(ikunkang), 보안업체 엔키화이트햇 '이성권 대표'(주 10건대),
// 홍성군 인사 명단, 오름연구소 등 동명이인이 섞였다. 이름 바로 뒤에 정치와 무관한 직함이 붙거나 그 조직명이 있으면 제외하되,
// 같은 글에 정치 맥락(부산시당·위원장·전 의원·국민의힘 …)으로 이름이 다시 나오면 살린다.
const CHIEF_NEG = {
  "이성권": /이성권\s?(원장|대표|교수|박사|이사|사장|CEO|연구원|연구소장|주무관|팀장|과장|계장|기자|작가|감독|씨)|엔키화이트햇|기공\s?강좌|홍성군|오름연구소/,
  "박홍배": /박홍배\s?(원장|대표|교수|박사|이사|사장|CEO|연구원|연구소장|주무관|팀장|과장|계장|기자|작가|감독|씨)/,
};
const CHIEF_POS = {
  "이성권": /(국민의힘|국힘)\s?(부산시당\s?)?(위원장\s?)?이성권|이성권\s?(부산시당|시당|위원장|전\s?의원|前\s?의원|의원|국민의힘|국힘|국회의원)|이성권\s?\((국민의힘|국힘|부산|사하)/,
  "박홍배": /(더불어민주당|민주당)\s?(부산시당\s?)?(위원장\s?)?박홍배|박홍배\s?(부산시당|시당|위원장|의원|국회의원|민주당)|박홍배\s?\((더불어민주당|민주당|부산|비례)/,
};
/** 동명이인 기사인가 — 이름이 정치와 무관한 직함·조직으로만 등장하면 true */
export function chiefHomonym(name, text) {
  const s = String(text || "");
  const neg = CHIEF_NEG[name], pos = CHIEF_POS[name];
  return !!(neg && neg.test(s) && !(pos && pos.test(s)));
}

// ── 리스크 방 (2026-10-04, 같은 날 '시정 지적' 확장) ──
// 두 갈래를 한 방에 모으고 말머리로 구분한다. 판정은 모두 '제목' 기준.
//  [리스크 · 사법]      대상(전재수·부산시장·부산시 간부/공무원/산하·부산시청) + 사법·도덕성 단어(의혹·수사·기소·유죄·구속·증거인멸·특혜·비리…)
//                      + 진행 중인 보좌진 사건의 후속(보좌진/비서관 + 해명·침묵·공세).  실측 20일 77건, 표본 전수 정탐.
//  [리스크 · 시정 지적]  ① 비판 주체(야권 인사·정당, 시민단체·노조) + 공격 표현 + 시·시장·시 산하기관
//                      ② 야권 인사·정당 + 공격 표현 + 중요시책어(예: 김도읍 "생곡소각장 철회해야") — 단, 제목이 정부·대통령·중앙부처를 겨냥하면 제외
//                      ③ 시·산하기관 + 비판 프레임어(논란·도마·늑장·부실·난맥·파문·후폭풍…)
//                      ④ 누군가 시장을 호명해 공격(주진우 "전재수, …취소해야")
// 조인 이유(실측): '비판 주체+공격어+부산'만 보면 「시민단체, 호르무즈 파병 철회 촉구」「항만공사 통합 철회 촉구」처럼 정부를 향한 요구가 딸려온다.
//                 '대상+공격어'만 보면 「전재수 시장 "안전 책임질 것"」 같은 본인 발언이 걸린다(7건 중 5건 오탐).
const RISK_WHO = /전재수|부산시장|田\s?시장|부산시\s?(간부|공무원|고위|산하|출자|출연)|부산시청/;
const RISK_LEGAL = /의혹|수사|기소|유죄|무죄|재판|공판|구속|고발|고소|압수수색|증거인멸|특혜|비리|뇌물|금품|횡령|배임|선거법|통일교|징계|감사원|감사\s?착수|직권남용|송치|입건|벌금|실형|집행유예/;
const RISK_STAFF = /보좌진|보좌관|비서관/;
const RISK_ATTACK = /해명|사퇴|책임|규탄|직격|질타|공세|침묵|답하라|숨지\s?마/;
// 시정 지적
const CIVIC_TARGET = /전재수|부산시장|부산시정|부산시청|부산시(?!의회|의원|당|교육청|민|립|내)/;
// 영화제·시상식은 '행사'라 배우 개인 논란이 꼬리표([BIFF])만으로 딸려온다(10/6 실측: 황정민·김가현 '논란 딛고 참석') → 별도 묶음으로 두고 규칙 ③에서 기관 행위 단어를 요구
const FEST_ORG = /부산국제영화제|BIFF|부국제|영화의전당|부일영화상/;
const FEST_ACT = /취소|철회|파행|운영|예산|지원|일정|시사회|초청|상영|선정|심사|집행위|조직위|이사장|위원장/;
const ENT_MARK = /참석|공식석상|무대\s?올라|레드카펫|포토월|사생활|열애|결혼|이혼|화보|드레스|\[ST포토\]|\[포토\]/;
const CIVIC_ORG = /부산영상위|부산도시공사|부산교통공사|부산시설공단|부산관광공사|벡스코|부산의료원|부산문화재단|부산연구원|부산테크노파크|부산경제진흥원|부산신용보증재단|부산환경공단/;
const OPPOSITION = /국민의힘|국힘|野|야권|야당|개혁신당|주진우|박수영|김도읍|조경태|이헌승|김희정|정동만|백종헌|김미애|박성훈|곽규택|서지영|정성국|조승환|김대식|정연욱|한동훈/;
const CIVIC_CRITIC = /경실련|참여연대|시민단체|시민연대|시민사회|환경단체|노조|청년단체|학부모|주민들|상인들/;
const CRIT_ATTACK = /비판|직격|질타|규탄|공세|맹공|저격|성토|항의|반발|쓴소리|촉구|해명|사과하라|사과해야|철회|취소해야|책임져야|답하라|침묵|참회|제정신|망신|내로남불|직무유기|무능|불통|공부 좀/;
const CRIT_FRAME = /졸속|뒷북|늑장|난맥|혈세|탁상행정|전시행정|부실|엉터리|주먹구구|도마|빈축|책임론|밀실|일방\s?추진|논란|파문|후폭풍|낙하산|보은\s?인사/;
const CENTRAL_TARGET = /정부|대통령|이재명|李|해수부|해양수산부|국토부|기재부|교육부|국방부|민주당|與/;
// [리스크 · 시당·시의원] (2026-10-04 확대, 사용자 결정: 이름 명단이 필요한 '관련 정치인'은 제외하고 제목만으로 확실한 것만)
//   ① 민주당 부산시당(조직·관계자) + 사법·도덕성어   ② 제목에 '부산시의원/부산시의회 의원' + 사법·도덕성어
//   ③ 제목에 민주당 + (시의원·구의원·지역위원장) + 사법·도덕성어, 기사에 부산 맥락
//   제외: 민주당이 야권을 공격하는 기사(야권 표기 + 공격 표현) — 예: 「민주당 부산시당, 백종헌 전 보좌관 뇌물 구속기소에 직접 해명 촉구」
// 이 갈래는 시의회·시당 방보다 먼저 판정한다(그러지 않으면 조직명 때문에 시당·시의회 방으로 간다).
const RISK_ETHICS = /성비위|성추행|성희롱|성폭력|갑질|음주운전|막말|폭행|제명|탈당\s?권고|당원권\s?정지|윤리위|윤리특위|공천\s?개입|돈봉투|정치자금법/;
const DP_MARK = /더불어민주당|민주당/;
const DP_BUSAN_ORG = /(더불어민주당|민주당)\s?부산\s?시당/;
const DP_SPEAKS = /(더불어민주당|민주당)\s?(부산\s?)?시당(\s?(은|이|도|측))?[,\s]{0,2}(["“'‘]|논평|성명|규탄|비판|촉구|지적|요구|반박|공세|직격|질타|주장)/;
const BUSAN_COUNCILOR = /부산\s?시의원|부산시의회\s?[가-힣]{0,6}\s?의원/;
const LOCAL_ROLE = /(?<![가-힣])시의원|시·구의원|구의원|지역위원장/;
function politicsRisk(t, ctx) {
  if (!(RISK_LEGAL.test(t) || RISK_ETHICS.test(t))) return false;
  if (OPPOSITION.test(t) && CRIT_ATTACK.test(t) && DP_MARK.test(t)) return false;   // 민주당이 야권을 공격하는 구도
  // 민주당 시당이 화자(조직명 뒤 따옴표·논평·성명…)이고 제목에 야권이 있으면 시당의 공세 활동이지 우리 리스크가 아니다 — 시당 방으로(10/13 실측:
  // 「민주당 부산시당 "국힘 시당, 리베이트 의혹 홍보 책임자 재임명 부적절…"」이 '부적절·밝히라'가 공격어 목록에 없어 리스크로 감).
  if (DP_SPEAKS.test(t) && OPPOSITION.test(t)) return false;
  if (DP_BUSAN_ORG.test(t)) return true;
  if (BUSAN_COUNCILOR.test(t)) return true;
  if (DP_MARK.test(t) && LOCAL_ROLE.test(t) && /부산/.test(t + " " + ctx)) return true;
  return false;
}
// 시장이 화자인 제목(말머리 뒤 '전재수/부산시장 + 따옴표'로 시작)은 시정 지적이 아니다 — 10/8 실측: 「전재수 "돔 아레나 임기 내 착공"…"김도읍, 아주 나쁜 정치" 비판」이
// '김도읍(야권)+비판+전재수'로 걸렸는데 방향이 반대(시장이 김도읍을 비판). 단, 뒤에 야권 인사가 따옴표로 되받으면(「전재수 "…"→주진우 "웬 편지쇼?"」) 지적으로 둔다.
const stripHead = t => String(t).replace(/^\s*[\[\(【][^\]\)】]*[\]\)】]\s*/, "");
export function mayorSpeaks(t) {
  const s = stripHead(t);
  if (!/^(전재수|田|부산시장|전\s?시장)(\s?(부산)?시장)?[,\s]{0,2}["“'‘]/.test(s)) return false;
  const open = s.search(/["“'‘]/);                                      // 시장 인용부: 첫 여는 따옴표 ~ 그 다음 닫는 따옴표
  const closeRel = open >= 0 ? s.slice(open + 1).search(/["”'’]/) : -1;
  const tail = closeRel >= 0 ? s.slice(open + 1 + closeRel + 1) : "";     // 그 뒤 꼬리
  // 꼬리에서 따옴표 안쪽(누군가의 인용문 내용)은 지우고, 바깥에 야권 인사 이름이 남아야 '되받기'다.
  // 「…"김도읍, 아주 나쁜 정치" 비판」은 김도읍이 시장 인용문 안에 있으므로 되받기가 아니다(10/8 2차 수정).
  const outside = tail.replace(/["“'‘][^"”'’]*["”'’]/g, " ");
  return !OPPOSITION.test(outside);
}
/** 리스크 방 판별. 해당 없으면 null. → { topic, emoji, label, kind: "사법"|"지적" } */
export function riskNews(item) {
  const t = String(item.t || item.title || "");
  const out = kind => ({ topic: "리스크", emoji: "⚠️", label: kind === "사법" ? "리스크 · 사법" : kind === "정치권" ? "리스크 · 시당·시의원" : "리스크 · 시정 지적", kind });
  if (RISK_WHO.test(t) && (RISK_LEGAL.test(t) || (RISK_STAFF.test(t) && RISK_ATTACK.test(t)))) return out("사법");
  if (politicsRisk(t, String(item.ctx || item.description || ""))) return out("정치권");
  if (mayorSpeaks(t)) return null;                                                                                // 시장 본인 발언 기사(10/8)
  const cityTarget = CIVIC_TARGET.test(t) || CIVIC_ORG.test(t);
  const target = cityTarget || FEST_ORG.test(t);
  const attack = CRIT_ATTACK.test(t);
  if (target && attack && (OPPOSITION.test(t) || CIVIC_CRITIC.test(t))) return out("지적");                       // ①
  if (OPPOSITION.test(t) && attack && MAYOR_AGENDA.test(t) && !CENTRAL_TARGET.test(t)) return out("지적");          // ②
  if (cityTarget && CRIT_FRAME.test(t)) return out("지적");                                                        // ③
  if (!cityTarget && FEST_ORG.test(t) && CRIT_FRAME.test(t) && FEST_ACT.test(t) && !ENT_MARK.test(t)) return out("지적"); // ③-영화제: 기관 행위(취소·운영·예산…)가 있고 연예 표지가 없을 때만
  if (/["“'‘]\s?전재수[,\s]/.test(t) && attack) return out("지적");                                                // ④
  return null;
}
