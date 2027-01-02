// 부산 뉴스속보 알리미 — 네이버 뉴스 검색(제목에 '부산' 포함)을 폴링해 새 기사를 텔레그램으로 전송
// env: NAVER_ID, NAVER_SECRET (NAVER API HUB), TG_BOT_TOKEN, TG_CHAT_ID
// 상태: state.json (보낸 기사 키 목록) — 워크플로우가 커밋해 다음 실행에 이어짐
import { readFileSync, writeFileSync, existsSync, appendFileSync, mkdirSync } from "node:fs";
import { loadDays, topIssues, formatRanking, articlesForLabel, topStories, formatStories, kstDate, tokensOf } from "./insight.mjs";
import { loadLedger, saveLedger, updateLedger, composeContextBrief, issueArticles, sparkline } from "./issues.mjs";
import { checkOrdinances, checkCityLaw, sendCityLawLocal } from "./ordinance.mjs";
import { betterContext, collapseSameShots, blockedByRobots } from "./jeon-ctx.mjs";
import { fetchHtml, extract } from "./bodytext.mjs";
import { checkEditorials } from "./editorials.mjs";
import { buildFrontpage, buildEditionMessages, LOCAL_PAPERS, buildEvening, buildMentionDigest, NATIONAL_PAPERS, EVENING_NATIONAL, scanMentions } from "./frontpage.mjs";
import { isInterviewBody, interviewCheck, RE_MAYOR_QUOTE, RE_IV_TITLE } from "./interview.mjs";
import { runScoopPass, buildScoopDaily } from "./scoop.mjs";
import { naverNews, naverMode, naverStat, loadNaverStat, dumpNaverStat, NAVER_DAILY_WARN } from "./naver.mjs";
import { collectFeeds } from "./feeds.mjs";
import { categorize, CAT_EMOJI, isScoop, isExclusive, isBusanRelevant, specialKind, SPECIAL_EMOJI, partyChief, councilNews, councilMembers, socialSub, isAgenda, pollKind, chiefHomonym, riskNews, agendaTerms, agendaAdd, agendaRemove, agendaHit, BUSAN_PLACE, BUSAN_ORG } from "./category.mjs";

const KEYWORD = "부산";
// 1회 실행당 최대 전송 — 사실상 제한이 아니다(관측된 최대 폭주가 48건).
// 실제 처리량을 정하는 것은 텔레그램 그룹 한도(분당 20건)를 지키는 SEND_GAP_MS 페이싱이고,
// 이 값은 한 회차가 지나치게 길어져 명령 응답·밤10시 트리거가 밀리지 않게 막는 backstop이다.
const MAX_PER_RUN = Number(process.env.MAX_PER_RUN || 60);
const FIRST_RUN_SEND = 5;        // 최초 실행 시엔 최신 5건만
const STATE_FILE = "state.json";
const STATE_CAP = 3000;          // 보관하는 기존 키 수

const { NAVER_ID, NAVER_SECRET, TG_BOT_TOKEN, TG_CHAT_ID } = process.env;
if (!NAVER_ID || !NAVER_SECRET || !TG_BOT_TOKEN || !TG_CHAT_ID) {
  console.error("환경변수(NAVER_ID/NAVER_SECRET/TG_BOT_TOKEN/TG_CHAT_ID)가 필요합니다."); process.exit(1);
}

// ---- 매체명 (originallink 도메인 → 이름, 없으면 도메인 표기) ----
const PRESS = {
  "yna.co.kr":"연합뉴스","yonhapnewstv.co.kr":"연합뉴스TV","newsis.com":"뉴시스","news1.kr":"뉴스1",
  "news.kbs.co.kr":"KBS","imnews.imbc.com":"MBC","news.sbs.co.kr":"SBS","jtbc.co.kr":"JTBC",
  "tvchosun.com":"TV조선","mbn.co.kr":"MBN","ichannela.com":"채널A","ytn.co.kr":"YTN",
  "chosun.com":"조선일보","joongang.co.kr":"중앙일보","donga.com":"동아일보","hani.co.kr":"한겨레",
  "khan.co.kr":"경향신문","kmib.co.kr":"국민일보","munhwa.com":"문화일보","segye.com":"세계일보",
  "seoul.co.kr":"서울신문","hankookilbo.com":"한국일보","hankyung.com":"한국경제","mk.co.kr":"매일경제",
  "fnnews.com":"파이낸셜뉴스","edaily.co.kr":"이데일리","etoday.co.kr":"이투데이","mt.co.kr":"머니투데이",
  "heraldcorp.com":"헤럴드경제","asiae.co.kr":"아시아경제","ajunews.com":"아주경제","etnews.com":"전자신문",
  "busan.com":"부산일보","kookje.co.kr":"국제신문","knn.co.kr":"KNN","busanmbc.co.kr":"부산MBC",
  "nocutnews.co.kr":"노컷뉴스","ohmynews.com":"오마이뉴스","pressian.com":"프레시안","sisajournal.com":"시사저널",
  "newspim.com":"뉴스핌","viewsnnews.com":"뷰스앤뉴스","dongponews.net":"재외동포신문","joygm.com":"광명지역신문","dailian.co.kr":"데일리안","newdaily.co.kr":"뉴데일리","wowtv.co.kr":"한국경제TV",
  "biz.chosun.com":"조선비즈","gukjenews.com":"국제뉴스","newsworks.co.kr":"뉴스웍스","kado.net":"강원도민일보",
};
// (12/30) 이름만 붙이는 표 — 위 PRESS는 '주요 매체' 판정(mapped)에도 쓰이므로 건드리지 않는다. 여기 매체는 이름만 한글로 나오고 거름 규칙은 그대로다.
//   고른 기준: 12월 전재수 색인에서 주소로 표시되던 매체 상위 + 수도권 지역지.
const PRESS_NAMES = {
  "sedaily.com":"서울경제","enewstoday.co.kr":"이뉴스투데이","daily.hankooki.com":"데일리한국","mhns.co.kr":"더쎈뉴스","news.tf.co.kr":"더팩트","tf.co.kr":"더팩트",
  "megaeconomy.co.kr":"메가경제","industrynews.co.kr":"인더스트리뉴스","dnews.co.kr":"대한경제","breaknews.com":"브레이크뉴스","cnbnews.com":"CNB뉴스",
  "inews24.com":"아이뉴스24","thepowernews.co.kr":"더파워","safetimes.co.kr":"세이프타임즈","viva100.com":"브릿지경제","news.lghellovision.net":"LG헬로비전",
  "hansbiz.co.kr":"한스경제","pennmike.com":"펜앤마이크","news.skbroadband.com":"B tv news","getnews.co.kr":"글로벌경제신문","naeil.com":"내일신문",
  "metroseoul.co.kr":"메트로신문","joongdo.co.kr":"중도일보","businesskorea.co.kr":"비즈니스코리아","kukinews.com":"쿠키뉴스",
  "sentv.co.kr":"서울경제TV","news.bbsi.co.kr":"BBS","polinews.co.kr":"폴리뉴스","newstomato.com":"뉴스토마토","newstown.co.kr":"뉴스타운",
  "xportsnews.com":"엑스포츠뉴스","smartbizn.com":"스마트비즈","kpinews.kr":"KPI뉴스","incheonilbo.com":"인천일보","thepublic.kr":"더퍼블릭",
  "mediaus.co.kr":"미디어스","knnews.co.kr":"경남신문","asiatoday.co.kr":"아시아투데이","jeonmae.co.kr":"전국매일신문","newscj.com":"천지일보",
  "ekn.kr":"에너지경제","newsprime.co.kr":"프라임경제","news.mtn.co.kr":"MTN","gnnews.co.kr":"경남일보","gnmaeil.com":"경남매일","yeongnam.com":"영남일보",
  "seoulfn.com":"서울파이낸스","businesspost.co.kr":"비즈니스포스트","econovill.com":"이코노믹리뷰","sisaweek.com":"시사위크","ddaily.co.kr":"디지털데일리",
  "kyeongin.com":"경인일보","kgnews.co.kr":"경기신문","kihoilbo.co.kr":"기호일보","kyeonggi.com":"경기일보","ilyo.co.kr":"일요신문","idomin.com":"경남도민일보",
  // (12/30 매칭 1차) 각 매체 첫 화면에 적힌 이름 기준, 사용자 확인(1~30번)
  "pointe.co.kr":"포인트경제","ziksir.com":"직썰","sidae.com":"시대신문","paxetv.com":"팍스경제TV","bizwnews.com":"비즈월드","joongangenews.com":"중앙이코노미뉴스",
  "shinailbo.co.kr":"신아일보","wikitree.co.kr":"위키트리","newstnt.com":"뉴스티앤티","vop.co.kr":"민중의소리","tournews21.com":"투어코리아","asiatime.co.kr":"아시아타임즈",
  "sisafocus.co.kr":"시사포커스","kpenews.com":"한국정경신문","pinpointnews.co.kr":"핀포인트뉴스","g-enews.com":"글로벌이코노믹","straightnews.co.kr":"스트레이트뉴스",
  "insight.co.kr":"인사이트","starnewsk.com":"케이스타뉴스","greened.kr":"녹색경제신문","dt.co.kr":"디지털타임스","onews.tv":"열린뉴스통신","iminju.net":"민주신문",
  "iusm.co.kr":"울산매일","ikld.kr":"국토일보","geconomy.co.kr":"지이코노미","srtimes.kr":"SR타임스","dtnews24.com":"디트뉴스24","cbci.co.kr":"CBC뉴스","nbntv.co.kr":"내외경제TV",
  // (12/30 매칭 2차) 사용자 확인(31~60번)
  "betanews.net":"베타뉴스","lawissue.co.kr":"로이슈","bzeronews.com":"공뉴스","ksilbo.co.kr":"경상일보","newswhoplus.com":"뉴스후플러스","gokorea.kr":"공감신문",
  "fntoday.co.kr":"파이낸스투데이","newsgn.com":"뉴스경남","mtnews.net":"기계신문","gndomin.com":"경남도민신문","thefairnews.co.kr":"더페어","queen.co.kr":"이코노미퀸",
  "ppss.kr":"피플&이슈","digitalchosun.dizzo.com":"디지틀조선일보","4th.kr":"포쓰저널","weekly.hankooki.com":"주간한국","jnilbo.com":"전남일보","newscammp.co.kr":"뉴스캠프",
  "slist.kr":"싱글리스트","worktoday.co.kr":"워크투데이","m-i.kr":"매일일보","klnews.co.kr":"물류신문","mhj21.com":"문화저널21","game.dailyesports.com":"데일리게임",
  "thevaluenews.co.kr":"더밸류뉴스","ulsanpress.net":"울산신문","weeklytoday.com":"위클리오늘","biz.sbs.co.kr":"SBS Biz","ngetnews.com":"뉴스저널리즘","00news.co.kr":"공공뉴스",
  // (12/30 매칭 3차) 사용자 확인(61~90번).
  "biztribune.co.kr":"비즈트리뷴","wolyo.co.kr":"월요신문","news2day.co.kr":"뉴스투데이","gamevu.co.kr":"게임뷰","lecturernews.com":"한국강사신문","gamefocus.co.kr":"게임포커스",
  "newsfreezone.co.kr":"뉴스프리존","factin.co.kr":"여론과뉴스","financialpost.co.kr":"파이낸셜포스트","pointdaily.co.kr":"포인트데일리","whitepaper.co.kr":"화이트페이퍼",
  "efnews.co.kr":"파이낸셜신문","dailypop.kr":"데일리팝","socialvalue.kr":"소셜밸류","idsn.co.kr":"매일안전신문","ikbc.co.kr":"KBC광주방송","mediapen.com":"미디어펜",
  "inthenews.co.kr":"인더뉴스","newsclaim.co.kr":"뉴스클레임","news.unn.net":"한국대학신문","sisacast.kr":"시사캐스트","sctoday.co.kr":"서울문화투데이","nc.press":"뉴스컬처",
  "ngonews.kr":"한국NGO신문","kfenews.co.kr":"한국금융경제신문","osen.co.kr":"OSEN","mhnse.com":"MHN","cstimes.com":"컨슈머타임스","popcornnews.net":"팝콘뉴스","techm.kr":"테크M",
  // (12/30 매칭 4차) 사용자 확인(91~140번). 네이버 주소로만 잡히는 기사(m.sports.naver.com, n.news.naver.com)는 매체가 아니라 보류
  "m.skyedaily.com":"스카이데일리","skyedaily.com":"스카이데일리","hyunbulnews.com":"현대불교","starnewskorea.com":"스타뉴스","economist.co.kr":"이코노미스트","kbmaeil.com":"경북매일",
  "kormedi.com":"코메디닷컴","ftoday.co.kr":"파이낸셜투데이","mydaily.co.kr":"마이데일리","wikileaks-kr.org":"위키리크스한국","fieldnews.kr":"필드뉴스","newsian.co.kr":"뉴시안",
  "ujeil.com":"울산제일일보","inven.co.kr":"인벤","newsdream.kr":"뉴스드림","delighti.co.kr":"딜라이트닷넷","siminilbo.co.kr":"시민일보","knpnews.com":"한국원자력신문",
  "mediatoday.co.kr":"미디어오늘","tfmedia.co.kr":"조세금융신문","m-economynews.com":"M이코노미뉴스","newsroad.co.kr":"뉴스로드","segyebiz.com":"세계비즈","joseilbo.com":"조세일보",
  "businessplus.kr":"비즈니스플러스","maniareport.com":"마니아타임즈","consumernews.co.kr":"소비자가 만드는 신문","dealsite.co.kr":"딜사이트","mbcgn.kr":"MBC경남",
  "smedaily.co.kr":"중소기업신문","financialreview.co.kr":"파이낸셜리뷰","ddanzi.com":"딴지일보","ablenews.co.kr":"에이블뉴스","natv.go.kr":"국회방송","btnnews.tv":"BTN불교TV",
  "ilyoseoul.co.kr":"일요서울","laborplus.co.kr":"참여와혁신","hidomin.com":"경북도민일보","hbnpress.com":"HBN뉴스","swtvnews.com":"SWTV","ibabynews.com":"베이비뉴스",
  "hdhy.co.kr":"현대해양","facttv.kr":"팩트TV","kr.aving.net":"에이빙","stnsports.co.kr":"STN뉴스","100ssd.co.kr":"백세시대","areyou.co.kr":"AU경제","sportsworldi.com":"스포츠월드",
  "finomy.com":"현대경제신문",
  // (12/30 매칭 5차) 사용자 확인(141~200번)
  "sports.hankooki.com":"스포츠한국","fntimes.com":"한국금융신문","news.einfomax.co.kr":"연합인포맥스","sisunnews.co.kr":"시선뉴스","ebn.co.kr":"EBN산업경제","jasm.co.kr":"중앙신문",
  "bosa.co.kr":"의학신문","venturesquare.net":"벤처스퀘어","newsway.co.kr":"뉴스웨이","ksg.co.kr":"코리아쉬핑가제트","livebiz.today":"생생비즈플러스","incheontoday.com":"인천투데이",
  "rcast.co.kr":"리얼캐스트","kyosu.net":"교수신문","thefirstmedia.net":"더퍼스트미디어","wsobi.com":"여성소비자신문","sisain.co.kr":"시사IN","namdonews.com":"남도일보",
  "techholic.co.kr":"테크홀릭","zdnet.co.kr":"지디넷코리아","labortoday.co.kr":"매일노동뉴스","civicnews.com":"시빅뉴스","safetynews.co.kr":"안전신문","gimhaenews.co.kr":"김해뉴스",
  "koreareport.co.kr":"코리아리포트","smarttoday.co.kr":"스마트투데이","newsmap.co.kr":"뉴스맵","sportsseoul.com":"스포츠서울","economytalk.kr":"이코노미톡뉴스",
  "dailyesports.com":"데일리e스포츠","cnbizm.com":"문화경제CNB저널","thereport.co.kr":"더리포트","m-joongang.com":"월간중앙","ekoreanews.co.kr":"이코리아","bizhankook.com":"비즈한국",
  "bntnews.co.kr":"bnt뉴스","goodmorningcc.com":"굿모닝충청","cwn.kr":"CWN뉴스","thesportstimes.co.kr":"스포츠타임스","sateconomy.co.kr":"토요경제","news.dealsitetv.com":"딜사이트경제TV",
  "womentimes.co.kr":"우먼타임스","sisaon.co.kr":"시사오늘","thebigdata.co.kr":"빅데이터뉴스","apnews.kr":"AP신문","e-science.co.kr":"이코노미사이언스","discoverynews.kr":"디스커버리뉴스",
  "the-biz.co.kr":"더비즈","electimes.com":"전기신문","junggi.co.kr":"중기이코노미","lak.co.kr":"환경과조경","tokenpost.kr":"토큰포스트","catchnews.kr":"캐치뉴스","ezyeconomy.com":"이지경제",
  "todayeconomic.com":"투데이e코노믹","asiaa.co.kr":"아시아에이","fsnews.co.kr":"대한급식신문","ceoscoredaily.com":"CEO스코어데일리","dynews.co.kr":"동양일보","obsnews.co.kr":"OBS경인TV",
  // (12/30 매칭 6차) 사용자 확인(201~269번). kwangju.co.kr은 사이트 접속 불가로 보류(차후 확인)
  "dailysportshankook.co.kr":"데일리스포츠한국","newskr.kr":"센트럴경제","issuenbiz.com":"이슈앤비즈","bulkyo21.com":"불교닷컴","bokuennews.com":"보건신문","autotimes.co.kr":"오토타임즈",
  "nongmin.com":"농민신문","newsbrite.net":"뉴스브라이트","lawtalknews.co.kr":"로톡뉴스","slownews.kr":"슬로우뉴스","bizwork.co.kr":"비즈워크","usmbc.co.kr":"울산MBC",
  "fishingseasons.co.kr":"낚시춘추","ibulgyo.com":"불교신문","dailysmart.co.kr":"스마트경제","cctimes.kr":"충청타임즈","public25.com":"퍼블릭타임스","youthdaily.co.kr":"청년일보",
  "theviewers.co.kr":"뷰어스","todayenergy.kr":"투데이에너지","byline.network":"바이라인네트워크","newspost.kr":"뉴스포스트","econonews.co.kr":"이코노뉴스","fomos.kr":"포모스",
  "jibs.co.kr":"JIBS제주방송","isplus.com":"일간스포츠","energy-news.co.kr":"에너지신문","pressman.kr":"프레스맨","fetv.co.kr":"FETV","newslock.co.kr":"뉴스락",
  "worknworld.kctu.org":"노동과세계","tjb.co.kr":"TJB대전방송","snmnews.com":"철강금속신문","ccdailynews.com":"충청일보","doctorstimes.com":"의사신문","medicalworldnews.co.kr":"메디컬월드뉴스",
  "lcnews.co.kr":"라이센스뉴스","womennews.co.kr":"여성신문","spotvnews.co.kr":"스포티비뉴스","s-journal.co.kr":"S저널","seoultimes.news":"서울타임즈뉴스","thetracker.co.kr":"더트래커",
  "gocj.net":"대전시티저널","energydaily.co.kr":"에너지데일리","huffingtonpost.kr":"허프포스트코리아","fpn119.co.kr":"소방방재신문","redaily.co.kr":"철도경제신문","nspna.com":"NSP통신",
  "taxtimes.co.kr":"한국세정신문","intn.co.kr":"국세신문","newstree.kr":"뉴스트리","newsq.co.kr":"뉴스Q","journalist.or.kr":"한국기자협회","esgeconomy.com":"ESG경제","press9.kr":"프레스나인",
  "kookbang.dema.mil.kr":"국방일보","mdilbo.com":"무등일보","jjan.kr":"전북일보","digitaltoday.co.kr":"디지털투데이","worldkorean.net":"월드코리안뉴스","korea.kr":"대한민국 정책브리핑",
  "bloter.net":"블로터","mdtoday.co.kr":"메디컬투데이","platum.kr":"플래텀","news.ifm.kr":"경인방송","job-post.co.kr":"잡포스트","news-s.kr":"뉴스S","e2news.com":"이투뉴스",
  // (12/30 매칭 7차) 사용자 확인(270~379번, 140일에 1건씩 나온 매체)
  "gamemeca.com":"게임메카","idaegu.com":"대구일보","dandinews.com":"단디뉴스","tleaves.co.kr":"더리브스","ccreview.co.kr":"충청리뷰","irobotnews.com":"로봇신문",
  "idaegu.co.kr":"대구신문","news.bizwatch.co.kr":"비즈워치","sportschosun.com":"스포츠조선","ktnews.com":"한국섬유신문","fashionbiz.co.kr":"패션비즈","econotelling.com":"이코노텔링",
  "jbsori.com":"전북의소리","bulkwang.co.kr":"불광미디어","cooknchefnews.com":"쿡앤셰프","dizzotv.com":"디지틀조선TV","womaneconomy.co.kr":"여성경제신문","dailyvet.co.kr":"수의사신문 데일리벳",
  "newsverse.kr":"뉴스버스","investchosun.com":"인베스트조선","dentalnews.or.kr":"치과신문","cctoday.co.kr":"충청투데이","the-today.com":"더투데이","weeklytrade.co.kr":"한국무역신문",
  "kyongbuk.co.kr":"경북일보","welfarenews.net":"웰페어뉴스","nongaek.com":"논객닷컴","choicenews.co.kr":"초이스경제","it-b.co.kr":"아이티비즈","kdpress.co.kr":"데일리경제",
  "greenpostkorea.co.kr":"그린포스트코리아","abcn.kr":"ABC뉴스","celuvmedia.com":"셀럽미디어","kjmbc.co.kr":"광주MBC","aflnews.co.kr":"농수축산신문","jndn.com":"전남매일",
  "spochoo.com":"더게이트","news.cpbc.co.kr":"가톨릭평화방송","todaykorea.co.kr":"투데이코리아","mediawatch.kr":"인싸잇","newsen.com":"뉴스엔","upkoreanews.kr":"업코리아",
  "stoo.com":"스포츠투데이","kstar.kbs.co.kr":"KBS 스타연예","suwonilbo.kr":"뉴스S","catholictimes.org":"가톨릭신문","livesnews.com":"라이브뉴스","koit.co.kr":"정보통신신문",
  "e-platform.net":"에너지플랫폼뉴스","tongilnews.com":"통일뉴스","christiantoday.co.kr":"크리스천투데이","insnews.co.kr":"한국보험신문","ilyosisa.co.kr":"일요시사","jejunews.com":"제주일보",
  "peoplewatch.co.kr":"피플워치","cfnews.kr":"유교신문","koscaj.com":"대한전문건설신문","sejungilbo.com":"세정일보","newsquest.co.kr":"뉴스퀘스트","globalepic.co.kr":"글로벌에픽",
  "nextdaily.co.kr":"넥스트데일리","hellot.net":"헬로티","topdaily.kr":"톱데일리","smarttimes.co.kr":"스마트타임즈","epnc.co.kr":"테크월드","fashionn.com":"패션엔",
  "apparelnews.co.kr":"어패럴뉴스","veritas-a.com":"베리타스알파","agrinet.co.kr":"한국농어민신문","aitimes.kr":"인공지능신문","dailymedi.com":"데일리메디","dailyt.co.kr":"데일리환경",
  "docdocdoc.co.kr":"청년의사","dkilbo.com":"대경일보","jbnews.com":"중부매일","ccdn.co.kr":"충청매일","gosiweek.com":"피앤피뉴스","startuptoday.co.kr":"오늘경제",
  "ysmbc.co.kr":"여수MBC","ggilbo.com":"금강일보","gametoc.co.kr":"게임톡","gameshot.net":"게임샷","goodnews1.com":"데일리굿뉴스","gamechosun.co.kr":"게임조선",
  "gameple.co.kr":"게임플","thedailypost.kr":"데일리포스트","1conomynews.co.kr":"1코노미뉴스","tgdaily.co.kr":"더게임스데일리","jemin.com":"제민일보","thebell.co.kr":"더벨",
  "ilemonde.com":"르몽드디플로마티크","bigtanews.co.kr":"빅터뉴스","kmecnews.co.kr":"기계설비신문","jejumaeil.net":"제주매일","okfashion.co.kr":"패션저널","moneystorm.kr":"머니스톰",
  "insightkorea.co.kr":"인사이트코리아","topstarnews.net":"톱스타뉴스","ttlnews.com":"퍼블릭뉴스통신","beyondpost.co.kr":"비욘드포스트","theguru.co.kr":"더구루","niceeconomy.co.kr":"나이스경제",
  "radiokorea.com":"라디오코리아","gasnews.com":"가스신문","nbntv.kr":"NBN미디어","newswatch.kr":"뉴스워치","dailylog.co.kr":"데일리로그","kbsm.net":"경북신문",
  "woodkorea.co.kr":"한국목재신문","boannews.com":"보안뉴스",
  "imaeil.com":"매일신문","kwnews.co.kr":"강원일보","daejonilbo.com":"대전일보","beopbo.com":"법보신문",
};
// 통신사(중복 시 대표로 우선 선택)
const WIRES = ["yna.co.kr", "newsis.com", "news1.kr", "yonhapnewstv.co.kr"];
// ---- 전송 매체 필터 (2026-07-27 도입) ----
// 실시간 방에는 메이저 매체만 전송하고, 나머지는 아카이브에만 기록한다(인사이트·브리핑·이슈대장은 전량 사용).
// 실측: 전송량의 33%가 비메이저 — 필터로 하루 1,000건대 → 600~700건대.
// 예외: 부산 관련 [단독]/[속보]는 매체 불문 통과(군소·전문지 단독 유실 방지).
// 명단은 PRESS 맵의 한글 표기와 정확히 일치해야 한다.
const MAJOR = new Set([
  "연합뉴스", "뉴시스", "뉴스1", "연합뉴스TV",                                    // 통신
  "KBS", "MBC", "SBS", "JTBC", "TV조선", "채널A", "MBN", "YTN", "한국경제TV",      // 방송
  "조선일보", "중앙일보", "동아일보", "한겨레", "경향신문", "국민일보",             // 중앙지
  "문화일보", "세계일보", "서울신문", "한국일보",
  "매일경제", "한국경제", "머니투데이", "이데일리", "아시아경제",                   // 경제지
  "헤럴드경제", "파이낸셜뉴스", "전자신문", "조선비즈",
  "부산일보", "국제신문", "KNN", "부산MBC",                                        // 부산 지역
  "노컷뉴스", "오마이뉴스",                                                        // 기타 주요
]);
// 기계적 소음(날씨 묶음·운세·로또·부고·시황 등) — 본문매치 기사에만 적용
const NOISE = /오늘의 날씨|날씨예보|\[날씨|운세|로또|\[?부고\]?|\[인사\]|주요 ?일정|코스피|코스닥|환율 마감|부동산 시황/;
// 연예 카테고리 제외: 네이버 연예판 링크·연예 섹션코드(sid=106)·연예 전문매체
const ENT_LINK = /entertain\.naver\.com|[?&]sid=106\b/;
const ENT_DOMAINS = ["osen.co.kr","xportsnews.com","topstarnews.net","starnewskorea.com","mydaily.co.kr",
  "tenasia.co.kr","newsen.com","celuvmedia.com","bntnews.co.kr","tvreport.co.kr","spotvnews.co.kr",
  "joynews24.com","sportschosun.com","sportsseoul.com","sportsw.kr","stardailynews.co.kr","topdaily.co.kr"];
const isEnt = it => ENT_LINK.test(it.link || "") ||
  ENT_DOMAINS.some(d => { const h = String(it.originallink||"").replace(/^https?:\/\/(www\.)?/,"").split("/")[0]; return h === d || h.endsWith("." + d); });

function pressInfo(url) {
  const host = String(url).replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0];
  const dom = Object.keys(PRESS).find(d => host === d || host.endsWith("." + d) || d.endsWith(host));
  if (dom) return { name: PRESS[dom], mapped: true, wire: WIRES.some(w => host === w || host.endsWith("." + w)) };
  const ex = Object.keys(PRESS_NAMES).find(d => host === d || host.endsWith("." + d));
  if (ex) return { name: PRESS_NAMES[ex], mapped: false, wire: false };
  return { name: host || "언론", mapped: false, wire: false };
}

const strip = s => String(s).replace(/<[^>]+>/g, "").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&apos;|&#39;/g, "'");
const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
// 기사 키: 네이버 링크 ID 우선, 없으면 원문 URL 정규화
const keyOf = it => {
  const nv = (it.link || "").match(/article\/(?:mnews\/)?(\d+\/\d+)/);
  if (nv) return "nv:" + nv[1];
  // 쿼리스트링에 기사번호가 있는 CMS(articleView.html?idxno=)가 많으므로 쿼리는 보존, 프래그먼트만 제거
  return (it.originallink || it.link || "").replace(/^https?:\/\//, "").replace(/#.*$/, "").replace(/\/$/, "");
};
// 재전송(통신사 받아쓰기) 억제용 제목 정규화 — 매체별 말머리([단독]·[속보] 등)를 떼고 비교
const normTitle = t => strip(t)
  .replace(/\[(단독|속보|포토|영상|종합|1보|2보|3보|기자수첩|현장|르포)\]/gi, "")
  .replace(/[\[\](){}〈〉<>「」'"'"·…‥,.!?\s-]/g, "").slice(0, 30);

// ---- 상태 로드 ----
let state = { seen: [], titles: [] };
if (existsSync(STATE_FILE)) { try { state = JSON.parse(readFileSync(STATE_FILE, "utf8")); } catch {} }
// (12/31) 넘겨받은 장부가 언제 저장된 것인지 남긴다 — 낡은 장부로 시작하면 지난 발송분이 다시 나간다(12/30 사고). 실행 기록에서 바로 보이게.
if (state.savedAt) console.log(`장부 저장 시각: ${new Date(state.savedAt + 9 * 3600e3).toISOString().slice(5, 16).replace("T", " ")} KST (${Math.round((Date.now() - state.savedAt) / 60000)}분 전)`);
// 의정 기준점 하한(2026-09-19 클라우드 복귀 시점): 그동안 로컬 PC가 79604/16917까지 발송했으므로
// 클라우드의 옛 기준점(78748/16758)에서 다시 시작해 142건을 재발송하지 않게 한다.
state.ordSno = Math.max(state.ordSno || 0, 79604);
state.ordBill = Math.max(state.ordBill || 0, 16917);
state.ordBillSampled = true;
loadNaverStat(state.naverCalls);
const seen = new Set(state.seen || []);
const seenTitles = new Set(state.titles || []);
// 시당위원장 방 전용 중복 방지 — 인물 전용 검색(2차 패스)과 부산 검색(본 패스)이 같은 기사를 각각 집어올 수 있다
const chiefSeen = new Set(state.chiefSeen || []);
const chiefTitles = new Set(state.chiefTitles || []);   // 같은 사건의 타 매체 재전송 억제(제목 계열)
let firstRunChief = chiefSeen.size === 0;   // 최초 1회는 과거 백로그를 흘려보낸다

// ---- 사안 중복 억제 (전 방 공통) ----
// 제목 계열(normTitle) 비교는 헤드라인이 다르면 뚫린다. 최근 12시간 내 '실제 전송된' 기사와
// 토큰 겹침이 크면(기본 0.7) 같은 사안의 재탕으로 보고 기록만 한다 — 먼저 온 매체(대개 통신사) 우선.
// 단독·속보는 예외(새 사실 확률). 시당 방은 별도 24시간 창(chiefRecent)으로 추가 차단.
let sentStories = (state.sentStories || []).filter(e => Date.now() - e.ts < 12 * 3600e3);
let chiefRecent = (state.chiefRecent || []).filter(e => Date.now() - e.ts < 24 * 3600e3);
const DUP_OVERLAP = Number(process.env.DUP_OVERLAP || 0.7);
// 숫자 토큰 제외(여론조사류 수치 오탐 방지) + 중복 토큰 제거(같은 단어 2회 등장 시 이중 계산 방지)
const dupToks = toks => [...new Set(toks.filter(t => !/^\d+$/.test(t)))];
// 가중 판정(2026-09-18): 단순 개수 0.7은 같은 보도자료의 매체별 재탕("부산시, 소상공인 1%대 금리 1.2조"
// ×4, "해운대 방문객 1천만" ×3 등)을 못 잡았다. 이틀치 아카이브 제목의 문서빈도로 IDF를 매겨
// 흔한 말(민선·9기·추진…)은 가볍게, 고유어(소상공인·장인화·BGF…)는 무겁게 센다. 가중 겹침 0.5↑ + 공통 토큰 2개↑.
// 3일 실측(9/15~17, 전송 2,413건): 363건(15%) 추가 억제, 표본 검수 대부분 같은 사안.
const DUP_WEIGHTED = Number(process.env.DUP_WEIGHTED || 0.5);
const DF = new Map(); let DF_N = 0;
try {
  for (const it of loadDays([kstDate(0), kstDate(-1)])) { DF_N++; for (const t of new Set(tokensOf(it.t))) DF.set(t, (DF.get(t) || 0) + 1); }
} catch {}
const idf = t => DF_N ? Math.log((DF_N + 1) / ((DF.get(t) || 0) + 1)) : 1;
function storyDup(toks, list, thr = DUP_OVERLAP) {
  const set = new Set(dupToks(toks));
  const wA = [...set].reduce((s, x) => s + idf(x), 0);
  const weighted = DF_N >= 200 && thr < 0.8;   // 단독·속보(0.8)는 기존 단순 판정만
  for (const e of list) {
    const et = dupToks(e.toks || []);
    const m = Math.min(set.size, et.length);
    if (m < 3) continue;                       // 토큰이 너무 적으면 판단 보류(오탐 방지)
    let ov = 0, wC = 0, wB = 0;
    for (const x of et) { const w = idf(x); wB += w; if (set.has(x)) { ov++; wC += w; } }
    if (ov / m >= thr) return true;
    if (weighted && ov >= 2 && wC / Math.min(wA, wB) >= DUP_WEIGHTED) return true;
  }
  return false;
}
// 여론조사 방(중앙·부산) 전용 중복 방지 — 전용 검색 패스와 본 패스가 같은 기사를 각각 집을 수 있다
const pollSeen = new Set(state.pollSeen || []);
const pollTitles = new Set(state.pollTitles || []);
let pollRecent = (state.pollRecent || []).filter(e => Date.now() - e.ts < 24 * 3600e3);
let firstRunPoll = pollSeen.size === 0;
let pollLast = 0;
const LOCAL_PRESS = new Set(["부산일보", "국제신문", "KNN", "부산MBC"]);
// 같은 조사 발표를 매체마다 받아쓰므로 기관·일자별 상한: 중앙 3건(기관 미상 4건), 부산은 '타 시도지사 제목+본문에 전재수 순위'만 2건.
// 부산 지역지(PK 수치 해설)와 제목이 부산인 조사는 상한 없음.
function pollGate(poll, keys, nt, toks, name) {
  if (keys.some(k => pollSeen.has(k)) || pollTitles.has(nt)) return false;
  const room = pollRecent.filter(e => e.room === poll.topic);
  if (storyDup(toks, room)) return false;
  if (LOCAL_PRESS.has(name)) return true;
  const today = kstDate(0), same = room.filter(e => e.day === today && e.agency === poll.agency && !!e.indirect === !!poll.indirect).length;
  // 같은 대표 수치(예: 33.8%)는 같은 발표 — 중앙은 수치당 2건까지(제목이 잘려 기관명이 안 보이는 경우 대비)
  const sameNum = poll.num ? room.filter(e => e.day === today && e.num === poll.num).length : 0;
  if (poll.topic === "중앙여론조사") return sameNum < 2 && same < (poll.agency === "기타" ? 4 : 3);
  return poll.indirect ? same < 2 : (poll.index ? same < 3 : true);   // 지수·평판(K-브랜드지수·도시 브랜드평판·GFCI)은 발표당 3건
}
function pollMark(poll, keys, nt, toks) {
  for (const k of keys) pollSeen.add(k);
  pollTitles.add(nt);
  pollRecent.push({ ts: Date.now(), room: poll.topic, toks, agency: poll.agency, num: poll.num || "", indirect: !!poll.indirect, day: kstDate(0) });
}
const pollMsg = (poll, title, name, link, ctx) =>
  `${poll.emoji} <b>[${poll.label}${poll.agency !== "기타" ? " · " + poll.agency : ""}]</b> <b>${esc(title)}</b>\n<i>${esc(name)}</i>\n${link}\n\n…${esc(ctx)}…`;
const chiefDup = (room, toks) => storyDup(toks, chiefRecent.filter(e => e.room === room));
// 날씨 안내(온도·예보)는 하루 1건만 — 재해·사고성 제목은 제외
const isWeatherInfo = t => /날씨|(아침|낮|오늘|내일|주말)\s?(최저|최고)?\s?기온/.test(t)
  && !/태풍|경보|피해|침수|정전|사고|호우/.test(t);
// 의례성 기사(전송 생략, 아카이브만): 포토 캡션·운세·오늘의 일정·부고/인사/동정.
// 캡션체는 "짧은 수식구 + ~하는 + 인명 + 직함"으로 끝나는 제목만(실기사 오탐 방지, 7일 전수검수 37/37 적중).
const RE_PHOTO = /^\[?(포토|사진|화보|카드뉴스|포토뉴스)\]/;
const RE_CAPTION = /^[^"'…,·]{0,16}(하는|나눈|나선|만난|둘러보는|참석한)\s?[가-힣]{2,5}\s?(의원|위원장|시장|장관|대표|총리|후보|사장|청장|지사|의장|목사)$/;
const RE_ROUTINE = /오늘의\s?운세|띠별\s?운세|^\[?오늘의\s?주요\s?일정|^\[?(부고|인사|동정)\]/;
const isCeremonial = t => RE_PHOTO.test(t) || RE_CAPTION.test(t) || RE_ROUTINE.test(t);
let firstRun = seen.size === 0;

const naverH = { "X-NCP-APIGW-API-KEY-ID": NAVER_ID, "X-NCP-APIGW-API-KEY": NAVER_SECRET };

// 쉼표로 여러 방 지정 가능: "8268488349,-5514645704" (개인+그룹)
const CHAT_IDS = String(TG_CHAT_ID).split(",").map(s => s.trim()).filter(Boolean);
// ---- 분야별 토픽 발송 ----
// 포럼(토픽) 그룹 하나에서 분야별 토픽으로 나눠 보낸다. TG_TOPIC_GROUP=그룹ID,
// TG_TOPICS='{"정치":2,"경제":3,...}' (분야→message_thread_id). 미설정이면 기존 단일 방으로.
const TOPIC_GROUP = process.env.TG_TOPIC_GROUP || "";
let TOPICS = {};
try { TOPICS = JSON.parse(process.env.TG_TOPICS || "{}"); } catch { TOPICS = {}; }
// (11/26) 주제 번호 덮어쓰기 — 저장소 변수(vars.TG_TOPICS_OVERRIDE). 주제 번호는 비밀이 아니고, 비밀값 전체를 다시 쓰다 다른 방 번호를 잃을 위험을 피한다.
//   첫 사용: 시의회 입법예고·의안정보 방을 새로 만들어 10대 의회분을 새 카드로 다시 올리면서 새 방 번호를 여기에 둔다.
try { Object.assign(TOPICS, JSON.parse(process.env.TG_TOPICS_OVERRIDE || "{}")); } catch {}

// 기능별 목적지 — 통합 그룹의 주제가 설정돼 있으면 그 주제로, 없으면 기존 방으로.
// 반환값은 sendMessage 본문에 그대로 펼쳐 쓴다: { chat_id, message_thread_id? }
function destFor(key, fallbackChat) {
  if (TOPIC_GROUP && TOPICS[key]) return { chat_id: TOPIC_GROUP, message_thread_id: TOPICS[key] };
  return { chat_id: fallbackChat };
}
// 기능별 목적지 목록(주제가 있으면 그 한 곳, 없으면 기존 방 전체)
const destsFor = key => (TOPIC_GROUP && TOPICS[key]) ? [destFor(key)] : CHAT_IDS.map(c => ({ chat_id: c }));

// ---- 텔레그램 속도 제한 대응 ----
// 텔레그램은 같은 그룹에 분당 약 20건까지만 허용한다. 토픽을 여러 개로 나눠도
// 결국 같은 그룹(chat) 하나이므로 한도는 그대로 공유된다.
// 그래서 ①최소 간격을 지켜 보내고 ②429가 오면 retry_after만큼 기다렸다 재시도한다.
// (2026-07-25 실측: 400ms 간격으로 30건 연속 발송 → 10건이 429로 유실됨)
const SEND_GAP_MS = Number(process.env.SEND_GAP_MS || 3500);   // ≈17건/분 (한도 20건/분 대비 여유)
let lastSentAt = 0;
async function pace() {
  const wait = SEND_GAP_MS - (Date.now() - lastSentAt);
  if (wait > 0) await new Promise(r => setTimeout(r, wait));
  lastSentAt = Date.now();
}
// 성공하면 true. 429는 기다렸다 재시도하고, 그 외 오류는 재시도해도 같으므로 바로 false.
async function tgSend(body, label) {
  for (let attempt = 1; attempt <= 4; attempt++) {
    await pace();
    const res = await fetch(`https://api.telegram.org/bot${TG_BOT_TOKEN}/sendMessage`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const j = await res.json();
    if (j.ok) return true;
    const ra = j.parameters?.retry_after;
    if (ra) {
      console.error(`속도제한(${label}) — ${ra}초 대기 후 재시도 ${attempt}/4`);
      await new Promise(r => setTimeout(r, (ra + 1) * 1000));
      lastSentAt = Date.now();
      continue;
    }
    console.error(`전송 실패(${label}):`, JSON.stringify(j).slice(0, 200));
    return false;
  }
  console.error(`전송 포기(${label}) — 4회 재시도 실패, 다음 회차에 다시 시도`);
  return false;
}

// 분야를 지정해 발송 (토픽 설정이 있으면 그 토픽으로, 없으면 기본 방으로)
// (12/30) 닫은 방 — 사용자 결정: 경제·사회·세계(국제)·스포츠·IT/과학·기타·생활/문화·단독·속보 방은 보내지 않는다.
//   줄이는 것은 전송뿐이다. 수집·분류·아카이브·급증 감지·이슈 대장은 그대로 돈다.
//   다시 열려면 저장소 변수 CLOSED_TOPICS에 쉼표로 닫을 방만 적는다("none"이면 전부 연다).
const CLOSED_TOPICS = new Set((process.env.CLOSED_TOPICS || "경제,사회,세계,스포츠,IT/과학,기타,생활/문화,단독·속보").split(",").map(s => s.trim()).filter(s => s && s !== "none"));
let closedSkipped = 0;
async function sendCat(cat, text) {
  if (CLOSED_TOPICS.has(cat)) { closedSkipped++; return true; }
  // (11/2) 인터뷰 방에 보낸 링크를 남긴다 — 밤 TV 보고(nightly/run.mjs)의 교차 확인이 같은 기사를 두 번 보내지 않게
  if (cat === "인터뷰") state.ivSent = [...(state.ivSent || []), ...(text.match(/https?:\/\/[^\s<"]+/g) || [])].slice(-300);
  if (TOPIC_GROUP && TOPICS[cat])
    return tgSend({ chat_id: TOPIC_GROUP, message_thread_id: TOPICS[cat], text, parse_mode: "HTML" }, cat);
  return send(text);
}
async function send(text) {
  let ok = true;
  for (const chat of CHAT_IDS)                                  // 미리보기 카드 유지
    if (!await tgSend({ chat_id: chat, text, parse_mode: "HTML" }, String(chat))) ok = false;
  return ok;
}

// ---- 보도 급증 감지 (사안 단위, 2026-08-21 재설계) ----
// 이전 방식(단어·2어절 키마다 알림)은 같은 사안에서 단어 조각마다 문턱을 따로 넘겨 한 사안에 11건이 나갔다.
// 지금은 ① 최근 1시간 기사를 토큰 겹침으로 '사안' 묶음 → ② 묶음이 SURGE_MIN건↑ && 평소 하루치 절반↑이면 알림
//        ③ 같은 사안은 하루 1회, 건수가 2배로 불어날 때만 "확산 갱신" → ④ 주기당 최대 1건
// 메시지에는 해석 블록(평소 대비 배수·매체군·부산 관련성·이슈 대장 연결·기준)을 붙인다.
const SURGE_MIN = Number(process.env.SURGE_MIN || 8);
const SURGE_WINDOW = 3600e3;
let recentSent = (state.recentSent || []).filter(r => Date.now() - r.ts < SURGE_WINDOW);   // {ts,title,name,link,toks,sent}
let surgeBase = null;     // 키 → 최근 7일 하루 평균 보도량
function initSurgeBase() {
  surgeBase = new Map();
  try {
    const its = loadDays([...Array(7)].map((_, i) => kstDate(-1 - i)));
    for (const it of its) {
      const toks = tokensOf(it.t), seenK = new Set();
      const add = k => { if (seenK.has(k)) return; seenK.add(k); surgeBase.set(k, (surgeBase.get(k) || 0) + 1); };
      toks.forEach(add);
      for (let i = 0; i < toks.length - 1; i++) add(toks[i] + " " + toks[i + 1]);
    }
    for (const [k, v] of surgeBase) surgeBase.set(k, v / 7);
  } catch (e) { console.error("급증 기준선 계산 실패:", e.message); }
}
const TIER = [
  ["통신", new Set(["연합뉴스", "뉴시스", "뉴스1", "연합뉴스TV"])],
  ["방송", new Set(["KBS", "MBC", "SBS", "JTBC", "TV조선", "채널A", "MBN", "YTN", "한국경제TV"])],
  ["부산지역", new Set(["부산일보", "국제신문", "KNN", "부산MBC"])],
];
function tierLine(rs) {
  const names = new Set(rs.map(r => r.name));
  const c = { 통신: 0, 방송: 0, 부산지역: 0, "중앙·경제지": 0, 기타: 0 };
  const locals = [];
  for (const n of names) {
    const t = TIER.find(([, s]) => s.has(n));
    if (t) { c[t[0]]++; if (t[0] === "부산지역") locals.push(n); }
    else if (MAJOR.has(n)) c["중앙·경제지"]++;
    else c.기타++;
  }
  const parts = Object.entries(c).filter(([, v]) => v).map(([k, v]) => `${k} ${v}`);
  // 해석: 주요 매체(통신·방송·중앙·부산지역)가 절반 이상이면 의제화된 사안, 아니면 보도자료 일괄 배포 양상
  const majorN = names.size - c.기타;
  const read = names.size >= 4
    ? (majorN / names.size >= 0.5 ? " → 주요 매체가 주도하는 의제" : " → 군소·전문지 위주, 보도자료 일괄 배포 양상")
    : "";
  return `🗞 매체 ${names.size}곳 — ${parts.join(" · ")}${locals.length ? ` (${locals.join("·")})` : ""}${read}`;
}
const hm = ts => { const d = new Date(ts + 9 * 3600e3); return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`; };
const ovl = (a, b) => { const s = new Set(a); let n = 0; for (const x of b) if (s.has(x)) n++; return n / Math.max(1, Math.min(s.size, new Set(b).size)); };
// 최근 기사들을 사안으로 묶는다 — 첫 기사(씨앗)의 토큰과 0.5 이상 겹치면 같은 사안 (눈덩이 병합 방지)
function clusterRecent(rs) {
  const cl = [];
  for (const r of rs) {
    const t = dupToks(r.toks || []);
    if (t.length < 2) continue;
    const home = cl.find(c => ovl(c.seed, t) >= 0.5);
    if (home) home.items.push(r); else cl.push({ seed: t, items: [r] });
  }
  return cl;
}
// 사안 서명(상위 빈도 토큰 12개)·대표 제목·기준 키
function describeCluster(c) {
  const freq = new Map();
  for (const r of c.items) for (const w of new Set(dupToks(r.toks || []))) freq.set(w, (freq.get(w) || 0) + 1);
  const sig = [...freq.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([w]) => w);
  // 대표 = 다른 기사와 토큰을 가장 많이 공유하는 기사(동률이면 통신사·먼저 온 것)
  let rep = c.items[0], best = -1;
  for (const r of c.items) {
    // 공유 토큰 수 + 주요 매체 가산(+1) + 통신사 가산(+0.5) + 속보 말머리 감점(-0.5: 대표 제목은 정제된 본기사가 낫다)
    const score = dupToks(r.toks || []).filter(w => (freq.get(w) || 0) >= 2).length
      + (MAJOR.has(r.name) ? 1 : 0) + (TIER[0][1].has(r.name) ? 0.5 : 0) - (isScoop(r.title) ? 0.5 : 0);
    if (score > best) { best = score; rep = r; }
  }
  // 기준선 키: 가장 많이 공유된 2어절, 없으면 1어절
  const bi = new Map();
  for (const r of c.items) { const t = r.toks || []; const seenB = new Set(); for (let i = 0; i < t.length - 1; i++) { const k = t[i] + " " + t[i + 1]; if (seenB.has(k)) continue; seenB.add(k); bi.set(k, (bi.get(k) || 0) + 1); } }
  const topBi = [...bi.entries()].sort((a, b) => b[1] - a[1])[0];
  const key = topBi && topBi[1] >= 3 ? topBi[0] : sig[0];
  return { sig, rep, key, first: c.items.reduce((a, b) => a.ts < b.ts ? a : b) };
}
// 부산 관련성 한 줄 해석
function busanNote(items) {
  const titled = items.filter(r => BUSAN_PLACE.test(r.title) || BUSAN_ORG.test(r.title));
  if (titled.length) {
    const m = titled[0].title.match(BUSAN_ORG) || titled[0].title.match(BUSAN_PLACE);
    return `📍 부산 사안 — ${items.length}건 중 ${titled.length}건이 제목에 부산 언급${m ? ` ('${m[0]}')` : ""}`;
  }
  return `📍 제목엔 부산 없음 — 전국 사안에 부산이 본문으로 걸린 묶음(지역 영향은 본문 확인 필요)`;
}
// 이슈 대장 연결 — 30분 캐시
let ledgerCache = { ts: 0, l: null };
function ledgerNote(sig) {
  if (Date.now() - ledgerCache.ts > 1800e3) { try { ledgerCache = { ts: Date.now(), l: loadLedger() }; } catch { ledgerCache.ts = Date.now(); } }
  const l = ledgerCache.l; if (!l) return "";
  let best = null, bs = 0;
  for (const iss of l.issues) {
    if (iss.status === "종결" || !(iss.tokens || []).length) continue;
    let shared = 0; for (const w of sig) if (iss.tokens.includes(w)) shared++;
    const ratio = shared / Math.max(1, Math.min(sig.length, iss.tokens.length));
    if (((ratio >= 0.45 && shared >= 2) || shared >= 4) && shared > bs) { best = iss; bs = shared; }
  }
  if (!best) return "🆕 이슈 대장에 없던 새 사안 — 오늘 물량이면 내일 아침 브리핑에 신규 이슈로 올라올 가능성이 큽니다";
  const total = Object.values(best.daily || {}).reduce((a, b) => a + b, 0);
  const days = Math.round((Date.parse(kstDate(0)) - Date.parse(best.firstSeen)) / 864e5) + 1;
  const md = s => `${Number(s.slice(5, 7))}/${Number(s.slice(8, 10))}`;
  return `🗂 이슈 대장: 「${esc(String(best.label).slice(0, 34).trim())}」 ${md(best.firstSeen)}부터 추적 · 오늘 ${days}일째 · 어제까지 누적 ${total}건 (${best.status})`;
}
function surgeMessage(c, d, avg, prev) {
  const n = c.items.length;
  const ratio = avg >= 0.5 ? (n / avg) : 0;
  const scale = avg >= 1 ? `📊 평소 이 주제는 하루 ${Math.round(avg)}건 → 지금은 1시간에 ${n}건 (하루치의 ${ratio.toFixed(1)}배)`
                         : `📊 평소 거의 보도되지 않던 주제가 1시간에 ${n}건 — 새로 떠오른 사안`;
  const head = prev ? `📈 <b>확산 갱신</b> — ${prev.count}건 → ${n}건` : `📈 <b>보도 급증</b> — 1시간 ${n}건`;
  const firstTag = isExclusive(d.first.title) ? "(단독으로 시작) " : isScoop(d.first.title) ? "(속보로 시작) " : "";
  const picks = [];
  // 대표 기사 3건 — 매체가 겹치지 않게(같은 매체의 속보 재탕이 목록을 채우는 것 방지)
  const pushPick = r => { if (picks.length < 3 && !picks.some(p => p === r || p.name === r.name)) picks.push(r); };
  pushPick(d.rep);
  c.items.filter(r => TIER[2][1].has(r.name)).forEach(pushPick);     // 부산지역지 우선
  c.items.filter(r => TIER[0][1].has(r.name)).forEach(pushPick);     // 통신사
  c.items.forEach(pushPick);
  const list = picks.map((r, i) => `${i + 1}. <b>[${esc(r.name)}]</b> ${esc(String(r.title).slice(0, 60))}\n${r.link}`).join("\n");
  return [
    head,
    `<b>${esc(String(d.rep.title).slice(0, 80))}</b>`,
    "",
    `⏱ 첫 보도 ${hm(d.first.ts)} ${esc(d.first.name)} ${firstTag}→ 1시간 ${n}건`,
    scale,
    tierLine(c.items),
    busanNote(c.items),
    ledgerNote(d.sig),
    "",
    list,
    "",
    `<i>ℹ️ 기준: 1시간 안에 같은 사안 ${SURGE_MIN}건↑이면서 평소 하루치의 절반을 넘을 때. 같은 사안은 건수가 2배로 불어날 때만 다시 알립니다.</i>`,
  ].filter(s => s !== null && s !== undefined).join("\n");
}
async function checkSurge() {
  if (!surgeBase) initSurgeBase();
  const now = Date.now();
  recentSent = recentSent.filter(r => now - r.ts < SURGE_WINDOW);
  const today = kstDate(0);
  if (state.surgedDate !== today) { state.surgedDate = today; state.surged = []; }
  state.surged = state.surged || [];
  const clusters = clusterRecent(recentSent).filter(c => c.items.length >= SURGE_MIN).sort((a, b) => b.items.length - a.items.length);
  let fired = false;
  for (const c of clusters) {
    const d = describeCluster(c);
    const avg = surgeBase.get(d.key) || 0;
    if (c.items.length < Math.max(SURGE_MIN, avg * 0.5)) continue;
    const prev = state.surged.find(s => ovl(s.sig, d.sig) >= 0.5);
    if (prev && c.items.length < prev.count * 2) continue;     // 이미 알린 사안 — 2배 전엔 침묵
    if (fired) continue;                                        // 주기당 1건
    await sendCat("리스크", surgeMessage(c, d, avg, prev));   // (12/30) 단독·속보 방을 닫아 리스크 방으로
    if (prev) { prev.count = c.items.length; prev.ts = now; }
    else state.surged.push({ sig: d.sig, label: String(d.rep.title).slice(0, 60), count: c.items.length, ts: now });
    fired = true;
    console.log(`📈 급증 감지(${prev ? "갱신" : "신규"}): ${d.rep.title.slice(0, 40)} — ${c.items.length}건/시간`);
  }
  await trackScoopSpread();
  if (fired) saveState();
}

// ---- 단독 확산 추적 ----
// [단독]이 방에 올라간 뒤 6시간 안에 타 매체(주요 매체 전송분 기준) 3곳 이상이 같은 사안을 받아쓰면 알린다.
// "단독이 먹혔는가"는 그 자체로 신호 — 받아쓴 매체 수·첫 후속까지 걸린 시간을 함께 적는다.
async function trackScoopSpread() {
  const now = Date.now();
  state.scoopTrack = (state.scoopTrack || []).filter(s => now - s.ts < 6 * 3600e3);
  for (const s of state.scoopTrack) {
    if (s.reported || now - s.ts < 15 * 60e3) continue;
    const fol = sentStories.filter(e => e.ts > s.ts && e.name && e.name !== s.name && ovl(s.toks, e.toks || []) >= 0.5);
    const names = [...new Set(fol.map(e => e.name))];
    if (names.length < 3) continue;
    const firstFol = fol.reduce((a, b) => a.ts < b.ts ? a : b);
    const mins = Math.round((firstFol.ts - s.ts) / 60e3);
    await sendCat("리스크",
      `🔁 <b>단독 확산</b> — ${esc(s.name)} 단독을 ${names.length}개 매체가 받아썼습니다\n` +
      `<b>${esc(s.title)}</b>\n${s.link}\n\n` +
      `⏱ 단독 ${hm(s.ts)} → 첫 후속 ${hm(firstFol.ts)} (${mins}분 뒤, ${esc(firstFol.name)}) → 지금까지 ${fol.length}건\n` +
      `🗞 받아쓴 매체: ${esc(names.slice(0, 8).join("·"))}${names.length > 8 ? " 외" : ""}\n\n` +
      `<i>ℹ️ 단독 보도 뒤 6시간 안에 주요 매체 3곳 이상이 같은 사안을 다루면 알립니다. 확산 속도가 빠를수록 의제화 가능성이 큽니다.</i>`);
    s.reported = true;
    console.log(`🔁 단독 확산: ${s.title.slice(0, 40)} — ${names.length}개 매체`);
  }
}

// ---- 아카이브 (인사이트 분석용 축적 — archive/YYYY-MM-DD.jsonl, KST 날짜 기준) ----
// 보조 아카이브(2026-09-28): 전용 검색 패스(여론조사·시당위원장)로 들어온 기사는 '부산' 검색 모집단이 아니라
// archive/*.jsonl 에 넣지 않는다 — 대신 archive/poll/, archive/chief/ 에 따로 쌓는다(전재수 색인과 같은 방식).
// 발송 여부와 무관하게 전량 기록(sent 플래그). 모집단 통계(브리핑·주간 리포트·이슈 대장)는 이 폴더를 읽지 않는다.
function archiveSide(dir, it, pressName, extra) {
  try {
    const d = new Date(it.pubDate);
    const day = new Date((isNaN(d) ? Date.now() : d.getTime()) + 9 * 3600e3).toISOString().slice(0, 10);
    mkdirSync(`archive/${dir}`, { recursive: true });
    appendFileSync(`archive/${dir}/${day}.jsonl`, JSON.stringify({
      t: strip(it.title), src: pressName, pub: it.pubDate, url: it.originallink || it.link, link: it.link,
      ctx: strip(it.description).slice(0, 300), ...extra,
    }) + "\n");
  } catch (e) { console.error("보조 아카이브 실패:", e.message); }
}
function archive(it, pressName, cat) {
  try {
    const kst = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
    mkdirSync("archive", { recursive: true });
    const strip2 = s => String(s).replace(/<[^>]+>/g, "").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
    appendFileSync(`archive/${kst}.jsonl`, JSON.stringify({
      t: strip2(it.title),                       // 제목
      src: pressName,                            // 매체
      cat: cat || "",                            // 분야
      pub: it.pubDate,                           // 발행 시각
      url: it.originallink || it.link,           // 원문
      ctx: strip2(it.description).slice(0, 200), // 키워드 맥락
    }) + "\n");
  } catch (e) { console.error("아카이브 실패:", e.message); }
}

function saveState() {
  writeFileSync(STATE_FILE, JSON.stringify({
    seen: [...seen].slice(-STATE_CAP),
    titles: [...seenTitles].slice(-STATE_CAP),
    chiefSeen: [...chiefSeen].slice(-2000),
    chiefTitles: [...chiefTitles].slice(-2000),
    sentStories: sentStories.slice(-800),
    chiefRecent: chiefRecent.slice(-300),
    pollSeen: [...pollSeen].slice(-2000),
    pollTitles: [...pollTitles].slice(-2000),
    pollRecent: pollRecent.slice(-300),
    pollIndexInit: !!state.pollIndexInit,
    wxDate: state.wxDate || "",
    jeonSeen: [...jeonSeen].slice(-12000),   // (12/30) 새 조건은 옛 기사가 섞여 와 장부가 빨리 찬다
    jeonInit: !!state.jeonInit,
    jeonQ: (state.jeonQ || []).slice(-300),
    jeonRecent: (state.jeonRecent || []).slice(-200),
    topicAuto: state.topicAuto || {},
    jeonLast,
    jeonWideI: state.jeonWideI || 0,
    savedAt: Date.now(),
    tgOffset: state.tgOffset || 0,
    briefOffset: state.briefOffset || 0,
    briefedFor: state.briefedFor || "",
    frontFor: state.frontFor || "",
    eveningFor: state.eveningFor || "",
    editionFor: state.editionFor || {},
    editionMentions: state.editionMentions || {},
    mentionDigestFor: state.mentionDigestFor || "",
    natMentionFor: state.natMentionFor || "",
    natMentionEveFor: state.natMentionEveFor || "",
    agendaReviewFor: state.agendaReviewFor || "",
    riskInit: !!state.riskInit,
    riskVer: state.riskVer || 0,
    interviewBackfillVer: state.interviewBackfillVer || 0,
    ivRetry: (state.ivRetry || []).slice(-30),
    ivSent: (state.ivSent || []).slice(-300),
    scoopSeen: (state.scoopSeen || []).slice(-6000),
    scoopInit: !!state.scoopInit,
    scoopDailyFor: state.scoopDailyFor || "",
    surgedDate: state.surgedDate || "",
    surged: (state.surged || []).slice(-50),
    scoopTrack: (state.scoopTrack || []).slice(-50),
    recentSent: recentSent.filter(r => Date.now() - r.ts < SURGE_WINDOW).map(r => ({ ts: r.ts, title: r.title, name: r.name, link: r.link, toks: r.toks })),
    edSeen: state.edSeen || [],
    edInit: state.edInit || false,
    ordSno: state.ordSno || 0,
    ordBill: state.ordBill || 0,
    ordBillSampled: state.ordBillSampled || false,
    ordBillQueue: state.ordBillQueue || [],
    ordFailSince: state.ordFailSince || 0,
    ordFailWarned: !!state.ordFailWarned,
    cityLawSeen: state.cityLawSeen,          // 없으면(첫 실행 전) 저장하지 않는다 — 첫 실행을 가리는 표지
    cityLawFail: state.cityLawFail || {},
    cityFailSince: state.cityFailSince || 0,
    cityFailWarned: !!state.cityFailWarned,
    naverCalls: dumpNaverStat(),
    feedSeen: (state.feedSeen || []).slice(-6000),
    feedInit: !!state.feedInit,
    feedLiveInit: !!state.feedLiveInit,
    feedFail: state.feedFail || {},
    watch: state.watch || {},
    updated: new Date().toISOString(),
  }));
}
// 의정 알림 전송 — 입법예고 봇(TG_ORD_TOKEN)·의안정보 봇(TG_BILL_TOKEN) 분리 운영
const ORD_TOKEN = process.env.TG_ORD_TOKEN || TG_BOT_TOKEN;
const BILL_TOKEN = process.env.TG_BILL_TOKEN || ORD_TOKEN;
const sendVia = (token, topicKey) => async text => {
  for (const dest of destsFor(topicKey)) {
    const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...dest, text, parse_mode: "HTML", disable_web_page_preview: true }),
    });
    const j = await r.json();
    if (!j.ok) console.error("의정 전송 실패:", JSON.stringify(j).slice(0, 150));
  }
};
const sendLaw = sendVia(ORD_TOKEN, "입법예고");
const sendBill = sendVia(BILL_TOKEN, "의안정보");
const sendCityLaw = sendVia(ORD_TOKEN, "시청입법예고");   // (12/9) 부산시청(집행부) 입법예고 방 — 번호는 vars.TG_TOPICS_OVERRIDE

// ---- 수집 감시·언론사 직접 수집 (12/25, 네이버 검색 API 변경 대비) ----
// FEED_MODE(저장소 변수): off=끔 · shadow=발송 없이 기록만(기본) · live=본체 입구로 사용.
//   shadow: archive/shadow/날짜.jsonl 에 쌓아 네이버 수집분과 대조한다(shadow-report.mjs).
//   live  : 직접 수집분이 「부산」 검색 결과와 같은 길(묶기·중복 제거·분야·발송)을 탄다.
const FEED_MODE = ["off", "shadow", "live"].includes((process.env.FEED_MODE || "").trim()) ? process.env.FEED_MODE.trim() : "shadow";
const FEED_INTERVAL_MS = 5 * 60e3;            // 매체당 5분에 한 번
let mainLast = 0, feedLast = 0, feedCache = [];
state.watch = state.watch || {};
state.feedFail = state.feedFail || {};
const feedSeen = new Set(state.feedSeen || []);
const feedKey = it => String(it.link).replace(/^https?:\/\/(www\.)?/, "").replace(/#.*$/, "");
const kstHour = () => new Date(Date.now() + 9 * 3600e3).getUTCHours();
// 경보는 한 사안에 한 번, 풀리면 한 번. 방이 조용히 멈추는 일을 막는다.
async function watchAlert(key, bad, onMsg, offMsg) {
  const w = state.watch;
  if (bad && !w[key]) { w[key] = Date.now(); await sendCat("변경이력", `⚠️ <b>[수집 경보]</b>\n${onMsg}`); saveState(); }
  else if (!bad && w[key]) { const min = Math.round((Date.now() - w[key]) / 60e3); delete w[key]; if (offMsg) await sendCat("변경이력", `✅ <b>[수집 복구]</b>\n${offMsg} (${min}분 만에)`); saveState(); }
}
async function watchNaver() {
  try {
    await watchAlert("naver", naverStat.failRun >= 3,
      `네이버 검색이 연속 ${naverStat.failRun}회 실패했습니다(응답 ${naverStat.lastStatus || "없음"}${naverStat.lastWhy ? " · " + esc(naverStat.lastWhy) : ""}). 네이버로 받는 방이 멈춥니다.${FEED_MODE === "live" ? " 언론사 직접 수집은 계속 돕니다." : ""}`,
      "네이버 검색이 다시 응답합니다");
    await watchAlert("naverBudget", naverMode() === "new" && naverStat.n >= NAVER_DAILY_WARN,
      `오늘 네이버 호출이 ${naverStat.n}건입니다(한도 5,000건). 4,000건에서 오늘 호출을 멈춥니다.`, "");
  } catch (e) { console.error("수집 경보 오류:", e.message); }
}
// 낮(07~22시)에 60분 동안 새 기사가 한 건도 없으면 알린다 — 어느 입구가 죽었든 잡는 마지막 그물.
let lastFreshAt = Date.now();
async function watchSilence(fresh) {
  if (fresh > 0) lastFreshAt = Date.now();
  const h = kstHour();
  try { await watchAlert("silence", h >= 7 && h < 22 && Date.now() - lastFreshAt > 60 * 60e3,
    "낮 시간인데 60분째 새 기사가 한 건도 들어오지 않습니다. 수집 입구가 막혔을 수 있습니다.", "새 기사가 다시 들어옵니다"); }
  catch (e) { console.error("무소식 경보 오류:", e.message); }
}
async function readFeeds() {
  const { items, report } = await collectFeeds();
  const bad = [];
  for (const r of report) {
    if (r.ok) delete state.feedFail[r.url];
    else { state.feedFail[r.url] = state.feedFail[r.url] || Date.now(); if (Date.now() - state.feedFail[r.url] > 6 * 3600e3) bad.push(`${r.name}(${r.why})`); }
  }
  const okN = report.filter(r => r.ok).length;
  try { await watchAlert("feeds", bad.length > 0 || okN < report.length / 2,
    okN < report.length / 2 ? `언론사 직접 수집 ${report.length}곳 중 ${okN}곳만 응답합니다.` : `언론사 직접 수집이 6시간 넘게 실패한 곳: ${esc(bad.join(", "))}. feeds.mjs의 주소를 확인해야 합니다.`,
    "언론사 직접 수집이 정상으로 돌아왔습니다"); } catch (e) { console.error("직접 수집 경보 오류:", e.message); }
  return { items, okN, total: report.length };
}
// (1/2) 직접 수집 기사에 전재수가 나오는지 — 제목·요약에 없으면 원문을 열어 본문에서 찾는다(발송 없음, 기록만).
//   돌려줌: "제목" | "본문" | ""(본문에도 없음) | "미확인"(수집 금지·열기 실패·회차 한도 초과)
const FEED_BODY_MAX = 25;   // 한 번 확인(5분)에 여는 원문 수 한도 — 매체에 부담을 주지 않게
async function feedJeonMark(it, budget) {
  if (it.jeon) return it.jeon;                        // 자체 검색(부산일보)은 이름 위치가 이미 확인돼 온다
  if (/전재수/.test(it.title + " " + (it.description || ""))) return "제목";
  if (budget.n >= FEED_BODY_MAX) return "미확인";
  budget.n++;
  try {
    if (await blockedByRobots(new URL(it.link).origin)) return "미확인";
    const r = await fetchHtml(it.link, 10000);
    if (r.err) return "미확인";
    const body = extract(r.html, it.link).body;
    await new Promise(res => setTimeout(res, 500));
    if (!body) return "미확인";
    return /전재수/.test(body) ? "본문" : "";
  } catch { return "미확인"; }
}
// shadow: 새로 본 기사를 발송 없이 기록만.
async function runFeedShadow() {
  if (FEED_MODE !== "shadow" || Date.now() - feedLast < FEED_INTERVAL_MS) return;
  feedLast = Date.now();
  const { items, okN, total } = await readFeeds();
  let added = 0; const budget = { n: 0 }, mark = { 제목: 0, 본문: 0, 미확인: 0 };
  for (const it of items) {
    const k = feedKey(it);
    if (feedSeen.has(k)) continue;
    feedSeen.add(k);
    if (!state.feedInit) continue;                     // 첫 회차는 밀린 것을 기록하지 않는다
    const jeon = await feedJeonMark(it, budget); if (jeon) mark[jeon]++;
    try {
      mkdirSync("archive/shadow", { recursive: true });
      appendFileSync(`archive/shadow/${kstDate(0)}.jsonl`, JSON.stringify({ t: it.title, src: it.feed, pub: it.pubDate, url: it.link, ctx: it.description.slice(0, 200), jeon, at: new Date().toISOString() }) + "\n");
      added++;
    } catch (e) { console.error("직접 수집 기록 실패:", e.message); }
  }
  state.feedInit = true; state.feedSeen = [...feedSeen];
  console.log(`  직접 수집(기록만): 피드 ${okN}/${total} · 걸린 기사 ${items.length} · 새로 기록 ${added}` + (added ? ` · 전재수 제목 ${mark.제목}·본문 ${mark.본문}·미확인 ${mark.미확인}` : ""));
}
// live: 5분마다 새로 읽고, 그 사이 회차에는 빈 목록. 전환 첫 회차는 밀린 것을 흘려보내 한꺼번에 쏟아지지 않게 한다.
async function liveFeedItems() {
  if (Date.now() - feedLast < FEED_INTERVAL_MS) return [];
  feedLast = Date.now();
  try {
    const { items, okN, total } = await readFeeds();
    const out = [];
    for (const it of items) {
      const k = feedKey(it);
      if (feedSeen.has(k)) continue;
      feedSeen.add(k);
      if (!state.feedLiveInit) { seen.add(keyOf(it)); continue; }
      const age = Date.now() - Date.parse(it.pubDate || 0);
      if (!(age < 12 * 3600e3)) continue;               // 발행 시각이 없거나 12시간 넘은 것은 건너뜀
      out.push(it);
    }
    state.feedLiveInit = true; state.feedSeen = [...feedSeen];
    console.log(`  직접 수집: 피드 ${okN}/${total} · 걸린 기사 ${items.length} · 새 기사 ${out.length}`);
    return out;
  } catch (e) { console.error("직접 수집 오류:", e.message); return []; }
}

// ---- 1회 폴링 ----
async function runOnce() {
  // (12/25) 네이버 호출은 naver.mjs를 거친다 — 응답 상태를 확인하고(예전엔 오류도 "0건"으로 지나갔다) 하루 호출을 센다.
  // 새 조건(관련도순 20건)에서는 「부산」 검색이 새 기사를 못 올려 주므로 10분에 한 번만 부른다. 본체는 언론사 직접 수집(FEED_MODE=live).
  let j = { items: [] };
  if (naverMode() === "old" || Date.now() - mainLast >= 10 * 60e3) {
    mainLast = Date.now();
    const res = await naverNews(naverH, KEYWORD);
    j = { items: res.items };
  }
  if (FEED_MODE === "live") j.items.push(...await liveFeedItems());
  // 수집 범위: ①제목에 부산(전 매체) ②본문에만 부산(주요 매체=도메인맵 등재처, 소음성 제목 제외)
  const items = (j.items || []).filter(it => {
    if (isEnt(it)) return false;                       // 연예 카테고리 제외
    const titleHit = strip(it.title).includes(KEYWORD);
    if (titleHit) return true;
    const p = pressInfo(it.originallink || it.link);
    return p.mapped && !NOISE.test(strip(it.title));
  });

  // 오래된 것부터 처리(통신사가 대개 먼저 발행 → 자연스럽게 통신사 버전이 선점)
  items.reverse();

  // 같은 제목 계열은 통신사 버전을 대표로 1건만 전송
  const groups = new Map();
  for (const it of items) {
    const k = keyOf(it);
    if (seen.has(k)) continue;
    const nt = normTitle(it.title);
    if (seenTitles.has(nt)) { seen.add(k); continue; }   // 이미 보낸 계열의 재전송
    if (!groups.has(nt)) groups.set(nt, []);
    groups.get(nt).push({ it, k });
  }
  const freshGroups = [];
  for (const [nt, grp] of groups) {
    const wirePick = grp.find(g => pressInfo(g.it.originallink || g.it.link).wire);
    freshGroups.push({ nt, grp, pick: (wirePick || grp[0]).it });
  }

  // 회차당 상한 초과분은 버리지 않고 '미표시'로 남겨 다음 회차(2분 뒤)에 이어서 전송 (이월)
  const sendGroups = firstRun ? freshGroups.slice(-FIRST_RUN_SEND) : freshGroups.slice(0, MAX_PER_RUN);
  // ⚠ 최초 실행만 미리 '봤음' 처리(과거 백로그를 흘려보내는 용도).
  //   평시에는 전송 성공 후에 표시한다 — 미리 표시하면 429 등으로 실패한 기사가 영구 유실된다.
  if (firstRun) for (const { nt, grp } of freshGroups) {
    for (const g of grp) seen.add(g.k);
    seenTitles.add(nt);
  }
  const carry = freshGroups.length - sendGroups.length;
  console.log(`[${new Date().toISOString().slice(11,19)}] 수집 ${items.length} | 신규 ${freshGroups.length} | 전송예정 ${sendGroups.length}${carry > 0 && !firstRun ? ` | 이월 ${carry}` : ""}${firstRun ? " (최초 실행)" : ""}`);

  let sent = 0, recorded = 0, dups = 0;
  for (const sg of sendGroups) {
    const it = sg.pick;
    const { name } = pressInfo(it.originallink || it.link);
    const title = strip(it.title);
    const link = /n\.news\.naver\.com/.test(it.link || "") ? it.link : (it.originallink || it.link);
    const ctx = strip(it.description).slice(0, 300);
    // 분야 판별 → 해당 분야 전용 봇으로 발송 (미설정 분야는 통합봇)
    const cat = categorize({ t: title, ctx, nlink: it.link, url: it.originallink });
    const rec = { t: title, ctx, nlink: it.link, url: it.originallink, src: name };
    const scoopPass = isScoop(title) && isBusanRelevant(rec);
    let special = specialKind(rec);            // 인터뷰(시장)·르포·기고 — 전용 방 추가 발송
    // 제목에 '인터뷰'가 없는 시장 문답 기사(2026-10-06 실측: 머니투데이 「"되돌릴 수 없는 해양수도…"」)는 본문을 읽어 판별
    if (!special && RE_IV_TITLE.test(title) && /n\.news\.naver\.com/.test(it.link || "")) {   // 10/19: 제목 전체가 인용문인 기사도 본문을 읽는다
      try { const c0 = await interviewCheck(it.link, name);
        if (c0.ok) { special = "인터뷰"; console.log(`  본문 판별 인터뷰: ${title.slice(0, 40)}`); }
        else if (c0.fetchFail) queueIvRetry(title, it.link, name); } catch {}
    }
    // (10/20) 제목 규칙으로 잡힌 인터뷰도 본문에서 시장이 인터뷰 주체인지 확인 — 제목에 시장이 거론만 된 타인 인터뷰 제외(사용자 기준: 전재수 시장이 주체로서 한 인터뷰만)
    if (special === "인터뷰") {   // 10/21: 네이버 링크 없는 자사 기사도 원문 링크로 확인(국제뉴스 어린이기자단 예고 기사가 이 틈으로 들어옴)
      const ivLink = /n\.news\.naver\.com/.test(it.link || "") ? it.link : (it.originallink || it.link);
      try { const c = await interviewCheck(ivLink, name); if (!c.ok) { special = null; if (c.fetchFail) queueIvRetry(title, ivLink, name); console.log(`  인터뷰 제외(${c.why}${c.fetchFail ? " → 재확인 대기열" : ""}): ${title.slice(0, 40)}`); } } catch {}   // 10/21: 원문 없는 예고·요약 보도도 제외(사용자 기준)
    }
    const chief = partyChief(rec);             // 여야 시당위원장(박홍배·이성권) — 전용 방 추가 발송
    const council = councilNews(rec);          // 부산시의회·시의원 — 전용 방 추가 발송
    const risk = riskNews(rec);                // 시장·시청 사법·도덕성 리스크 — 리스크 방으로 '대신' 발송(매체 불문)
    const poll = special === "기고" ? null : pollKind(rec);   // 여론조사(중앙·부산) — 전용 방으로 '대신' 발송
    const toks = tokensOf(title);

    // 매체 필터: 비메이저는 전송 없이 기록만 (아카이브·급증 감지·이슈 대장에는 전량 반영)
    // 단독·속보와 별도 관리 유형은 매체 불문 통과 (군소 매체 비중이 높은 유형)
    if (!MAJOR.has(name) && !scoopPass && !special && !chief && !council && !(poll && poll.topic === "부산여론조사") && !risk) {
      for (const g of sg.grp) seen.add(g.k);
      seenTitles.add(sg.nt);
      recentSent.push({ ts: Date.now(), title, name, link, toks });
      archive(it, name, cat);
      if (poll) archiveSide("poll", it, name, { topic: poll.topic, agency: poll.agency, index: !!poll.index, sent: false, why: "비메이저", via: "부산" });
      recorded++;
      continue;
    }

    // 사안 중복 억제: 12시간 내 이미 보낸 사안의 재탕(헤드라인만 다른 타 매체 버전)은 기록만.
    // 날씨 안내는 하루 1건만(state.wxDate), 의례성(포토 캡션·운세·일정·부고류)은 상시 기록만.
    // 단독·속보는 모든 억제에서 예외.
    if (poll && !pollGate(poll, sg.grp.map(g => g.k), sg.nt, toks, name)) {   // 이미 간 조사·상한 초과 → 기록만
      archiveSide("poll", it, name, { topic: poll.topic, agency: poll.agency, index: !!poll.index, sent: false, why: "중복·상한", via: "부산" });
      for (const g of sg.grp) seen.add(g.k);
      seenTitles.add(sg.nt);
      recentSent.push({ ts: Date.now(), title, name, link, toks });
      archive(it, name, cat);
      dups++;
      continue;
    }
    const wxCapped = isWeatherInfo(title) && state.wxDate === kstDate(0);
    // 단독·속보도 '거의 같은 제목'(0.8↑)의 재탕은 막는다 — 2026-08-21 실측: 속보 21건 중 8건이 동일 속보의 매체별 재전송
    const dupHit = !poll && storyDup(toks, sentStories, scoopPass ? 0.8 : DUP_OVERLAP);   // 여론조사는 위 pollGate가 판정
    if (dupHit || (!scoopPass && (wxCapped || isCeremonial(title)))) {
      for (const g of sg.grp) seen.add(g.k);
      seenTitles.add(sg.nt);
      recentSent.push({ ts: Date.now(), title, name, link, toks });
      archive(it, name, cat);
      if (poll) archiveSide("poll", it, name, { topic: poll.topic, agency: poll.agency, index: !!poll.index, sent: false, why: "의례성", via: "부산" });
      dups++;
      continue;
    }

    const msg = `${CAT_EMOJI[cat] || "📰"} <b>[${esc(name)}]</b> ${esc(title)}\n${link}\n\n…${esc(ctx)}…`;
    // 부산시의회 기사는 분야방(정치 등)에 보내지 않고 시의회방에만 — 두 방 중복 제거(2026-08-23 사용자 요청).
    // 아카이브의 분야 태그(cat)는 그대로라 브리핑·통계에는 영향 없음.
    // 기고·칼럼도 분야방 대신 기고방에만(2026-08-24 사용자 요청, 중복 제거). 말머리 괄호는 떼되 제목 뒤 괄호([○○의 시론])는 그대로.
    // 시당위원장 기사는 시당 방에만(2026-08-30 사용자 결정 — 분야방 병행 폐지).
    // 이미 시당 방에 간 사안(URL·제목 계열·토큰 재탕)이면 분야방에도 안 보내고 기록만.
    if (chief && !council && !poll && special !== "기고" && !(risk && risk.kind === "정치권")) {
      if (sg.grp.some(g => chiefSeen.has(g.k)) || chiefTitles.has(sg.nt) || chiefDup(chief.topic, toks)) {
        for (const g of sg.grp) seen.add(g.k);
        seenTitles.add(sg.nt);
        recentSent.push({ ts: Date.now(), title, name, link, toks });
        archive(it, name, cat);
        dups++;
        continue;
      }
    }
    // 라우팅 우선순위(2026-09-01 확정, 09-19 여론조사 추가): 기고·칼럼(형식) → 여론조사(형식) → 시의회 → 시당위원장 → 중요시책 → 사회 세분화 → 분야방.
    // 전용 방에 가는 기사는 분야방에 보내지 않는다(중복 제거). 아카이브 분야 태그는 그대로.
    const primary = special === "기고"
      ? (() => {   // 말머리로 기고/칼럼 구분: [기고]·[특별기고] → 기고, 그 외([칼럼]·[시론]·[기자수첩]·[세상읽기]…) → 칼럼. 원래 말머리는 매체 옆에 표기
          const head = (title.match(/\[([^\]]*)\]/) || [])[1] || "";
          const kind = /기고/.test(head) ? "기고" : "칼럼";
          const sub = head && !/^(기고|칼럼)$/.test(head.trim()) ? ` · ${esc(head.trim())}` : "";
          const clean = title.replace(/^\[[^\]]*\]\s*/, "").trim() || title;
          return ["기고", `${kind === "기고" ? "🖋" : "📝"} <b>[${kind}]</b> <b>${esc(clean)}</b>\n<i>${esc(name)}${sub}</i>\n${link}\n\n…${esc(ctx)}…`];
        })()
      : poll
        ? [poll.topic, pollMsg(poll, title, name, link, ctx)]
      : (risk && risk.kind === "정치권")
        // 민주당 부산시당·부산시의원의 사법·도덕성 보도는 시의회·시당 방 대신 리스크 방으로(2026-10-04 확대)
        ? [risk.topic, `${risk.emoji} <b>[${risk.label}]</b> <b>${esc(title)}</b>\n<i>${esc(name)}</i>\n${link}\n\n…${esc(ctx)}…`]
      : council
        // (11/29) 핵심 의원 해시태그 — 의안정보 카드와 같은 #○○○의원 꼴이라 한 번 눌러 그 의원의 기사·의안을 함께 본다
        ? [council.topic, `${council.emoji} <b>[${council.label}]</b> <b>${esc(title)}</b>\n<i>${esc(name)}</i>\n${link}\n\n…${esc(ctx)}…${(m => m.length ? `\n\n${m.map(x => `#${x}의원`).join(" ")}` : "")(councilMembers(rec, council.label))}`]
        : chief
          ? [chief.topic, `${chief.emoji} <b>[${chief.label}]</b> <b>${esc(title)}</b>\n<i>${esc(name)}</i>\n${link}\n\n…${esc(ctx)}…`]
          : risk
            // 리스크(2026-10-04): 시장·시청 관련 사법·도덕성 보도는 분야방·중요시책 대신 이 방에만. 시의회·시당 기사는 원래 방 우선.
            ? [risk.topic, `${risk.emoji} <b>[${risk.label}]</b> <b>${esc(title)}</b>\n<i>${esc(name)}</i>\n${link}\n\n…${esc(ctx)}…`]
          : isAgenda(title)
            // 중요시책(돔구장·글로벌허브도시·산은/공공기관 이전·북극항로·가덕신공항·북항 재개발/환승센터·해수부 이전·민생100일)은 이 방에만
            ? ["중요시책", `🎯 <b>[중요시책 · ${esc(agendaHit(title) || "")}]</b> <b>${esc(title)}</b>\n<i>${esc(name)}</i>\n${link}\n\n…${esc(ctx)}…`]
            : (() => {   // 사회·생활/문화·기타는 사건·사고/날씨·재난이면 그 방으로만
                const sub = socialSub(cat, rec);
                if (!sub) return [cat, msg];
                return [sub, `${sub === "사건사고" ? "🚨" : "🌦"} <b>[${esc(name)}]</b> ${esc(title)}\n${link}\n\n…${esc(ctx)}…`];
              })();
    if (!await sendCat(primary[0], primary[1])) {   // 실패분은 미표시로 남겨 다음 회차에 재시도
      console.error(`이번 회차 중단 — 잔여분은 다음 회차로 이월`);
      break;
    }
    // 전송이 확인된 뒤에 '보낸 기사'로 기록 (같은 제목 계열 전체를 함께 표시)
    for (const g of sg.grp) seen.add(g.k);
    seenTitles.add(sg.nt);
    sent++;
    recentSent.push({ ts: Date.now(), title, name, link, toks });   // 급증 감지용
    sentStories.push({ ts: Date.now(), toks, name, t: title.slice(0, 60) });   // 사안 중복 억제(12h) + 단독 확산 추적
    if (poll) { pollMark(poll, sg.grp.map(g => g.k), sg.nt, toks); archiveSide("poll", it, name, { topic: poll.topic, agency: poll.agency, index: !!poll.index, sent: true, via: "부산" }); }
    if (isWeatherInfo(title)) state.wxDate = kstDate(0);            // 오늘의 날씨 슬롯 소진
    // 단독·속보 중 '부산 사안'만 별도 토픽에도 (중요 기사 전용 방)
    if (scoopPass) {
      const tag = isExclusive(title) ? "단독" : "속보";
      const clean = title.replace(/\[(단독|속보)\]\s*/g, "").trim();
      // 건별 해석 블록은 붙이지 않는다(2026-08-22 사용자 결정: 해석은 급증·확산 알림에만). 단독은 확산 추적만 조용히 등록.
      await sendCat("단독·속보",
        `⚡ <b>[${tag}]</b> <b>${esc(clean)}</b>\n<i>${esc(name)} · ${CAT_EMOJI[cat] || ""}${esc(cat)}</i>\n${link}\n\n…${esc(ctx)}…`);
      if (tag === "단독") {
        state.scoopTrack = state.scoopTrack || [];
        state.scoopTrack.push({ ts: Date.now(), title: clean.slice(0, 70), name, link, toks: dupToks(toks), reported: false });
      }
    }
    // 인터뷰(시장)·르포 전용 방 (기고·칼럼은 위에서 기고방으로 '대신' 발송됨 — 분야방 중복 없음)
    if (special && special !== "기고") {
      const clean2 = title.replace(/^\[[^\]]{0,12}(인터뷰|르포|기고)[^\]]{0,12}\]\s*/, "").trim() || title;
      await sendCat(special,
        `${SPECIAL_EMOJI[special]} <b>[${special}]</b> <b>${esc(clean2)}</b>\n<i>${esc(name)}</i>\n${link}\n\n…${esc(ctx)}…`);
    }
    // (시당위원장 기사는 위에서 시당 방으로 '대신' 발송됨 — 분야방 병행 없음. 인물 패스 중복 방지용 마킹만)
    if (chief && primary[0] === chief.topic) {
      for (const g of sg.grp) chiefSeen.add(g.k);   // 같은 제목 계열 전체 — 인물 패스가 다른 매체 버전을 다시 집지 않게
      chiefTitles.add(sg.nt);
      chiefRecent.push({ ts: Date.now(), room: chief.topic, toks });
    }
    // (부산시의회 기사는 위에서 시의회방으로 '대신' 발송됨 — 분야방 중복 없음)
    archive(it, name, cat);
    if ((sent + recorded) % 10 === 0) saveState();   // 대량 처리 중 잡이 죽어도 중복 재전송을 최소화
  }
  if (closedSkipped) { console.log(`  닫은 방으로 갈 기사 ${closedSkipped}건은 보내지 않고 기록만`); closedSkipped = 0; }
  if (recorded || dups) console.log(`  매체 필터: 전송 ${sent} · 기록만 ${recorded}${dups ? ` · 재탕 억제 ${dups}` : ""}`);
  if (!firstRun && carry > 0)
    await send(`⏳ 신규 ${freshGroups.length}건 중 ${sent}건 전송 — 나머지는 이어서 처리됩니다.`);

  firstRun = false;
  await watchSilence(freshGroups.length);
  await runChiefPass();
  await runPollPass();
  await watchNaver();
  try { await runFeedShadow(); } catch (e) { console.error("직접 수집(기록만) 오류:", e.message); }
  saveState();
}

// ---- 2차 패스: 시당위원장 인물 전용 검색 ----
// 본 패스는 query=부산이라 "박홍배·이성권이 본문에만 나오고 부산이 없는" 기사를 놓친다.
// 인물명을 직접 질의해 제목·본문 어디에 나오든 잡는다(네이버가 전문 검색). 결과는 해당 시당 방에만
// 보낸다 — 분야 방·아카이브에 넣으면 부산과 무관한 기사가 섞이기 때문. 중복은 chiefSeen으로 막는다.
const CHIEF_QUERIES = [
  { q: "박홍배", topic: "민주당시당", emoji: "🔵", label: "민주당 부산시당" },
  { q: "이성권", topic: "국민의힘시당", emoji: "🔴", label: "국민의힘 부산시당" },
];
let chiefLast = 0;
async function runChiefPass() {
  if (naverMode() === "new" && Date.now() - chiefLast < 4 * 60e3) return;   // 새 조건: 4분마다(하루 약 720건)
  chiefLast = Date.now();
  for (const { q, topic, emoji, label } of CHIEF_QUERIES) {
    const res = await naverNews(naverH, q);
    if (!res.ok) { if (!res.skipped) console.error(`인물 검색 실패(${q}):`, res.status, res.why || ""); continue; }
    const j = { items: res.items };

    const fresh = [];
    for (const it of (j.items || []).reverse()) {          // 오래된 것부터
      if (isEnt(it)) continue;
      const k = keyOf(it);
      if (chiefSeen.has(k)) continue;
      const title = strip(it.title), ctx = strip(it.description).slice(0, 300);
      if (!(title.includes(q) || ctx.includes(q))) continue;   // 질의어가 실제로 들어간 기사만
      if (chiefHomonym(q, title + " " + ctx)) { chiefSeen.add(k); continue; }   // 동명이인(이성권 원장·엔키화이트햇 대표 등, 2026-10-01)
      const nt = normTitle(it.title);
      const pn = pressInfo(it.originallink || it.link).name;
      if (chiefTitles.has(nt)) { chiefSeen.add(k); if (!firstRunChief) archiveSide("chief", it, pn, { topic, sent: false, why: "제목 계열 중복" }); continue; } // 같은 사건의 타 매체 버전
      if (chiefDup(topic, tokensOf(title))) { chiefSeen.add(k); chiefTitles.add(nt); if (!firstRunChief) archiveSide("chief", it, pn, { topic, sent: false, why: "재탕" }); continue; } // 헤드라인만 다른 재탕
      fresh.push({ k, nt, it, title, ctx });
    }
    // 최초 1회: 어제까지의 백로그만 흘리고, '오늘' 기사는 발송 대상으로 남긴다
    // (2026-08-13 교훈: 전량 흘리면 가동 당일 아침 기사가 통째로 증발 — 박홍배 방이 하루 비었다)
    if (firstRunChief) {
      const today = kstDate(0);
      for (let i = fresh.length - 1; i >= 0; i--) {
        const d = new Date(fresh[i].it.pubDate);
        if (isNaN(d) || new Date(d.getTime() + 9 * 3600e3).toISOString().slice(0, 10) !== today) {
          chiefSeen.add(fresh[i].k); chiefTitles.add(fresh[i].nt); fresh.splice(i, 1);
        }
      }
    }

    let n = 0;
    for (const f of fresh.slice(0, 20)) {
      const { name } = pressInfo(f.it.originallink || f.it.link);
      const link = /n\.news\.naver\.com/.test(f.it.link || "") ? f.it.link : (f.it.originallink || f.it.link);
      const ok = await sendCat(topic,
        `${emoji} <b>[${label}]</b> <b>${esc(f.title)}</b>\n<i>${esc(name)}</i>\n${link}\n\n…${esc(f.ctx)}…`);
      if (!ok) break;                                       // 실패분은 다음 회차로 이월
      chiefSeen.add(f.k); chiefTitles.add(f.nt);
      archiveSide("chief", f.it, name, { topic, sent: true });
      chiefRecent.push({ ts: Date.now(), room: topic, toks: tokensOf(f.title) });
      n++;
    }
    if (n) console.log(`  인물 검색 ${q}: ${n}건 발송`);
  }
  firstRunChief = false;
}

// ---- 3차 패스: 여론조사 전용 검색 (10분 주기) ----
// 본 패스는 query=부산이라 본문에 부산이 없는 정례 조사 기사(NBS 등)와 제목에 부산이 없는 부산 조사를 놓친다.
// 질의 결과는 pollKind(제목 기준)로 거른다 — 조사 수치를 인용만 한 해설·공방 기사가 절반 이상이라서.
// 중앙 조사는 메이저 매체만, 부산 조사는 매체 불문. 결과는 여론조사 방에만(분야방·아카이브에는 넣지 않음).
const POLL_QUERIES = [
  { q: "대통령 지지율", want: "중앙여론조사" }, { q: "정당 지지도 여론조사", want: "중앙여론조사" }, { q: "전국지표조사", want: "중앙여론조사" },
  { q: "전재수 여론조사", want: "부산여론조사" }, { q: "부산시장 직무수행", want: "부산여론조사" }, { q: "부산 여론조사", want: "부산여론조사" },
  { q: "K-브랜드지수 광역자치단체장", want: "부산여론조사" }, { q: "도시 브랜드평판 부산", want: "부산여론조사" },   // 지수·평판(2026-09-19)
];
async function runPollPass() {
  if (Date.now() - pollLast < (naverMode() === "new" ? 30 : 10) * 60e3) return;   // 새 조건: 30분마다(하루 약 384건)
  pollLast = Date.now();
  for (const { q, want } of POLL_QUERIES) {
    const res = await naverNews(naverH, q);
    if (!res.ok) { if (!res.skipped) console.error(`여론조사 검색 실패(${q}):`, res.status, res.why || ""); continue; }
    const j = { items: res.items };
    // 최초 가동: 부산 조사는 최근 45일(드물어서 방이 비지 않게), 중앙은 2일. 이후엔 3일 이내만.
    const idxInit = !state.pollIndexInit;   // 지수·평판 최초 1회는 45일 소급
    const maxAge = (firstRunPoll ? (want === "부산여론조사" ? 45 : 2) : 3) * 86400e3;
    let n = 0;
    for (const it of (j.items || []).reverse()) {
      if (n >= 15 || isEnt(it)) continue;
      const k = keyOf(it);
      if (pollSeen.has(k)) continue;
      const title = strip(it.title), ctx = strip(it.description).slice(0, 300);
      const { name } = pressInfo(it.originallink || it.link);
      if (specialKind({ t: title, ctx, src: name }) === "기고") continue;
      const poll = pollKind({ t: title, ctx });
      if (!poll || poll.topic !== want) continue;
      const age = Date.now() - new Date(it.pubDate).getTime();
      const side = (sent, why) => archiveSide("poll", it, name, { topic: poll.topic, agency: poll.agency, index: !!poll.index, sent, ...(why ? { why } : {}), via: "검색" });
      if (!(age < (poll.index && idxInit ? 45 * 86400e3 : maxAge))) { pollSeen.add(k); continue; }
      if (poll.topic === "중앙여론조사" && !MAJOR.has(name)) { pollSeen.add(k); side(false, "비메이저"); continue; }
      const nt = normTitle(it.title), toks = tokensOf(title);
      if (!pollGate(poll, [k], nt, toks, name)) { pollSeen.add(k); side(false, "중복·상한"); continue; }
      const link = /n\.news\.naver\.com/.test(it.link || "") ? it.link : (it.originallink || it.link);
      if (!await sendCat(poll.topic, pollMsg(poll, title, name, link, ctx))) break;
      pollMark(poll, [k], nt, toks);
      side(true);
      n++;
    }
    if (n) console.log(`  여론조사 검색 ${q}: ${n}건 발송`);
  }
  firstRunPoll = false;
  state.pollIndexInit = true;
}

// ---- "TOP n" 명령 응답 / 아침 브리핑 (봇별 토큰으로 발송) ----
// 아침 브리핑 전용 봇(TG_BRIEF_TOKEN). 미설정 시 속보봇으로 폴백.
const BRIEF_TOKEN = process.env.TG_BRIEF_TOKEN || TG_BOT_TOKEN;
const tg = (token, method, body) => fetch(`https://api.telegram.org/bot${token}/${method}`, {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
});
const TG = (method, body) => tg(TG_BOT_TOKEN, method, body);   // 속보봇 기본
// 콜백 데이터: "iss:<날짜>|<라벨>" (64바이트 제한 → UTF-8 기준 라벨만 절단, 날짜로 정확한 아카이브 조회)
function labelToData(label, dateStr) {
  const prefix = "iss:" + dateStr + "|";
  let s = prefix + label;
  while (Buffer.from(s, "utf8").length > 60) { label = label.slice(0, -1); s = prefix + label; }
  return s;
}
// 이슈별 버튼(누르면 링크 모음) — 상위 12개까지 세로 배열, dateStr=순위표 기준일
function issueKeyboard(list, dateStr) {
  const rows = list.slice(0, 12).map((c, i) => [{ text: `${i + 1}. ${c.label} (${c.count})`, callback_data: labelToData(c.label, dateStr) }]);
  return rows.length ? { inline_keyboard: rows } : undefined;
}

// dest = { chat_id, message_thread_id? } — 통합 그룹의 주제 또는 기존 방
async function replyRanking(token, dest, n, dates, headerLabel) {
  const items = loadDays(dates);
  if (!items.length) {
    await tg(token, "sendMessage", { ...dest, text: "아직 집계할 아카이브가 없습니다. (축적 시작 직후이거나 해당 날짜 데이터 없음)" });
    return;
  }
  const list = topIssues(items, n);
  const msgs = formatRanking(list, items.length, n, headerLabel);
  for (let i = 0; i < msgs.length; i++) {
    const body = { ...dest, text: msgs[i], parse_mode: "HTML", disable_web_page_preview: true };
    if (i === msgs.length - 1) {                          // 버튼은 마지막 메시지에 부착
      const kb = issueKeyboard(list, dates[0]);           // dates[0] = 이 순위표의 기준일
      if (kb) { body.reply_markup = kb; body.text += "\n\n👇 이슈를 누르면 관련 기사 링크가 옵니다"; }
    }
    await tg(token, "sendMessage", body);
    await new Promise(r => setTimeout(r, 300));
  }
}

// 버튼 클릭 → 그 이슈의 기사 링크 모음 회신 (해당 이슈의 아카이브 날짜 = 순위표 발송일 기준)
async function replyIssueLinks(token, dest, label, dates) {
  const arts = articlesForLabel(loadDays(dates), label).slice(0, 15);
  if (!arts.length) { await tg(token, "sendMessage", { ...dest, text: `"${label}" 관련 기사를 찾지 못했습니다.` }); return; }
  const lines = arts.map((a, i) => `${i + 1}. <b>[${esc(a.src || "")}]</b> ${esc(String(a.t).slice(0, 55))}\n${a.url}`);
  await tg(token, "sendMessage", {
    ...dest, parse_mode: "HTML", disable_web_page_preview: true,
    text: `🔗 <b>${esc(label)}</b> 관련 기사 ${arts.length}건\n\n${lines.join("\n\n")}`,
  });
}
// 사건(스토리) 버튼 → 그 사건 기사 링크 모음. 헤드라인 앞부분으로 클러스터를 되찾는다.
// ⚠ 하루 1건짜리 사건은 클러스터(2건↑만 생성)에 없다 — 제목 부분일치 폴백으로 회수 (2026-08-02 버그 수정)
async function replyStoryLinks(token, dest, headPrefix, dateStr) {
  const items = loadDays([dateStr]);
  const list = topStories(items, 100);
  const hit = list.find(s => String(s.headline).startsWith(headPrefix))
           || list.find(s => String(s.headline).slice(0, 12) === headPrefix.slice(0, 12));
  let arts = (hit ? hit.items : []).slice(0, 15);
  let head = hit ? hit.headline : headPrefix;
  if (!arts.length) {
    // 폴백: 원문 제목에서 앞 10자 부분일치 (콜백 절단·[말머리] 제거를 견디는 최소 검색)
    const chunk = String(headPrefix).slice(0, 10);
    const seenU = new Set();
    arts = items.filter(it => {
      if (!String(it.t).includes(chunk)) return false;
      const k = (it.url || it.t).replace(/[?#].*$/, "");
      if (seenU.has(k)) return false;
      seenU.add(k);
      return true;
    }).slice(0, 15);
    if (arts.length) head = arts[0].t;
  }
  if (!arts.length) { await tg(token, "sendMessage", { ...dest, text: "해당 이슈의 기사를 찾지 못했습니다." }); return; }
  const lines = arts.map((a, i) => `${i + 1}. <b>[${esc(a.src || "")}]</b> ${esc(String(a.t).slice(0, 55))}\n${a.url}`);
  await tg(token, "sendMessage", {
    ...dest, parse_mode: "HTML", disable_web_page_preview: true,
    text: `🔗 <b>${esc(String(head).slice(0, 50))}</b>\n관련 기사 ${arts.length}건 (${dateStr})\n\n${lines.join("\n\n")}`,
  });
}

// 이슈 대장 버튼(led:<날짜>|<대장 인덱스>) → 그 이슈의 기사 링크 + 흐름 요약
// 헤드라인 재검색이 아니라 대장을 직접 참조하므로 1건짜리 이슈도 항상 찾는다.
async function replyLedgerLinks(token, dest, idxStr, dateStr) {
  const ledger = loadLedger();
  const iss = ledger.issues[Number(idxStr)];
  if (!iss) { await tg(token, "sendMessage", { ...dest, text: "이슈 대장에서 항목을 찾지 못했습니다." }); return; }
  let arts = issueArticles(iss, loadDays([dateStr]));
  let day = dateStr;
  if (!arts.length && iss.lastSeen && iss.lastSeen !== dateStr) {   // 그날 기사가 없으면 마지막 보도일로
    arts = issueArticles(iss, loadDays([iss.lastSeen]));
    day = iss.lastSeen;
  }
  const cum = Object.values(iss.daily).reduce((a, b) => a + b, 0);
  const flow = `${sparkline(iss, day)} 누적 ${cum}건 · 상태 ${iss.status}`;
  if (!arts.length) {
    await tg(token, "sendMessage", {
      ...dest, parse_mode: "HTML",
      text: `<b>${esc(iss.label)}</b>\n${flow}\n\n${day}자 관련 기사를 찾지 못했습니다.`,
    });
    return;
  }
  arts.sort((a, b) => new Date(b.pub || 0) - new Date(a.pub || 0));
  const lines = arts.slice(0, 15).map((a, i) => `${i + 1}. <b>[${esc(a.src || "")}]</b> ${esc(String(a.t).slice(0, 55))}\n${a.url}`);
  await tg(token, "sendMessage", {
    ...dest, parse_mode: "HTML", disable_web_page_preview: true,
    text: `🔗 <b>${esc(String(iss.label).slice(0, 50))}</b>\n${flow}\n\n${lines.join("\n\n")}`,
  });
}
// 명령·버튼을 받아줄 방: 기존 개인방 + 통합 그룹
const allowedChat = id => CHAT_IDS.includes(String(id)) || (TOPIC_GROUP && String(id) === String(TOPIC_GROUP));
// 봇별 명령·버튼 처리 (offsetKey로 봇마다 getUpdates 오프셋 분리)
async function pollCommands(token, offsetKey) {
  try {
    const off = state[offsetKey] || 0;
    const r = await fetch(`https://api.telegram.org/bot${token}/getUpdates?offset=${off + 1}&timeout=0`);
    const j = await r.json();
    for (const u of j.result || []) {
      state[offsetKey] = u.update_id;
      if (u.callback_query) {
        const cq = u.callback_query;
        await tg(token, "answerCallbackQuery", { callback_query_id: cq.id });
        const chatId = cq.message?.chat?.id;
        const data = cq.data || "";
        if (chatId && allowedChat(chatId) && (data.startsWith("iss:") || data.startsWith("sty:") || data.startsWith("led:"))) {
          // 통합 그룹에서 눌렀으면 그 주제 안에서 답한다
          const dest = { chat_id: chatId };
          if (cq.message?.message_thread_id) dest.message_thread_id = cq.message.message_thread_id;
          const rest = data.slice(4);
          const bar = rest.indexOf("|");
          const dateStr = bar > 0 ? rest.slice(0, bar) : kstDate(0);   // 콜백에 담긴 기준일
          const label = bar > 0 ? rest.slice(bar + 1) : rest;
          console.log(`버튼(${offsetKey}): ${data.slice(0, 4)} ${dateStr} / ${label}`);
          if (data.startsWith("led:")) await replyLedgerLinks(token, dest, label, dateStr);
          else if (data.startsWith("sty:")) await replyStoryLinks(token, dest, label, dateStr);
          else await replyIssueLinks(token, dest, label, [dateStr]);
        }
        continue;
      }
      const m = u.message;
      if (!m || !m.text) continue;
      if (!allowedChat(m.chat.id)) continue;
      if (Date.now() / 1000 - m.date > 600) continue;
      // 텍스트 명령(TOP·시책)은 속보봇만 처리 — 브리핑봇도 같은 그룹 메시지를 받아 두 번 답하던 문제(2026-10-02 실측). 버튼 콜백은 양쪽 그대로.
      if (offsetKey !== "tgOffset") continue;
      // 「시책 시험 패턴」: 넣기 전에 지난 7일 아카이브에서 몇 건·어떤 제목이 걸리는지 미리 본다(2026-10-04). 「시책 점검」: 주간 점검을 지금 본다.
      const at = m.text.match(/^\s*시책\s*(시험|점검)\s*(.*)$/s);
      if (at) {
        const dest = { chat_id: m.chat.id };
        if (m.message_thread_id) dest.message_thread_id = m.message_thread_id;
        let reply;
        try {
          if (at[1] === "점검") reply = await maybeAgendaReview(true);
          else {
            const re = new RegExp(at[2].trim());
            const hits = loadDays([...Array(7)].map((_, i) => kstDate(-i))).filter(it => re.test(it.t));
            const uniq = [...new Set(hits.map(it => it.t))];
            const nb = hits.filter(it => !RE_BUSAN_T.test(it.t)).length;
            const dup = hits.filter(it => agendaHit(it.t)).length;
            reply = `🧪 <b>시책 시험</b> <code>${esc(at[2].trim())}</code>\n지난 7일 ${hits.length}건(하루 ${(hits.length / 7).toFixed(1)}건) · 제목에 부산 맥락 없음 ${nb}건 · 이미 다른 시책어에 걸림 ${dup}건\n`
              + (uniq.length ? uniq.slice(0, 8).map(t => `· ${esc(t.slice(0, 50))}`).join("\n") : "· (걸리는 제목 없음)")
              + `\n\n괜찮으면 <code>시책 추가 이름|${esc(at[2].trim())}</code>`;
          }
        } catch (e) { reply = `⚠ 처리 실패: ${esc(e.message)}`; }
        console.log(`명령 수신(${offsetKey}): 시책 ${at[1]} ${at[2].slice(0, 30)}`);
        await tg(token, "sendMessage", { ...dest, text: String(reply).slice(0, 4090), parse_mode: "HTML", disable_web_page_preview: true });
        continue;
      }
      // 중요시책 키워드 관리(2026-10-02): 「시책 목록」 「시책 추가 이름|패턴」 「시책 삭제 이름」 — 어느 주제에서든, 답장은 그 주제에
      const ag = m.text.match(/^\s*시책\s*(목록|추가|삭제)\s*(.*)$/s);
      if (ag) {
        const dest = { chat_id: m.chat.id };
        if (m.message_thread_id) dest.message_thread_id = m.message_thread_id;
        let reply;
        try {
          if (ag[1] === "목록") {
            reply = `🎯 <b>중요시책 키워드 ${agendaTerms().length}개</b>\n` + agendaTerms().map(t => `· <b>${esc(t.name)}</b> <code>${esc(t.pattern)}</code>${t.note ? ` — ${esc(t.note)}` : ""} (${t.since})`).join("\n")
              + `\n\n추가: <code>시책 추가 이름|패턴</code> (패턴 생략 가능) · 삭제: <code>시책 삭제 이름</code>`;
          } else if (ag[1] === "추가") {
            const [name, pat] = ag[2].split("|").map(s => s.trim());
            const isNew = agendaAdd(name, pat);
            state.agendaDirty = true;
            reply = `✅ 중요시책 키워드 ${isNew ? "추가" : "수정"}: <b>${esc(name)}</b> <code>${esc(pat || name)}</code>\n지금부터 제목에 이 패턴이 있는 기사는 중요시책 방으로 갑니다(다음 회차 반영, 1시간 안에 저장).`;
          } else {
            const ok = agendaRemove(ag[2].trim());
            state.agendaDirty = ok;
            reply = ok ? `🗑 중요시책 키워드 삭제: <b>${esc(ag[2].trim())}</b>` : `해당 이름이 없습니다: ${esc(ag[2].trim())} — 「시책 목록」으로 확인`;
          }
        } catch (e) { reply = `⚠ 처리 실패: ${esc(e.message)}`; }
        console.log(`명령 수신(${offsetKey}): 시책 ${ag[1]} ${ag[2].slice(0, 30)}`);
        await tg(token, "sendMessage", { ...dest, text: reply, parse_mode: "HTML" });
        continue;
      }
      // 「일지 <URL> [메모]」 「추적 <스레드ID> <키워드[,키워드]>」 → flags/날짜.jsonl (예약 작업이 노션 스레드에 반영, 2026-10-25)
      const fl = m.text.match(/^\s*(일지|추적)\s+(\S+)\s*(.*)$/s);
      if (fl) {
        const dest = { chat_id: m.chat.id };
        if (m.message_thread_id) dest.message_thread_id = m.message_thread_id;
        let reply;
        try {
          const kind = fl[1], arg = fl[2].trim(), rest = fl[3].trim();
          const rec = { at: new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 19).replace("T", " "), kind,
            by: (m.from && (m.from.username || m.from.first_name)) || "", thread: m.message_thread_id || null };
          if (kind === "일지") {
            if (!/^https?:\/\//.test(arg)) throw new Error("일지 뒤에는 기사 URL");
            // 아카이브에 있으면 제목·매체·날짜를 붙여 둔다(최근 14일)
            let hit = null, hitDay = "";
            for (let i = 0; i < 14 && !hit; i++) { const dd = kstDate(-i); hit = loadDays([dd]).find(it => it.url === arg || String(it.url).split("#")[0] === arg.split("#")[0]) || null; if (hit) hitDay = dd; }
            Object.assign(rec, { url: arg, memo: rest, t: hit ? hit.t : "", src: hit ? hit.src : "", d: hitDay, pub: hit ? hit.pub : "" });
            reply = `📝 일지 후보 기록${hit ? `: ${esc(hit.t.slice(0, 60))} (${esc(hit.src)})` : " (아카이브에 없는 URL — 그대로 기록)"}${rest ? `\n메모: ${esc(rest)}` : ""}\n→ 다음 threads.json 갱신 때 노션 스레드 일지 후보로 올라갑니다.`;
          } else {
            const kws = rest.split(/[,，]/).map(s => s.trim()).filter(Boolean);
            if (!kws.length) throw new Error("추적 <스레드ID> <키워드,키워드>");
            Object.assign(rec, { id: arg, keywords: kws });
            reply = `🔎 추적 키워드 기록: <b>${esc(arg)}</b> ← ${kws.map(esc).join(", ")}\n→ 다음 갱신 때 노션 스레드 「추적 키워드」에 더해집니다(없는 ID면 보류 보고).`;
          }
          mkdirSync("flags", { recursive: true });
          appendFileSync(`flags/${kstDate(0)}.jsonl`, JSON.stringify(rec) + "\n");
        } catch (e) { reply = `⚠ ${esc(e.message)}`; }
        console.log(`명령 수신(${offsetKey}): ${fl[1]} ${fl[2].slice(0, 40)}`);
        await tg(token, "sendMessage", { ...dest, text: reply, parse_mode: "HTML", disable_web_page_preview: true });
        continue;
      }
      const mt = m.text.match(/(?:top|톱)\s*(\d{1,3})/i);
      if (mt) {
        const n = Math.min(100, Math.max(1, Number(mt[1])));
        console.log(`명령 수신(${offsetKey}): TOP ${n}`);
        const dest = { chat_id: m.chat.id };
        if (m.message_thread_id) dest.message_thread_id = m.message_thread_id;   // 물어본 주제에서 답장
        await replyRanking(token, dest, n, [kstDate(0)], `오늘 부산 이슈 TOP ${n} — ${kstDate(0)} 현재`);
      }
    }
  } catch (e) { console.error(`명령 확인 실패(${offsetKey}):`, e.message); }
}

// ---- 스토리형 브리핑: 사건 단위 대표 헤드라인 + 전재수 섹션 ----
// 버튼 콜백: "sty:<날짜>|<대표헤드라인 앞부분>" → 그 사건 관련 기사 링크
function storyKeyboard(list, dateStr) {
  const rows = list.slice(0, 10).map((s, i) => {
    let cd = `sty:${dateStr}|${s.headline}`;
    while (Buffer.from(cd, "utf8").length > 60) cd = cd.slice(0, -1);
    return [{ text: `${i + 1}. ${String(s.headline).slice(0, 28)}…`, callback_data: cd }];
  });
  return rows.length ? { inline_keyboard: rows } : undefined;
}
async function sendStoryBrief(dest, dateStr, headerLabel) {
  const items = loadDays([dateStr]);
  if (!items.length) {
    await tg(BRIEF_TOKEN, "sendMessage", { ...dest, text: "해당 날짜의 아카이브가 없습니다." });
    return;
  }
  const list = topStories(items, 10);
  const msgs = formatStories(list, items.length, headerLabel);
  for (let i = 0; i < msgs.length; i++) {
    const body = { ...dest, text: msgs[i], parse_mode: "HTML", disable_web_page_preview: true };
    if (i === msgs.length - 1) {
      const kb = storyKeyboard(list, dateStr);
      if (kb) { body.reply_markup = kb; body.text += "\n\n👇 이슈를 누르면 관련 기사 링크가 옵니다"; }
    }
    await tg(BRIEF_TOKEN, "sendMessage", body);
    await new Promise(r => setTimeout(r, 300));
  }
  await sendJaesooSection(dest, dateStr, items);
}

// 전재수 시장 관련 별도 섹션 (연속성 브리핑·폴백 브리핑 공용)
async function sendJaesooSection(dest, dateStr, items) {
  const jjs = topStories(items, 5, { focus: "전재수" });
  if (!jjs.length) return;
  const lines = jjs.map((s, i) => `<b>${i + 1}. ${esc(String(s.headline).slice(0, 60))}</b>\n    📰 ${s.count}건`);
  const jeonSet = loadJeonUrls([kstDate(-2), kstDate(-1), kstDate(0)]);   // 색인 기준(발행일)과 아카이브 날짜의 경계 차이 흡수
  const cnt = items.filter(it => isJeon(it, jeonSet)).length;
  await tg(BRIEF_TOKEN, "sendMessage", {
    ...dest, parse_mode: "HTML", disable_web_page_preview: true,
    text: `🔎 <b>전재수 시장 관련</b> (어제 ${cnt}건)\n\n${lines.join("\n\n")}`,
    reply_markup: storyKeyboard(jjs, dateStr),
  });
}

// 연속성 브리핑 발송 (이슈 대장 기반) — 마지막 메시지에 이슈 버튼 부착
// 버튼은 led:<날짜>|<대장 인덱스> — 헤드라인 재검색(sty:)과 달리 1건짜리 이슈도 확실히 되찾는다
function ledgerKeyboard(buttons, dateStr) {
  // 버튼 라벨의 번호는 본문 번호(b.no)를 그대로 쓴다 — 순번을 다시 매기면 어긋난다
  const rows = buttons.map(b =>
    [{ text: `${b.no}. ${String(b.headline).slice(0, 28)}…`, callback_data: `led:${dateStr}|${b.idx}` }]);
  return rows.length ? { inline_keyboard: rows } : undefined;
}
async function sendContextBrief(dest, msgs, buttons, dateStr) {
  for (let i = 0; i < msgs.length; i++) {
    const body = { ...dest, text: msgs[i], parse_mode: "HTML", disable_web_page_preview: true };
    if (i === msgs.length - 1 && buttons.length) {
      const kb = ledgerKeyboard(buttons, dateStr);
      if (kb) { body.reply_markup = kb; body.text += "\n\n👇 이슈를 누르면 관련 기사 링크가 옵니다"; }
    }
    await tg(BRIEF_TOKEN, "sendMessage", body);
    await new Promise(r => setTimeout(r, 300));
  }
}

// ---- 인터뷰 재확인 대기열(2026-11-01): 본문 조회가 실패한 인터뷰 후보는 버리지 않고 10분 간격으로 최대 6번 다시 읽는다 ----
// 계기: JTBC 「[인터뷰] '부캉이' 힘입어 전재수…」(10/31 20:43)가 러너의 일시 조회 실패 한 번에 '인터뷰 아님'으로 빠짐.
function queueIvRetry(t, link, name) {
  state.ivRetry = (state.ivRetry || []).filter(x => x.link !== link).concat({ t, link, name, n: 0, last: Date.now() }).slice(-30);
}
async function maybeIvRetry() {
  const q = state.ivRetry || []; if (!q.length || !(TOPIC_GROUP && TOPICS["인터뷰"])) return;
  const keep = [];
  for (const x of q) {
    if (Date.now() - x.last < 10 * 60e3) { keep.push(x); continue; }
    let c = { ok: false, fetchFail: true }; try { c = await interviewCheck(x.link, x.name); } catch {}
    if (c.ok) {
      const ok = await sendCat("인터뷰", `${SPECIAL_EMOJI["인터뷰"]} <b>[인터뷰 · 재확인]</b> <b>${esc(x.t)}</b>\n<i>${esc(x.name)}</i>\n${x.link}`);
      console.log(`🎤 인터뷰 재확인 → ${ok ? "발송" : "발송 실패"}: ${x.t.slice(0, 40)}`);
      if (!ok) keep.push({ ...x, last: Date.now() });
    } else if (c.fetchFail && x.n + 1 < 6) keep.push({ ...x, n: x.n + 1, last: Date.now() });
    else console.log(`🎤 인터뷰 재확인 종료(${c.why || "조회 실패 6회"}): ${x.t.slice(0, 40)}`);
  }
  state.ivRetry = keep;
}

// ---- 인터뷰 소급(2026-10-06, 1회): 최근 14일 전재수 색인에서 제목에 '인터뷰'가 없는 시장 발언형 기사의 본문을 읽어 인터뷰면 인터뷰 방에 ----
// 제목 규칙만으로는 놓친 문답체 인터뷰(머니투데이·뉴시스 취임 100일, 노컷 라디오 전문)를 채운다. 실측 39건 조회 → 3건.
async function maybeInterviewBackfill() {
  const ivv = state.interviewBackfillVer || 0;
  if (ivv >= 6 || !(TOPIC_GROUP && TOPICS["인터뷰"])) return;
  const span = ivv === 0 ? 14 : ivv === 5 ? 5 : 3;   // 2차(10/8): 자사 방송 출연 기준 추가분만 최근 3일 / 3차(10/19): 문답 쌍 기준 추가분만 최근 3일
  state.interviewBackfillVer = 6;   // 4차(10/27): 물음표 문답(시사IN형) / 5차(11/1): 자사 서술형 인터뷰(뉴스1 초대석)·잘린 제목 — 각각 추가분만 최근 3일
  // 6차(11/22): 제목 조건 밖의 전재수 언급 기사 중 본문이 '자사 서술형 인터뷰'인 것(국민일보 11/19 「WDC 바통 넘겨받은 부산시…」) — 최근 5일
  const seenT = new Set(); const cands = [];
  for (const d of [...Array(span)].map((_, i) => kstDate(-i))) {
    const f = `archive/jeon/${d}.jsonl`;
    if (!existsSync(f)) continue;
    for (const l of readFileSync(f, "utf8").split("\n")) {
      if (!l) continue; let r; try { r = JSON.parse(l); } catch { continue; }
      const missed = ivv === 4 && /437\/0000518527/.test(r.link || "");   // 5차: 10/31 조회 실패로 빠진 JTBC [인터뷰] 1건(로그 확인분)만 제목 규칙 기사여도 포함
      if (ivv === 5) { if (RE_IV_TITLE.test(r.t) || specialKind({ t: r.t }) || !/n\.news\.naver\.com/.test(r.link || "")) continue; }   // 6차: 제목 조건 '밖'만
      else if (!missed && (!RE_IV_TITLE.test(r.t) || specialKind({ t: r.t }) || !/n\.news\.naver\.com/.test(r.link || ""))) continue;
      const k = r.t.replace(/\s/g, "").slice(0, 20); if (seenT.has(k)) continue; seenT.add(k);
      cands.push(r);
    }
  }
  let n = 0;
  for (const r of cands.sort((a, b) => new Date(a.pub) - new Date(b.pub))) {
    const { name } = pressInfo(r.url || r.link);
    if (ivv === 5) await new Promise(x => setTimeout(x, 400));   // 6차는 후보가 수백 건 — 천천히
    let chk = { ok: false }; try { chk = await interviewCheck(r.link, name); } catch {}
    if (ivv === 5 && !/자사 서술형/.test(chk.why || "")) continue;
    if (!chk.ok || (ivv === 1 && !/자사 방송/.test(chk.why)) || (ivv === 2 && !/문답 쌍/.test(chk.why)) || (ivv === 3 && !/물음표 문답/.test(chk.why)) || (ivv === 4 && !/자사 서술형/.test(chk.why) && !/437\/0000518527/.test(r.link || ""))) continue;   // 2차·3차는 그 회차의 새 기준으로 잡히는 것만

    const d = new Date(new Date(r.pub).getTime() + 9 * 3600e3).toISOString().slice(5, 10).replace("-", "/");
    if (!await sendCat("인터뷰", `${SPECIAL_EMOJI["인터뷰"]} <b>[인터뷰 · 소급 ${d}]</b> <b>${esc(r.t)}</b>\n<i>${esc(name)}</i>\n${r.link}`)) break;
    n++;
  }
  console.log(`🎤 인터뷰 소급: 후보 ${cands.length}건 조회 → ${n}건 발송`);
  saveState();
}

// ---- 리스크 방 소급: 최근 10일 아카이브의 리스크 보도를 사안별 대표 기사로 한 번만 ----
// riskVer 1 = 사법(10/4 최초), 2 = 시정 지적 확장분. 이미 보낸 갈래는 다시 보내지 않는다.
async function maybeRiskBackfill() {
  const ver = state.riskVer || (state.riskInit ? 1 : 0);
  if (ver >= 3 || !(TOPIC_GROUP && TOPICS["리스크"])) return;
  state.riskInit = true; state.riskVer = 3;
  const wantKinds = ver === 0 ? ["사법", "지적", "정치권"] : ver === 1 ? ["지적", "정치권"] : ["정치권"];
  const items = loadDays([...Array(10)].map((_, i) => kstDate(-i)))
    .filter(it => { const r = riskNews(it); return r && wantKinds.includes(r.kind) && specialKind(it) !== "기고" && !pollKind(it) && (r.kind === "정치권" || (!councilNews(it) && !partyChief(it))); })
    .sort((a, b) => new Date(a.pub) - new Date(b.pub));
  const kept = [];
  for (const it of items) {
    const toks = tokensOf(it.t);
    if (storyDup(toks, kept) || (!MAJOR.has(it.src) && kept.length && storyDup(toks, kept, 0.5))) continue;
    kept.push({ toks, it });
    if (kept.length >= 25) break;
  }
  for (const { it } of kept) {
    const r = riskNews(it);
    const d = new Date(new Date(it.pub).getTime() + 9 * 3600e3).toISOString().slice(5, 10).replace("-", "/");
    await sendCat("리스크", `⚠️ <b>[${r.label} · 소급 ${d}]</b> <b>${esc(it.t)}</b>\n<i>${esc(it.src)}</i>\n${it.url}\n\n…${esc(it.ctx || "")}…`);
  }
  console.log(`⚠️ 리스크 방 소급(${wantKinds.join("·")}): ${kept.length}건(후보 ${items.length}건)`);
  saveState();
}

// ---- 중요시책 키워드 주간 점검(2026-10-02, 10-04 고도화): 월요일 07:30 KST ----
// ① 현재 키워드별 적중 수 + 제목에 부산 맥락이 없는 비율(패턴이 너무 넓은지 신호) ② 4주간 0건인 키워드(정리 후보)
// ③ 시책어에 안 걸린 시정 기사의 빈출어를 '사안 단위'로 묶어 대표 제목과 함께 제시(낱말만 나열하면 같은 사건이 여러 줄로 쪼개진다).
const RE_BUSAN_T = /부산|전재수|가덕|북항|BPA|에어부산|생곡|동백전|부울경|PK|해운대|사직|시의회/;
const AGENDA_STOP = /^(부산시장|부산시|시장|시정|부산|추진|지원|확대|개최|사업|시민|지역|오늘|올해|이재명|대통령|정부|국회|의원|전재수|점검|방문|논의|협력|현안|대응|선정|수상|임명|민선|9기|민선9기|추석|연휴|기념식|행사|참석|강조|약속|발표|계획|예정|마련|강화|공약|국비|주민|청년|관광|안전|의혹|국힘|민주당|한동훈|개인|된다|직접|해명)$/;
function agendaCandidates(items, minN = 12) {
  const byTok = new Map();
  items.forEach((it, i) => { for (const x of new Set(tokensOf(it.t))) if (x.length >= 2 && !AGENDA_STOP.test(x) && !/^\d/.test(x)) { if (!byTok.has(x)) byTok.set(x, new Set()); byTok.get(x).add(i); } });
  const toks = [...byTok.entries()].filter(([, s]) => s.size >= minN).sort((a, b) => b[1].size - a[1].size);
  const groups = [];
  for (const [tok, set] of toks) {
    // 이미 있는 묶음과 기사 집합이 60% 이상 겹치면 같은 사안
    const g = groups.find(g => { let ov = 0; for (const i of set) if (g.set.has(i)) ov++; return ov / Math.min(set.size, g.set.size) >= 0.6; });
    if (g) { g.toks.push(tok); for (const i of set) g.set.add(i); } else groups.push({ toks: [tok], set: new Set(set) });
  }
  return groups.slice(0, 8).map(g => {
    const titles = [...g.set].map(i => items[i].t);
    const head = titles.sort((a, b) => g.toks.filter(t => b.includes(t)).length - g.toks.filter(t => a.includes(t)).length)[0];
    return { toks: g.toks.slice(0, 4), n: g.set.size, head };
  });
}
async function maybeAgendaReview(force = false) {
  const kst = new Date(Date.now() + 9 * 3600e3);
  const mins = kst.getUTCHours() * 60 + kst.getUTCMinutes();
  const today = kstDate(0);
  if (!force && (kst.getUTCDay() !== 1 || mins < 7 * 60 + 30 || mins >= 9 * 60 || state.agendaReviewFor === today)) return null;
  if (!force) state.agendaReviewFor = today;
  const days = [...Array(7)].map((_, i) => kstDate(-1 - i));
  const week = loadDays(days);
  const stat = {};
  for (const it of week) { const h = agendaHit(it.t); if (!h) continue; (stat[h] = stat[h] || { n: 0, nb: 0 }); stat[h].n++; if (!RE_BUSAN_T.test(it.t)) stat[h].nb++; }
  const month = loadDays([...Array(28)].map((_, i) => kstDate(-1 - i)));
  const alive = new Set(); for (const it of month) { const h = agendaHit(it.t); if (h) alive.add(h); }
  const stale = agendaTerms().map(t => t.name).filter(n => !alive.has(n));
  const civic = week.filter(it => /전재수|부산시장|부산시[,\s]/.test(it.t) && !agendaHit(it.t));
  const cands = agendaCandidates(civic);
  const cur = Object.entries(stat).sort((a, b) => b[1].n - a[1].n)
    .map(([k, v]) => `· ${esc(k)} ${v.n}건${v.n >= 8 && v.nb / v.n >= 0.5 ? ` ⚠ 제목에 부산 맥락 없음 ${Math.round(v.nb / v.n * 100)}%` : ""}`).join("\n") || "· (없음)";
  const text = [`🎯 <b>중요시책 키워드 주간 점검</b> (${days[6]}~${days[0]})`,
    `\n<b>① 현재 키워드 적중</b>\n${cur}`,
    stale.length ? `\n<b>② 4주간 0건(정리 후보)</b>: ${stale.map(esc).join(", ")}\n   빼려면 <code>시책 삭제 이름</code>` : "",
    `\n<b>③ 시책어에 안 걸린 시정 사안(후보, ${civic.length}건 중)</b>`,
    cands.length ? cands.map(c => `· <b>${esc(c.toks.join("·"))}</b> ${c.n}건 — ${esc(String(c.head).slice(0, 46))}`).join("\n") : "· (12건 이상 묶음 없음)",
    `\n넣기 전 확인: <code>시책 시험 패턴</code> → 넣기: <code>시책 추가 이름|패턴</code> · 전체: <code>시책 목록</code>`].filter(Boolean).join("\n");
  if (force) return text;
  const dest = (TOPIC_GROUP && TOPICS["중요시책"]) ? { chat_id: TOPIC_GROUP, message_thread_id: TOPICS["중요시책"] } : { chat_id: CHAT_IDS[0] };
  await tgSend({ ...dest, text: text.slice(0, 4090), parse_mode: "HTML", disable_web_page_preview: true }, "시책점검");
  console.log(`🎯 중요시책 주간 점검 발송: 후보 ${cands.length}묶음, 정리 후보 ${stale.length}개`);
  saveState();
  return text;
}

// ---- 석간 신문 모니터링(2026-10-12): 문화일보·내일신문 1면·사설 → 「조간/석간 신문」 방(키 "조간신문" 그대로) ----
// 13:00 KST부터 10분 간격(처음엔 14:30이었으나 10/12 실측 14:07에 이미 완결). 두 매체 모두(1면+사설) 갖춰지면 발송, 17:30이 넘으면 있는 만큼(빠진 매체 표기). 전 매체 0건(토·일·연휴)은 건너뜀.
let eveningLast = 0;
async function maybeEvening() {
  const kst = new Date(Date.now() + 9 * 3600e3);
  const mins = kst.getUTCHours() * 60 + kst.getUTCMinutes();
  const today = kstDate(0);
  if (mins < 13 * 60 || mins >= 18 * 60 + 30 || kst.getUTCDay() === 0 || kst.getUTCDay() === 6) return;   // 10/12 실측: 14:07에 두 매체 모두 올라와 있었음 → 13:00부터 확인
  if (state.eveningFor === today || Date.now() - eveningLast < 10 * 60e3) return;
  eveningLast = Date.now();
  const { text, results, published } = await buildEvening(today.replace(/-/g, ""));
  const missing = results.filter(r => !(r.top && r.editorials.length)).map(r => r.name);
  const deadline = mins >= 17 * 60 + 30;
  if (!published && deadline) { state.eveningFor = today; console.log("  석간: 오늘 자 지면 없음(휴간) — 건너뜀"); saveState(); return; }
  if (missing.length && !deadline) { console.log(`  석간: 미완결(${missing.join("·")}) — 10분 뒤 재확인`); return; }
  if (!published) return;
  state.eveningFor = today;
  const note = missing.length ? `\n\n⚠ 17:30까지 지면이 다 올라오지 않은 매체: ${missing.join(", ")}` : "";
  const dest = (TOPIC_GROUP && TOPICS["조간신문"]) ? { chat_id: TOPIC_GROUP, message_thread_id: TOPICS["조간신문"] } : { chat_id: CHAT_IDS[0] };
  await tgSend({ ...dest, text: (text + note).slice(0, 4090), parse_mode: "HTML", disable_web_page_preview: true }, "석간신문");
  console.log(`📰 석간 신문 모니터링 발송: ${published}개지`);
  saveState();
}

// ---- 전국 지면 전재수 언급 합본(2026-10-15): 조간 09:00~11:00(지면보기 있는 26개지 중 부산 2개지 제외), 석간 15:30~17:30(문화일보) ----
// 각각 하루 1회. 0건이면 보내지 않는다. 조회 실패 매체는 머리에 표기.
async function maybeNationalMentions() {
  const kst = new Date(Date.now() + 9 * 3600e3);
  const mins = kst.getUTCHours() * 60 + kst.getUTCMinutes();
  const today = kstDate(0);
  if (kst.getUTCDay() === 0) return;
  let slot = null;
  if (mins >= 9 * 60 && mins < 11 * 60 && state.natMentionFor !== today) slot = { key: "natMentionFor", papers: NATIONAL_PAPERS, label: "전국 조간 지면 전재수 언급" };
  else if (mins >= 15 * 60 + 30 && mins < 17 * 60 + 30 && state.natMentionEveFor !== today && kst.getUTCDay() !== 6) slot = { key: "natMentionEveFor", papers: EVENING_NATIONAL, label: "석간 지면 전재수 언급" };
  if (!slot) return;
  state[slot.key] = today;
  const ymd = today.replace(/-/g, "");
  const nat = await scanMentions(slot.papers, ymd, jeonArticleKeys([kstDate(0), kstDate(-1), kstDate(-2)]));
  const { byPaper, total, withEdition, failed } = nat;
  console.log(`★ ${slot.label}: ${total}건 (지면 있는 매체 ${withEdition}/${slot.papers.length}${failed.length ? ", 조회 실패 " + failed.join("·") : ""})`);
  if (total) {
    const { text } = buildMentionDigest(ymd, byPaper, slot.label);
    const note = failed.length ? `\n\n⚠ 조회 실패: ${failed.map(esc).join(", ")}` : "";
    const dest = (TOPIC_GROUP && TOPICS["부산지면"]) ? { chat_id: TOPIC_GROUP, message_thread_id: TOPICS["부산지면"] } : { chat_id: CHAT_IDS[0] };
    await tgSend({ ...dest, text: (text + note).slice(0, 4090), parse_mode: "HTML", disable_web_page_preview: true }, "전국지면합본");
  }
  saveState();
}

// ---- [단독] 논리 수집(2026-10-19, 1단계 규칙 기반·비용 0원): 2시간마다 전국 [단독] 전수 수집 → scoop/날짜.jsonl, 아침 07:40 전날치 요약을 「단독 논리」 방에 ----
let scoopLast = 0;
async function maybeScoop() {
  if (!NAVER_ID) return;
  if (Date.now() - scoopLast >= 2 * 3600e3) {
    scoopLast = Date.now();
    try { await runScoopPass({ naverH, state, pressInfo }); saveState(); } catch (e) { console.error("단독 수집 오류:", e.message); }
  }
  // (2026-10-23) 텔레그램 「단독 논리」 방은 사용자가 닫음 → 아침 요약 발송 중단. 수집(scoop/)만 계속하고,
  // 논리 장표는 노션 DB 「🧩 단독 논리 장표」로 옮겼다(로컬 예약작업이 매일 반영). 주제 키가 없으면 sendCat이 기본 방으로 새므로 발송 코드는 아예 두지 않는다.
}

// ---- 아침 부산 지면 전체(2026-10-01): 부산일보·국제신문 그날 지면을 면별 전체 목록으로 「부산 지면」 방에 ----
// 06:00 KST부터 10분 간격으로 매체별 확인 — 올라온 매체부터 바로 보낸다(확인되는 대로, 사용자 요청). 12:00까지.
// 휴간일(일요일 등)은 지면이 없어 자연히 안 나간다. state.editionFor = { 부산일보: "YYYY-MM-DD", 국제신문: ... }
let editionLast = 0;
// 전재수 색인(archive/jeon)의 네이버 링크에서 기사 키("082/0001234567")를 뽑는다 — 부산 지면에서 본문 언급 기사 강조용(2026-10-05)
function jeonArticleKeys(dates) {
  const keys = new Set();
  for (const d of dates) {
    const f = `archive/jeon/${d}.jsonl`;
    if (!existsSync(f)) continue;
    for (const l of readFileSync(f, "utf8").split("\n")) {
      if (!l) continue;
      try { const m = String(JSON.parse(l).link || "").match(/article\/(?:mnews\/)?(\d+\/\d+)/); if (m) keys.add(m[1]); } catch {}
    }
  }
  return keys;
}
async function maybeLocalEdition() {
  const kst = new Date(Date.now() + 9 * 3600e3);
  const mins = kst.getUTCHours() * 60 + kst.getUTCMinutes();
  const today = kstDate(0);
  if (mins < 6 * 60 || mins >= 12 * 60 || kst.getUTCDay() === 0) return;
  state.editionFor = state.editionFor || {};
  const allOut = LOCAL_PAPERS.every(p => state.editionFor[p.name] === today);
  if ((allOut && state.mentionDigestFor === today) || (!allOut && Date.now() - editionLast < 10 * 60e3)) return;   // 둘 다 나갔어도 합본이 안 나갔으면 내려간다(2026-10-16)
  editionLast = Date.now();
  for (const p of LOCAL_PAPERS) {
    if (state.editionFor[p.name] === today) continue;
    let r = null;
    try { r = await buildEditionMessages(p.code, p.name, today.replace(/-/g, ""), jeonArticleKeys([kstDate(0), kstDate(-1), kstDate(-2)])); } catch (e) { console.error(`부산 지면(${p.name}) 오류:`, e.message); continue; }
    if (!r) continue;
    const dest = (TOPIC_GROUP && TOPICS["부산지면"]) ? { chat_id: TOPIC_GROUP, message_thread_id: TOPICS["부산지면"] } : { chat_id: CHAT_IDS[0] };
    let ok = true;
    for (const m of r.msgs) { if (!await tgSend({ ...dest, text: m, parse_mode: "HTML", disable_web_page_preview: true }, "부산지면")) { ok = false; break; } }
    if (!ok) { console.error(`부산 지면(${p.name}) 전송 실패 — 다음 확인 때 재시도`); continue; }
    state.editionFor[p.name] = today;
    state.editionMentions = { [today]: { ...((state.editionMentions || {})[today] || {}), [p.name]: r.picked || [] } };   // 오늘 것만 보관
    console.log(`📰 부산 지면 발송: ${p.name} ${r.pages}면 ${r.total}건(${r.msgs.length}장), 전재수 언급 ${r.mentions}건`);
    saveState();
  }
  // 두 매체가 다 나간 뒤 전재수 언급 합본 1장(2026-10-14). 둘 다 0건이면 보내지 않는다.
  if (LOCAL_PAPERS.every(p => state.editionFor[p.name] === today) && state.mentionDigestFor !== today) {
    state.mentionDigestFor = today;
    const byPaper = {}; for (const p of LOCAL_PAPERS) byPaper[p.name] = ((state.editionMentions || {})[today] || {})[p.name] || [];
    const { text, total } = buildMentionDigest(today.replace(/-/g, ""), byPaper);
    if (total) {
      const dest = (TOPIC_GROUP && TOPICS["부산지면"]) ? { chat_id: TOPIC_GROUP, message_thread_id: TOPICS["부산지면"] } : { chat_id: CHAT_IDS[0] };
      await tgSend({ ...dest, text: text.slice(0, 4090), parse_mode: "HTML", disable_web_page_preview: true }, "부산지면합본");
      console.log(`★ 전재수 언급 합본 발송: ${total}건`);
    } else {
      const dest = (TOPIC_GROUP && TOPICS["부산지면"]) ? { chat_id: TOPIC_GROUP, message_thread_id: TOPICS["부산지면"] } : { chat_id: CHAT_IDS[0] };
      const dow = ["일", "월", "화", "수", "목", "금", "토"][new Date(today + "T12:00:00+09:00").getDay()];
      await tgSend({ ...dest, text: `★ <b>${today.slice(5, 7)}월 ${today.slice(8, 10)}일(${dow}) 전재수 언급 지면 기사</b> — 부산일보·국제신문 오늘 자 언급 없음`, parse_mode: "HTML", disable_web_page_preview: true }, "부산지면합본");
      console.log("  전재수 언급 합본: 0건 — '언급 없음' 한 줄 발송");
    }
    saveState();
  }
}

// ---- 아침 8시 조간 신문 모니터링: 중앙 6개지 + 부산 2개지의 1면 머리기사·사설 제목 (2026-09-29) ----
// 07:50 KST부터 10분 간격 확인. **8개지 전부(1면 + 사설)가 올라와야 발송** — 늦더라도 한 번에 완결해서 보낸다
// (2026-09-29 사용자 원칙). 일부 매체가 그날 휴간·누락일 수 있어 11:00을 최종 시한으로 두고, 그때는 있는 만큼 보내되
// 빠진 매체를 머리에 밝힌다. 전 매체 0건(일요일·연휴 휴간)은 조용히 건너뜀.
let frontLast = 0;
async function maybeFrontpage() {
  const kst = new Date(Date.now() + 9 * 3600e3);
  const mins = kst.getUTCHours() * 60 + kst.getUTCMinutes();
  const today = kstDate(0);
  if (mins < 7 * 60 + 50 || mins >= 11 * 60 + 30) return;
  if (state.frontFor === today || Date.now() - frontLast < 10 * 60e3) return;
  frontLast = Date.now();
  const { text, results, published } = await buildFrontpage(today.replace(/-/g, ""));
  const saturday = kst.getUTCDay() === 6;
  const NO_SAT = new Set(["한겨레", "경향신문", "부산일보", "국제신문"]);   // 토요일판이 네이버 지면보기에 없는 매체(2026-10-17 실측). 중앙일보는 자사 보강(fetchJoongangWeekend)으로 받는다
  const absentAll = results.filter(r => !(r.top && r.editorials.length)).map(r => r.name);
  const noSat = saturday ? absentAll.filter(n => NO_SAT.has(n)) : [];
  const missing = absentAll.filter(n => !noSat.includes(n));   // 토요일엔 토요일판 없는 매체를 기다리지 않는다
  const deadline = mins >= 11 * 60;
  const sunday = kst.getUTCDay() === 0;
  if (!published && (sunday || deadline)) { state.frontFor = today; console.log("  조간: 오늘 자 지면 없음(휴간일) — 건너뜀"); saveState(); return; }
  if (missing.length && !deadline) { console.log(`  조간: 미완결(${missing.join("·")}) — 10분 뒤 재확인`); return; }
  state.frontFor = today;
  // (12/11 사용자) 중앙지와 부산 지역지를 한 장에 묶어 보낸다. 텔레그램 한도 4096자는 링크 태그를 뺀 '보이는 글자' 기준이라
  //   (12/11 자: 보이는 글자 1,800 / HTML 4,529) 한 장에 들어간다. 그전엔 HTML 길이로 보고 두 장으로 나눴다.
  //   보이는 글자가 3,900을 넘거나 한 장 발송이 거절되면 예전처럼 중앙지 / 부산 지역지 두 장으로 나눠 보낸다.
  //   HTML을 글자 수로 자르지 않는다(태그 중간이 잘리면 통째로 거절된다).
  const [a, b] = text.split("━━ 부산 지역지 ━━");
  const note = (missing.length ? `\n\n⚠ 11시까지 지면이 다 올라오지 않은 매체: ${missing.join(", ")}` : "") + (noSat.length ? `\n\nℹ 토요일판 없음(네이버 지면보기 기준): ${noSat.join(", ")}` : "");
  const dest = (TOPIC_GROUP && TOPICS["조간신문"]) ? { chat_id: TOPIC_GROUP, message_thread_id: TOPICS["조간신문"] } : { chat_id: CHAT_IDS[0] };
  const sendPart = async part => { try { return await tgSend({ ...dest, text: part, parse_mode: "HTML", disable_web_page_preview: true }, "조간신문"); } catch (e) { console.error("조간 전송 오류:", e.message); return false; } };
  const one = text.trim() + note;
  const fits = one.replace(/<[^>]+>/g, "").length <= 3900;
  if (!(fits && await sendPart(one))) {
    if (fits) console.log("  조간: 한 장 발송 거절 — 두 장으로 나눠 보냄");
    for (const part of [a.trim() + note, b ? "📰 <b>부산 지역지 1면·사설</b>" + b : ""].filter(Boolean)) await sendPart(part);
  }
  console.log(`📰 조간 신문 모니터링 발송: ${published}개지`);
  saveState();
}

// ---- 아침 7시(KST = 22:00 UTC) 전날 TOP 10 브리핑 → 브리핑 전용 봇 ----
async function maybeMorningBrief() {
  const now = new Date();
  const utcMins = now.getUTCHours() * 60 + now.getUTCMinutes();
  const today = kstDate(0);
  // BRIEF_NOW=1 이면 시간대 무시하고 1회 발송 — 러너 장애로 7시대를 놓쳤을 때 수동 복구용
  const force = process.env.BRIEF_NOW === "1";
  if (!force && (utcMins < 22 * 60 || utcMins >= 23 * 60)) return;       // 22:00~22:59 UTC = 아침 7시대 KST
  if (state.briefedFor === today) return;                                // 이미 보냈으면 강제여도 재발송 안 함
  state.briefedFor = today;
  saveState();
  const yesterday = kstDate(-1);
  const d = new Date(today + "T12:00:00Z");
  const days = ["일","월","화","수","목","금","토"];
  const header = `${today.slice(5).replace("-", "/")}(${days[d.getUTCDay()]}) 아침 브리핑 — 어제 부산 이슈 흐름`;
  const items = loadDays([yesterday]);
  // 이슈 대장 갱신(하루 1회, briefedFor 가드가 중복 방지) → 연속성 브리핑. 실패 시 기존 스토리 브리핑으로 폴백.
  let ctx = null;
  try {
    const ledger = loadLedger();
    updateLedger(ledger, yesterday, items);
    saveLedger(ledger);
    ctx = composeContextBrief(ledger, yesterday, items.length, header);
  } catch (e) { console.error("이슈 대장 갱신 실패 — 스토리 브리핑으로 폴백:", e.message); }
  for (const dest of destsFor("브리핑")) {
    if (ctx && ctx.msgs.length) {
      await sendContextBrief(dest, ctx.msgs, ctx.buttons, yesterday);
      await sendJaesooSection(dest, yesterday, items);
    } else {
      await sendStoryBrief(dest, yesterday, `☀️ ${header}`);
    }
  }
  console.log("☀️ 아침 브리핑 발송 완료 (연속성 브리핑)");
  // 일요일 아침엔 주간 누적 리포트도 함께 (직전 한 주: 지난 일~토)
  if (d.getUTCDay() === 0) await sendWeeklyReport();
}

// ---- 전재수 언급 색인 (모집단은 그대로, 꼬리표만) ----
// 문제(2026-08-23 실측): 수집 기사 486건 중 212건(36%)이 전재수를 본문 깊숙이 언급해 요약문(200자)엔 없어서 집계에서 빠졌다.
// 해법: 10분마다 네이버에 '전재수'를 직접 검색(본문 색인)해 URL을 archive/jeon/YYYY-MM-DD.jsonl 에 쌓고,
//       집계 시 "제목·요약에 전재수 OR 색인에 URL"을 언급으로 본다. 총 건수(모집단)는 변하지 않는다.
// 첫 실행은 1,000건 한도까지 거슬러 올라가 지난 열흘치를 채운다(state.jeonInit).
const JEON_INTERVAL_MS = 10 * 60e3;
// (12/30) 네이버 새 조건(2027-01-25 16시~, 관련도순 20건씩·최대 200건) 대비. 실측(jeon-probe, 12/30): 「전재수」 200건은 최근 48시간 기사의 39%,
//   「전재수 부산」 200건은 84%, 여러 검색어를 합치면 90%. 그래서 새 조건에서는 검색어 여러 개를 200건씩 훑고, 받은 기사를 보도 시각으로 거른다.
//   호출: 검색어 2개 × 10회 = 20회/번, 20분마다 = 하루 1,440회.
const JEON_NEW_Q = (process.env.JEON_NEW_Q || "전재수 부산|전재수").split("|").map(x => x.trim()).filter(Boolean);
// (12/30) 돌림 검색어 — 위 두 개가 놓치는 기사를 메운다. 한 번에 하나씩 차례로 200건을 훑어 약 3시간에 한 바퀴. 기사는 48시간 안에 한 번만 잡히면 된다.
//   호출: 10회/번 × 72번 = 하루 720회(고정 검색어와 합쳐 2,160회, 다른 검색까지 약 3,400회 — 하루 정지선 4,000회 안).
const JEON_NEW_WIDE = (process.env.JEON_NEW_WIDE || "전재수 부산시|전재수 시장은|전재수 북항|전재수 해양수도|전재수 국민의힘|전재수 민주당|전재수 대통령|전재수 시의회|전재수 산업은행").split("|").map(x => x.trim()).filter(Boolean);
const JEON_NEW_INTERVAL_MS = Number(process.env.JEON_NEW_INTERVAL_MIN || 20) * 60e3;
const JEON_SEND_MAX_AGE_MS = 48 * 3600e3;     // 이보다 오래된 기사는 방에 보내지 않고 기록만(늦게 잡힌 옛 기사가 새 기사처럼 올라오지 않게)
const JEON_ARCHIVE_MAX_AGE_MS = 7 * 86400e3;  // 이보다 오래된 기사는 기록도 하지 않는다(관련도순에 섞여 오는 옛 기사 — 이미 기록돼 있을 것이고, 장부 밖이면 중복으로 쌓인다)
const normUrl = u => String(u || "").replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/#.*$/, "").replace(/\/$/, "");
const jeonSeen = new Set(state.jeonSeen || []);
let jeonLast = state.jeonLast || 0;
// (12/30) 「전재수 언론보도」 방 — 네이버가 기사 본문에서 「전재수」를 찾아 준 기사를 전부 올린다(제목에 이름이 없어도 잡힌다).
//   10분마다 새로 색인된 기사를 한 건씩 보낸다(12/30 사용자 요청으로 묶음 → 건별, 본문 발췌 포함). 전송에 실패한 묶음은 대기열에 남아 다음 회차에 다시 간다.
//   방 번호: TG_TOPICS/TG_TOPICS_OVERRIDE의 "전재수보도". 없으면 봇이 주제를 한 번 만들고 번호를 state.topicAuto에 적어 둔다.
const JEON_ROOM = "전재수보도";
// (12/30) 통합 그룹과 별개의 방(채널·그룹)으로 보내려면 저장소 변수 JEON_CHAT에 그 방의 주소(@이름 또는 -100…번호)를 적는다. 적혀 있으면 통합 그룹 안에 주제를 만들지 않는다.
const JEON_CHAT = (process.env.JEON_CHAT || "").trim();
async function jeonRoomId() {
  if (JEON_CHAT) return -1;
  if (!TOPIC_GROUP) return 0;
  if (TOPICS[JEON_ROOM]) return TOPICS[JEON_ROOM];
  state.topicAuto = state.topicAuto || {};
  if (state.topicAuto[JEON_ROOM]) return (TOPICS[JEON_ROOM] = state.topicAuto[JEON_ROOM]);
  if (Date.now() - (state.topicAuto._tried || 0) < 6 * 3600e3) return 0;   // 만들기 실패 시 6시간 뒤 다시
  state.topicAuto._tried = Date.now();
  const j = await (await fetch(`https://api.telegram.org/bot${TG_BOT_TOKEN}/createForumTopic`, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: TOPIC_GROUP, name: "전재수 언론보도 (네이버 본문 기준)" }) })).json();
  if (!j.ok) { console.error("전재수 언론보도 방 만들기 실패:", JSON.stringify(j).slice(0, 160)); saveState(); return 0; }
  state.topicAuto[JEON_ROOM] = TOPICS[JEON_ROOM] = j.result.message_thread_id;
  saveState();
  console.log(`전재수 언론보도 방을 만들었습니다 — 주제 번호 ${TOPICS[JEON_ROOM]}`);
  return TOPICS[JEON_ROOM];
}
async function flushJeonRoom() {
  if (!(state.jeonQ || []).length) return;
  if (!await jeonRoomId()) return;
  let sentN = 0;
  // (12/30) 통합 모니터링 방과 같은 꼴로 한 건씩 — [매체] 제목 / 링크 / 네이버가 돌려준 본문 발췌(전재수가 나오는 대목, 이름은 굵게).
  while (state.jeonQ.length) {
    const part = state.jeonQ.slice(0, 1), x = part[0];
    // (1/1) 네이버 발췌가 「…올해 초매식에서는, 전재수...」처럼 이름 바로 뒤에서 잘리면 맥락을 알 수 없다 → 그럴 때만 언론사 원문에서 그 문장부터 가져온다(jeon-ctx.mjs).
    //   수집을 막아 둔 언론사·읽기 실패는 네이버 발췌 그대로. 한 번 시도한 결과는 대기열에 적어 두어 전송 재시도 때 다시 받지 않는다.
    if (x.o && x.d2 === undefined) { x.d2 = await betterContext(x.o, x.d); if (x.d2) console.log(`  🧭 발췌 보강(원문): ${String(x.t).slice(0, 30)}`); }
    const ctx = esc(String(x.d2 || x.d || "").slice(0, 300)).replace(/전재수/g, "<b>전재수</b>");
    const text = `<b>[${esc(x.n)}] ${esc(x.t)}</b>${x.more ? ` <i>(같은 내용 사진·기사 외 ${x.more}건)</i>` : ""}\n\n` + (ctx ? `${ctx}\n` : "") + x.l;   // 제목 굵게 → 본문 발췌(이름 굵게) → 링크(미리보기 카드)
    const dest = JEON_CHAT ? { chat_id: JEON_CHAT } : { chat_id: TOPIC_GROUP, message_thread_id: TOPICS[JEON_ROOM] };
    if (!await tgSend({ ...dest, text, parse_mode: "HTML" }, JEON_ROOM)) break;
    state.jeonQ = state.jeonQ.slice(part.length); sentN += part.length;
  }
  if (sentN) console.log(`  🧭 전재수 언론보도 방 +${sentN}건${state.jeonQ.length ? ` (대기 ${state.jeonQ.length})` : ""}`);
}
async function runJeonIndex() {
  const isNew = naverMode() === "new";
  if (Date.now() - jeonLast < (isNew ? JEON_NEW_INTERVAL_MS : JEON_INTERVAL_MS)) return;
  jeonLast = Date.now();
  state.jeonQ = state.jeonQ || [];
  // 옛 조건: 「전재수」 최신순 100건(첫 적재 때만 1,000건). 새 조건: 검색어마다 관련도순 200건.
  const wide = isNew && JEON_NEW_WIDE.length ? JEON_NEW_WIDE[(state.jeonWideI || 0) % JEON_NEW_WIDE.length] : "";
  if (wide) state.jeonWideI = ((state.jeonWideI || 0) + 1) % JEON_NEW_WIDE.length;
  const jobs = isNew ? [...JEON_NEW_Q, wide].filter(Boolean).map(q => ({ q, offset: 0, want: 200 }))
    : (state.jeonInit ? [1] : [1, 101, 201, 301, 401, 501, 601, 701, 801, 901]).map(start => ({ q: "전재수", offset: start - 1, want: 100 }));
  let added = 0, tooOld = 0, lateOnly = 0; const fresh = [];
  for (const job of jobs) {
    const res = await naverNews(naverH, job.q, { offset: job.offset, newWant: job.want });
    if (!res.ok) { if (!res.skipped) console.error("전재수 색인 검색 실패:", job.q, res.status, res.why || ""); if (isNew && res.items.length) { /* 받은 데까지는 쓴다 */ } else break; }
    const j = { items: res.items };
    if (!res.items.length) { if (isNew) continue; break; }
    for (const it of j.items || []) {
      const url = it.originallink || it.link, k = normUrl(url);
      if (!k || jeonSeen.has(k)) continue;
      jeonSeen.add(k);
      // 동명이인 제외: 전재수 옥천군의원(2026-09-15 실측 3건) — 시장 언급 집계에 섞이지 않게
      if (/옥천/.test(strip(it.title) + " " + strip(it.description || ""))) continue;
      const pubMs = new Date(it.pubDate).getTime(), age = Date.now() - pubMs;
      if (isNew && !(age < JEON_ARCHIVE_MAX_AGE_MS)) { tooOld++; continue; }   // 관련도순에 섞여 온 옛 기사(날짜를 못 읽은 것 포함)
      const day = new Date(pubMs + 9 * 3600e3).toISOString().slice(0, 10);
      try {
        mkdirSync("archive/jeon", { recursive: true });
        appendFileSync(`archive/jeon/${day}.jsonl`, JSON.stringify({ url, link: it.link, t: strip(it.title), pub: it.pubDate }) + "\n");
        added++;
        if (state.jeonInit) { if (isNew && age > JEON_SEND_MAX_AGE_MS) lateOnly++; else fresh.push(it); }
      } catch (e) { console.error("전재수 색인 기록 실패:", e.message); }
    }
    if (isNew) { await new Promise(r => setTimeout(r, 150)); continue; }
    if ((j.items || []).length < 100) break;
    await new Promise(r => setTimeout(r, 150));
  }
  if (isNew) fresh.sort((a, b) => new Date(a.pubDate) - new Date(b.pubDate));   // 새 조건은 순서가 뒤섞여 온다 — 보도 시각이 이른 것부터 보낸다
  if (isNew && (tooOld || lateOnly)) console.log(`  전재수 색인(새 조건): 옛 기사 ${tooOld}건 건너뜀 · 48시간 넘어 기록만 ${lateOnly}건`);
  if (state.jeonInit && fresh.length) {
    // (1/2) 같은 매체가 같은 때 낸 같은 내용(사진 기사 묶음)은 한 건만 방에 보낸다 — 기록에는 위에서 이미 전부 남겼다.
    const col = collapseSameShots(fresh.map(it => ({ t: strip(it.title), n: pressInfo(it.originallink || it.link).name, l: it.link || it.originallink, o: it.originallink || "", p: it.pubDate, d: strip(it.description || "") })), state.jeonRecent);
    state.jeonRecent = col.recent;
    if (col.dropped.length) console.log(`  전재수 언론보도 방: 같은 내용 묶음 ${col.dropped.length}건 접음 — ${col.dropped.slice(0, 3).map(x => `[${x.n}] ${String(x.t).slice(0, 18)}`).join(" / ")}`);
    state.jeonQ = [...(state.jeonQ || []), ...col.keep].slice(-300);
  }
  try { await flushJeonRoom(); } catch (e) { console.error("전재수 언론보도 방 오류:", e.message); }
  if (!state.jeonInit) { state.jeonInit = true; console.log(`전재수 색인 초기 적재: ${added}건`); }
  else if (added) console.log(`  전재수 색인 +${added}`);
  // (11/22) 제목으로는 알 수 없는 인터뷰: 새로 색인된 기사 중 제목 조건 밖의 것을 본문으로 판별해, '자사 서술형 인터뷰'만 인터뷰 방으로.
  //   사례: 국민일보 「WDC 바통 넘겨받은 부산시, 해양수도에 디자인 더한다」(11/19) — 기사 안에 "전재수 부산시장 인터뷰" 꼭지.
  //   문답 줄 수 같은 다른 근거는 제목 조건 없이 쓰면 일정표·분석 기사가 걸린다(저장본 실측: 제목 조건 밖 40건 중 38건 오탐) → 쓰지 않는다.
  if (fresh.length && TOPIC_GROUP && TOPICS["인터뷰"]) {
    for (const it of fresh.slice(0, 25)) {
      const title = strip(it.title);
      if (RE_IV_TITLE.test(title) || specialKind({ t: title }) || !/n\.news\.naver\.com/.test(it.link || "")) continue;   // 제목 조건에 드는 기사는 본 흐름이 맡는다
      if ((state.ivSent || []).some(u => u.split("?")[0] === String(it.link).split("?")[0])) continue;
      const { name } = pressInfo(it.originallink || it.link);
      let c = { ok: false }; try { c = await interviewCheck(it.link, name); } catch {}
      if (c.ok && /자사 서술형/.test(c.why)) {
        const ok = await sendCat("인터뷰", `${SPECIAL_EMOJI["인터뷰"]} <b>[인터뷰 · 본문 판별]</b> <b>${esc(title)}</b>\n<i>${esc(name)}</i>\n${it.link}`);
        console.log(`🎤 색인 본문 판별 인터뷰 → ${ok ? "발송" : "발송 실패"}: ${title.slice(0, 40)} (${c.why})`);
      }
      await new Promise(r => setTimeout(r, 300));
    }
  }
}
// 해당 날짜들의 전재수 URL 집합
function loadJeonUrls(dates) {
  const s = new Set();
  for (const d of dates) {
    const f = `archive/jeon/${d}.jsonl`;
    if (!existsSync(f)) continue;
    for (const line of readFileSync(f, "utf8").split("\n")) { if (!line.trim()) continue; try { const r = JSON.parse(line); s.add(normUrl(r.url)); if (r.link) s.add(normUrl(r.link)); } catch {} }
  }
  return s;
}
// 기사가 전재수 언급인가: 제목·요약에 이름 OR 색인에 URL  (jeonSet은 loadJeonUrls(해당 날짜들))
const isJeon = (it, jeonSet) => /전재수/.test(`${it.t || ""} ${it.ctx || ""}`) || (jeonSet && (jeonSet.has(normUrl(it.url)) || jeonSet.has(normUrl(it.nlink))));

// ---- 주간 누적 리포트 (직전 한 주 일~토, 일요일 아침 브리핑에 동봉) ----
async function sendWeeklyReport() {
  const dates = Array.from({ length: 7 }, (_, i) => kstDate(-1 - i)).reverse();  // 지난 일요일 ~ 어제(토)
  const items = loadDays(dates);
  if (!items.length) return;
  const wk = ["일","월","화","수","목","금","토"];
  // 전재수 언급 = 제목·요약에 이름 OR 전재수 색인(archive/jeon)에 URL — 모집단은 그대로, 본문 깊숙한 언급까지 집계
  const jeonSet = loadJeonUrls(dates);
  const mentions = arr => arr.filter(it => isJeon(it, jeonSet)).length;
  const perDay = dates.map(dt => {
    const day = loadDays([dt]), wd = wk[new Date(dt + "T12:00:00Z").getUTCDay()];
    return `· ${dt.slice(5)}(${wd}) ${day.length.toLocaleString()}건 (전재수 언급 ${mentions(day).toLocaleString()}건)`;
  });
  const list = topIssues(items, 20);
  const head = `📚 <b>주간 누적 리포트</b>\n<b>${dates[0].replace(/-/g, ".")}(일) ~ ${dates[dates.length-1].replace(/-/g, ".")}(토)</b>\n총 <b>${items.length.toLocaleString()}건</b> (전재수 언급 총 <b>${mentions(items).toLocaleString()}건</b>)\n\n<b>[일자별]</b>\n${perDay.join("\n")}`;
  // 키워드 아래에 대표 기사·매체를 함께 (formatRanking이 맥락 줄까지 만들어 준다)
  const rankMsgs = formatRanking(list, items.length, 20, `주간 이슈 TOP 20`);
  for (const dest of destsFor("브리핑")) {
    await tg(BRIEF_TOKEN, "sendMessage", { ...dest, text: head, parse_mode: "HTML", disable_web_page_preview: true });
    for (const m of rankMsgs) {
      await tg(BRIEF_TOKEN, "sendMessage", { ...dest, text: m, parse_mode: "HTML", disable_web_page_preview: true });
      await new Promise(r => setTimeout(r, 400));
    }
  }
  console.log("📚 주간 누적 리포트 발송 완료");
}

// ---- 밤 10시 1분(KST=13:01 UTC) 정리보고 트리거 ----
// GitHub 크론이 이 계정에서 발화하지 않는 문제 대응: 상시 도는 이 루프가 시계를 보고 직접 깨운다.
// nightly.yml 쪽 가드가 당일 중복 실행을 걸러주므로 여러 번 쏘여도 안전.
let nightlyFired = false;
async function maybeTriggerNightly() {
  if (nightlyFired || !process.env.GH_TOKEN || !process.env.REPO) return;
  const now = new Date();
  const mins = now.getUTCHours() * 60 + now.getUTCMinutes();      // UTC 기준
  if (mins >= 13 * 60 + 1 && mins < 14 * 60) {                    // 13:01 ~ 13:59 UTC = 22:01 ~ 22:59 KST
    nightlyFired = true;
    try {
      const { execSync } = await import("node:child_process");
      execSync(`gh workflow run nightly.yml -R ${process.env.REPO} -f auto=true`, { stdio: "inherit" });
      console.log("🌙 밤10시 정리보고 트리거 완료");
    } catch (e) { console.error("nightly 트리거 실패:", e.message); }
  }
}

// ---- 실행: 단발 또는 반복 모드 ----
// POLL_INTERVAL_SEC(기본 0=1회 실행), POLL_DURATION_MIN(반복 총 시간)
const intervalSec = Number(process.env.POLL_INTERVAL_SEC || 0);
const durationMin = Number(process.env.POLL_DURATION_MIN || 0);
if (intervalSec > 0 && durationMin > 0) {
  const until = Date.now() + durationMin * 60 * 1000;
  console.log(`반복 모드: ${intervalSec}초 간격, ${durationMin}분간`);
  let lastOrdCheck = 0, lastEdCheck = 0, cityRetryAt = 0;
  // (12/31) 시청 입법예고 확인 — 깃허브(해외)에서 시청 사이트 접속이 자주 끊긴다(12/27~30 실측: 대부분 fetch failed, 12/30 공고 2건이 하루 넘게 밀림).
  //   실패하면 30분이 아니라 10분 뒤에 다시 해서 접속이 되는 틈을 잡고, 6시간 내리 실패하면 그 방에 경보를 한 번 낸다(그전엔 경보가 없어 조용히 밀렸다).
  const tryCityLaw = async () => {
    if (!(TOPIC_GROUP && TOPICS["시청입법예고"])) return;
    // (12/31) 먼저 이 PC가 받아 올려 둔 카드부터 — 회차가 시작할 때 받은 파일은 한 시간 전 것이라 저장소에서 지금 것을 직접 읽는다.
    let localFresh = false;
    try {
      const br = process.env.GITHUB_REF_NAME || "main";
      const { execSync } = await import("node:child_process");
      execSync(`git fetch -q --depth=1 origin ${br}`, { stdio: "pipe", timeout: 60000 });
      const feed = JSON.parse(execSync("git show FETCH_HEAD:citylaw-local.json", { stdio: "pipe", timeout: 30000 }).toString());
      localFresh = Date.now() - Date.parse(feed.fetchedAt || 0) < 3 * 3600e3;
      const n = await sendCityLawLocal(state, sendCityLaw, feed);
      if (n) saveState();
    } catch (e) { if (!/exists on disk|does not exist|not in 'FETCH_HEAD'/i.test(String(e.stderr || e.message))) console.error("시청 입법예고(이 PC 카드) 읽기 실패:", String(e.stderr || e.message).slice(0, 120)); }
    try {
      await checkCityLaw(state, sendCityLaw);
      if (state.cityFailSince) console.log(`🏢 시청 입법예고 접속 복구 (${Math.round((Date.now() - state.cityFailSince) / 60000)}분 만)`);
      state.cityFailSince = 0; state.cityFailWarned = false; cityRetryAt = 0;
    } catch (e) {
      console.error("시청 입법예고 확인 실패:", e.message);
      state.cityFailSince = state.cityFailSince || Date.now(); cityRetryAt = Date.now() + 10 * 60 * 1000;
      // 이 PC가 최근 3시간 안에 게시판을 확인해 올렸으면 경보를 내지 않는다(그쪽 통로로 공고가 올라오고 있다).
      if (!localFresh && !state.cityFailWarned && Date.now() - state.cityFailSince > 6 * 3600e3) {
        state.cityFailWarned = true;
        try { await sendCityLaw(`⚠️ <b>[시청 입법예고 경보]</b>\n부산시청 누리집 접속이 6시간째 실패하고 있습니다. 복구되면 밀린 공고를 오래된 순서로 이어 올립니다. 급하면 게시판을 직접 확인하세요.\nhttps://www.busan.go.kr/igosi?conGosiGbn=P`); } catch {}
      }
    }
  };
  while (Date.now() < until) {
    try { await runOnce(); } catch (e) { console.error("폴링 오류:", e.message); }
    try { await checkSurge(); } catch (e) { console.error("급증 감지 오류:", e.message); }
    try { await runJeonIndex(); } catch (e) { console.error("전재수 색인 오류:", e.message); }
    // 신문 사설 확인 (55분 간격 — 다음날 지면 사설이 저녁부터 올라옴)
    if (Date.now() - lastEdCheck > 55 * 60 * 1000) {
      lastEdCheck = Date.now();
      try {
        const n = await checkEditorials(state, text => sendCat("사설", text));
        if (n) console.log(`✍️ 사설 ${n}건 발송`);
        saveState();
      } catch (e) { console.error("사설 확인 오류:", e.message); }
    }
    await maybeTriggerNightly();
    await maybeMorningBrief();
    try { await maybeFrontpage(); } catch (e) { console.error("조간 모니터링 오류:", e.message); }
    try { await maybeLocalEdition(); } catch (e) { console.error("부산 지면 오류:", e.message); }
    try { await maybeEvening(); } catch (e) { console.error("석간 모니터링 오류:", e.message); }
    try { await maybeNationalMentions(); } catch (e) { console.error("전국 지면 언급 오류:", e.message); }
    try { await maybeScoop(); } catch (e) { console.error("단독 논리 오류:", e.message); }
    try { await maybeAgendaReview(); } catch (e) { console.error("시책 점검 오류:", e.message); }
    try { await maybeRiskBackfill(); } catch (e) { console.error("리스크 소급 오류:", e.message); }
    try { await maybeInterviewBackfill(); } catch (e) { console.error("인터뷰 소급 오류:", e.message); }
    try { await maybeIvRetry(); } catch (e) { console.error("인터뷰 재확인 오류:", e.message); }
    // 부산시의회 의정 체크 — 2026-09-19 클라우드 복귀(러너에서 200 응답 확인, 그전엔 해외 IP 차단으로 로컬 PC 전담).
    // 30분 간격·24시간. 차단이 재발하면 조용히 멈추므로 6시간 연속 실패 시 입법예고 방에 경보 1회.
    if (Date.now() - lastOrdCheck > 30 * 60 * 1000) {
      lastOrdCheck = Date.now();
      try {
        const ok = await checkOrdinances(state, sendLaw, sendBill);
        if (ok) { state.ordFailSince = 0; state.ordFailWarned = false; }
        else {
          state.ordFailSince = state.ordFailSince || Date.now();
          if (!state.ordFailWarned && Date.now() - state.ordFailSince > 6 * 3600e3) {
            state.ordFailWarned = true;
            await sendLaw(`⚠️ <b>[의정 모니터링 경보]</b>\n부산시의회 서버 접속이 6시간째 실패하고 있습니다(해외 IP 차단 재발 가능성). 복구될 때까지 입법예고·의안 알림이 멈춥니다 — 로컬 PC 예약 작업 「부산의정모니터링」을 다시 켜면 우회됩니다.`);
          }
        }
      } catch (e) { console.error("의정 확인 오류:", e.message); }
      // (12/9) 부산시청 입법예고 — 방 번호가 잡혀 있을 때만(없으면 기본 방으로 새지 않게). 의회 서버 경보와는 따로 센다.
      await tryCityLaw();
      saveState();
    } else if (cityRetryAt && Date.now() > cityRetryAt) { await tryCityLaw(); saveState(); }
    const remain = until - Date.now();
    if (remain <= intervalSec * 1000) break;
    // 다음 뉴스 확인까지 대기하는 동안 20초마다 "TOP n" 명령 확인 (빠른 응답)
    const waitEnd = Date.now() + intervalSec * 1000;
    while (Date.now() < waitEnd - 500) {
      await pollCommands(TG_BOT_TOKEN, "tgOffset");                        // 속보봇: TOP 명령·버튼
      if (BRIEF_TOKEN !== TG_BOT_TOKEN) await pollCommands(BRIEF_TOKEN, "briefOffset"); // 브리핑봇: 버튼
      saveState();
      const left = waitEnd - Date.now();
      if (left <= 500) break;
      await new Promise(r2 => setTimeout(r2, Math.min(20000, left)));
    }
  }
  console.log("반복 종료");
} else {
  await runOnce();
}
