// ==UserScript==
// @name         스마트스토어 판매량 추적기
// @namespace    competitor-stock-tracker
// @version      6.4
// @description  상품페이지가 스스로 불러오는 옵션별 재고 데이터를 읽어서 옵션 단위로 판매추정을 깃허브에 자동 기록
// @match        https://smartstore.naver.com/*/products/*
// @match        https://brand.naver.com/*/products/*
// @match        https://nid.naver.com/*
// @match        https://ds4eqm-lgtm.github.io/competitor-stock/*
// @grant        GM_xmlhttpRequest
// @grant        window.close
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_listValues
// @grant        GM_deleteValue
// @connect      api.github.com
// @connect      ntfy.sh
// @run-at       document-start
// @updateURL    https://raw.githubusercontent.com/ds4eqm-lgtm/competitor-stock/main/backup/tampermonkey_tracker.user.js
// @downloadURL  https://raw.githubusercontent.com/ds4eqm-lgtm/competitor-stock/main/backup/tampermonkey_tracker.user.js
// ==/UserScript==
(function () {
  'use strict';
  // ---------------- 여기 값만 본인 값으로 바꾸기 (23번째 줄 토큰, 26번째 줄 휴대폰 알림 이름) ----------------
  const GITHUB_TOKEN_INPUT = "";
  const GITHUB_OWNER = "ds4eqm-lgtm";
  const GITHUB_REPO = "competitor-stock";
  const NTFY_TOPIC_INPUT = ""; // 모바일 폰 알림 주소 이름 (ntfy 앱에서 구독한 이름, 비워두면 알림 안 보냄)
  // ---------------------------------------------------------------
  // Ver5.3부터: 한 번 넣은 토큰·알림 이름은 탬퍼몽키 저장소에 보관 → 깃허브에서 새 판이 저절로 깔려도(토큰 빈칸) 그대로 씀
  function keepSecret(name, typed) {
    try {
      if (typed) { GM_setValue(name, typed); return typed; }
      return GM_getValue(name, '') || '';
    } catch (e) { return typed || ''; }
  }
  const GITHUB_TOKEN = keepSecret('saved_github_token', GITHUB_TOKEN_INPUT);
  // Ver6.3: 알림 이름을 ntfy 가 받는 모양으로 정리. https://ntfy.sh/이름, ntfy.sh/이름 처럼 주소째 넣었거나
  // 따옴표, 띄어쓰기, 줄바꿈이 섞이면 ntfy 가 400 으로 거절해서 알림이 하나도 안 감 → 이름만 남김
  function cleanTopic(raw) {
    let t = String(raw || '').trim().replace(/^["']+|["']+$/g, '').trim();
    if (t.includes('/')) { const parts = t.split('/').filter((x) => x.trim()); t = parts.length ? parts[parts.length - 1] : ''; }
    t = t.split('?')[0].split('#')[0];
    return t.replace(/[^-_A-Za-z0-9]/g, '');
  }
  const NTFY_TOPIC = cleanTopic(keepSecret('saved_ntfy_topic', NTFY_TOPIC_INPUT));
  // Ver6.1: 어느 브라우저에서 도는지 (크롬이 막히면 auto_run.ps1 이 엣지·웨일로 빠진 상품을 다시 조회)
  // Ver6.4: 로그인 화면, 상품 탭 알림에서도 쓰려고 맨 위로 옮김
  const BROWSER = /Whale\//.test(navigator.userAgent) ? 'whale' : /Edg\//.test(navigator.userAgent) ? 'edge' : 'chrome';
  const BROWSER_KO = { chrome: '크롬', edge: '엣지', whale: '웨일' }[BROWSER];
  // 알림이 안 갔을 때 이유 (대시보드 휴대폰 알림 테스트, 상태 점검에 보여줌)
  let lastNotifyErr = '';
  function noteNotifyErr(e) {
    lastNotifyErr = e;
    try { GM_setValue('last_notify_err', { t: Date.now(), e }); } catch (x) { /* 무시 */ }
  }

  const DAY_START_HOUR = 7;  // 하루 시작 (07:00 ~ 다음날 07:00)
  const SPLIT_HOUR = 16;     // 감소가 시작된 기록이 07~15시면 2타임(오후물량, 08~16시 조회), 16시~다음날 06시면 1타임(아침물량, 17~07시 조회)
  const LONG_GAP_HOURS = 16; // 기록 사이가 이보다 길게 비면 기간불명으로 따로 표시
  const HISTORY_KEEP_DAYS = 15; // 시간별 기록 보관 기간 (지난 기록은 바뀐 시각만 data/archive 에 영구 보관, 일별 판매량은 latest.json에 영구 보관)

  // ---------------- 네이버가 로그인 화면으로 보냈을 때 ----------------
  // 자동조회 탭(#autotrack)이 로그인 화면으로 넘어가면: 바로 닫고, 1시간 동안 네이버 자동조회 탭을 전부 열자마자 닫음
  // (로그인 창이 수십 개 쌓이는 것 방지). 직접 연 로그인 화면은 아무것도 안 함
  const LOGIN_PAUSE_MS = 60 * 60000;
  // 휴대폰 알림 (ntfy 앱, 무료). 성공하면 true
  function notifyPhone(title, message) {
    return new Promise((resolve) => {
      if (!NTFY_TOPIC) { resolve(false); return; }
      try {
        GM_xmlhttpRequest({
          method: 'POST',
          url: 'https://ntfy.sh/',
          headers: { 'Content-Type': 'application/json' },
          data: JSON.stringify({ topic: NTFY_TOPIC, title, message, priority: 5, tags: ['warning'] }),
          timeout: 8000,
          onload: (r) => {
            const ok = r.status >= 200 && r.status < 300;
            if (!ok) noteNotifyErr(`상태 ${r.status} ${String(r.responseText || '').slice(0, 120)}`.trim());
            resolve(ok);
          },
          onerror: () => { noteNotifyErr('ntfy.sh 연결 실패 (이 컴퓨터 인터넷이나 보안 프로그램이 막는지 확인)'); resolve(false); },
          ontimeout: () => { noteNotifyErr('ntfy.sh 응답 없음 (8초)'); resolve(false); },
        });
      } catch (e) { resolve(false); }
    });
  }
  // ---------------- Ver6.4: 크롬이 막히는 순간 바로 알림 ----------------
  // 크롬 정시 조회가 막히면(네이버 접속 불가·보안 확인 화면, 10분 안에 5번 실패해서 쉬기 시작, 로그인 풀림)
  // 그 자리에서 바로 알림을 보내고 '엣지로 대체해서 조회합니다'를 붙임
  // (크롬 조회가 끝나면 auto_run.ps1 이 빠진 상품을 엣지로 다시 조회하고, 그 결과는 '네이버 백업 조회 (엣지)' 알림으로 따로 옴)
  // 같은 막힘으로 알림이 여러 번 가지 않게 1시간에 한 번만 보냄
  // 이번 시간에 엣지가 먼저 돌았고 크롬은 엣지가 놓친 상품만 다시 보는 중(크롬이 백업)이면 엣지 대체 알림은 안 보냄
  const BLOCK_ALERT_GAP_MS = 60 * 60000;
  const EDGE_TAKEOVER = '엣지로 대체해서 조회합니다.';
  function nowHm() {
    const d = new Date();
    return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
  async function chromeIsBackupNow() {
    if (!GITHUB_TOKEN) return false;
    try {
      const r = await Promise.race([getJsonFile('data/collector.json'), new Promise((res) => setTimeout(() => res(null), 6000))]);
      const e = r && r.content && r.content.edge;
      // 엣지가 이번 시간 조회를 먼저 맡았으면(빠진 상품 채우기가 아님) 그 조회 번호(시작 시각)가 55분 안쪽
      return !!(e && !e.fill && e.run && Date.now() - Number(e.run) * 1000 < 55 * 60000);
    } catch (x) { return false; }
  }
  async function chromeBlockAlert(what, url) {
    const now = Date.now();
    let last = 0, quiet = 0;
    try { last = GM_getValue('alert_at_block', 0) || 0; quiet = GM_getValue('block_quiet_until', 0) || 0; } catch (e) { /* 무시 */ }
    if (now - last < BLOCK_ALERT_GAP_MS || now < quiet) return false;
    // 같이 실패한 다른 탭이 또 보내지 않게 먼저 표시
    try { GM_setValue('alert_at_block', now); } catch (e) { /* 무시 */ }
    if (await chromeIsBackupNow()) {
      try { GM_setValue('alert_at_block', last); GM_setValue('block_quiet_until', now + 25 * 60000); } catch (e) { /* 무시 */ }
      return false;
    }
    const ok = await notifyPhone('크롬 조회 막힘 · 엣지로 대체', `${nowHm()} 크롬 자동조회 중 ${what}.\n${EDGE_TAKEOVER}\n${url}`);
    if (!ok) { try { GM_setValue('alert_at_block', last); } catch (e) { /* 무시 */ } }
    return ok;
  }
  // Ver5.3: 상품 하나만 로그인을 요구하는 경우(성인 인증, 회원 전용, 판매 중지 등)에는 그 상품만 6시간 건너뜀
  // 서로 다른 상품 3개가 15분 안에 로그인 화면으로 가면 그때만 진짜 로그인 풀림으로 보고 전체 1시간 쉼
  // (Ver5.2까지는 상품 하나가 로그인을 요구해도 전체를 1시간 쉬어서, 10번째 상품 뒤로 수집이 모두 멈췄음)
  const SKIP_ONE_MS = 6 * 60 * 60000;
  const LOGIN_HIT_WINDOW_MS = 15 * 60000;
  const LOGIN_DISTINCT_FOR_BLOCK = 3;
  function productFromLoginUrl() {
    // 로그인 화면 주소의 url=... 안에 원래 상품 주소가 들어 있음
    let text = window.location.href;
    for (let i = 0; i < 3; i++) { try { text = decodeURIComponent(text); } catch (e) { break; } }
    const m = text.match(/(smartstore|brand)\.naver\.com\/([A-Za-z0-9_-]+)\/products\/(\d+)/);
    return m ? { slug: m[2], no: m[3], url: `https://${m[1]}.naver.com/${m[2]}/products/${m[3]}` } : null;
  }
  if (window.location.hostname === 'nid.naver.com') {
    const h = window.location.hash;
    const fromHash = h === '#autotrack' || h === '#autotrack-fine';
    let prod = productFromLoginUrl();
    if (fromHash || prod) {
      try { window.stop(); } catch (e) { /* 무시 */ }
    }
    if (fromHash) {
      const now = Date.now();
      const d = new Date();
      const hm = `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      const done = () => setTimeout(() => window.close(), 300);
      let hits = [], skip = {};
      try {
        hits = (GM_getValue('login_hits', []) || []).filter((x) => now - x.at < LOGIN_HIT_WINDOW_MS);
        skip = GM_getValue('login_skip', {}) || {};
      } catch (e) { /* 무시 */ }
      hits.push({ at: now, no: prod ? prod.no : '?' + now });
      const distinct = new Set(hits.map((x) => x.no)).size;
      try { GM_setValue('login_hits', hits); } catch (e) { /* 무시 */ }

      if (prod && distinct < LOGIN_DISTINCT_FOR_BLOCK) {
        // 이 상품만 건너뜀, 나머지 상품은 계속 조회
        const first = !skip[prod.no] || (skip[prod.no].until || 0) < now - SKIP_ONE_MS;
        skip[prod.no] = { until: now + SKIP_ONE_MS, at: now, url: prod.url, count: ((skip[prod.no] && skip[prod.no].count) || 0) + 1 };
        try { GM_setValue('login_skip', skip); } catch (e) { /* 무시 */ }
        console.log('[판매량추적] 이 상품만 로그인을 요구함, 6시간 건너뜀:', prod.url);
        if (!first) { done(); return; }
        setTimeout(done, 9000);
        notifyPhone('상품 1개 로그인 요구', `${hm} ${prod.url} 상품만 네이버가 로그인 화면으로 보냈어요. 다른 상품은 계속 모으고, 이 상품만 6시간마다 다시 시도해요. 판매 중지·성인 인증·회원 전용 상품인지 확인해 주세요.`).then(done);
        return;
      }

      // 여러 상품이 한꺼번에 로그인 화면으로 감 → 진짜 로그인 풀림, 전체 1시간 쉼
      let already = false;
      try { already = (GM_getValue('login_block_until', 0) || 0) > now; } catch (e) { /* 무시 */ }
      try {
        // 방금 하나씩 건너뛰기로 넣은 상품들은 로그인 풀림 때문이었으니 건너뛰기에서 뺌
        Object.keys(skip).forEach((k) => { if (now - (skip[k].at || 0) < LOGIN_HIT_WINDOW_MS) delete skip[k]; });
        GM_setValue('login_skip', skip);
        GM_setValue('login_hits', []);
        GM_setValue('login_block_until', now + LOGIN_PAUSE_MS);
        GM_setValue('login_block_at', now);
        GM_setValue('login_block_count', (GM_getValue('login_block_count', 0) || 0) + 1);
      } catch (e) { /* 무시 */ }
      console.log('[판매량추적] 네이버 로그인 화면으로 넘어감, 1시간 자동조회 쉼');
      if (already) { done(); return; }
      setTimeout(done, 15000); // 알림이 늦어도 15초 뒤에는 닫음
      // Ver6.4: 크롬 정시 조회면 '엣지로 대체해서 조회합니다'를 붙임 (10분 조회나 크롬이 백업으로 돌던 중이면 예전 그대로)
      (BROWSER === 'chrome' && h === '#autotrack' ? chromeIsBackupNow().then((b) => !b) : Promise.resolve(false))
        .then((sub) => (sub
          ? notifyPhone('네이버 로그인 풀림 · 엣지로 대체', `${hm} 네이버가 크롬 자동조회를 로그인 화면으로 보냈어요.\n${EDGE_TAKEOVER}\n수집 PC 크롬에서 네이버 로그인(로그인 상태 유지) 후 대시보드에서 쉬기 풀기를 눌러주세요. 그전까지 크롬은 1시간마다 다시 시도해요.`)
          : notifyPhone('네이버 로그인 풀림', `${hm} 네이버가 자동조회를 로그인 화면으로 보냈어요. 수집 PC 크롬에서 네이버 로그인(로그인 상태 유지) 후 대시보드에서 쉬기 풀기를 눌러주세요. 그전까지 1시간마다 다시 시도해요.`)))
        .then(done, done);
    }
    return;
  }

  // 대시보드 페이지에서는 '판매로 인정' 저장만 대신 해줌 (이 스크립트가 깔린 컴퓨터만 인정 가능)
  // Ver6.2: 2번 프로그램(competitor-stock-2) 대시보드에서는 동작 안 함
  const isDashboard = window.location.hostname === `${GITHUB_OWNER}.github.io` && window.location.pathname.startsWith(`/${GITHUB_REPO}/`);
  const urlMatch = window.location.pathname.match(/^\/([^/]+)\/products\/(\d+)/);
  if (!urlMatch && !isDashboard) return;
  const storeSlug = urlMatch ? urlMatch[1] : '';
  const productNo = urlMatch ? urlMatch[2] : '';
  const API_PATTERN = new RegExp(`/v2/channels/([^/]+)/products/${productNo}`);

  let handled = false;   // 재고 데이터를 받아서 처리 시작했는지
  let finished = false;  // 업로드까지 끝났는지

  // ---------------- 자동조회로 열린 탭이면 작업 끝나고 탭 닫기 ----------------
  // 자동조회 bat이 주소 끝에 #autotrack 을 붙여서 연다. 직접 연 탭은 절대 안 닫음
  // #autotrack-fine 은 10분 조회(도든 등 일부 스토어만) → 결과는 data/history_fine.json 에 따로 올림
  let autoMode = false;
  let fineMode = false;
  // Ver5.5: #autotrack-keep = 대표님 PC '빠진 상품 채우기' 창. 결과는 대기열에 넣고 창은 닫지 않음 (대시보드가 다음 상품으로 넘김)
  let keepMode = false;
  try {
    if (window.location.hash === '#autotrack') sessionStorage.setItem('autotrack', '1');
    if (window.location.hash === '#autotrack-fine') sessionStorage.setItem('autotrack', 'fine');
    if (window.location.hash === '#autotrack-keep') sessionStorage.setItem('autotrack', 'keep');
    const st = sessionStorage.getItem('autotrack');
    autoMode = st === '1' || st === 'fine' || st === 'keep';
    fineMode = st === 'fine';
    keepMode = st === 'keep';
  } catch (e) {
    autoMode = window.location.hash === '#autotrack' || window.location.hash === '#autotrack-fine';
    fineMode = window.location.hash === '#autotrack-fine';
  }

  function closeAutoTab() {
    if (!autoMode || keepMode) return;
    try { sessionStorage.removeItem('autotrack'); } catch (e) { /* 무시 */ }
    setTimeout(() => window.close(), 1500);
  }

  // ---------------- 조회 실패 기록 + 휴대폰 알림 (5.7) ----------------
  // 탭이 재고를 못 받고 닫힐 때 화면 글자로 이유를 추정해서 남김 → 정리 페이지(#flush)가 모아서 알림
  // 네이버 접속 불가 화면, 보안문자 화면은 보자마자 바로 알림 (같은 종류는 1시간에 한 번)
  function failReason() {
    let t = '';
    try { t = (document.body && document.body.innerText) || ''; } catch (e) { /* 무시 */ }
    if (!t.trim()) return { k: 'blank', r: '페이지가 안 열림 (인터넷, 크롬 문제)' };
    if (/서비스 접속이 불가|접속이 원활하지|접속자가 많아/.test(t)) return { k: 'down', r: '네이버 접속 불가 화면' };
    if (/자동입력|보안문자|captcha|로봇이 아닙니다|비정상적인 (접근|접속)|정상적인 접근이 아닙니다/i.test(t)) return { k: 'captcha', r: '네이버 보안 확인(사람 확인) 화면' };
    if (/판매중지|판매 중지|판매종료|판매 종료|존재하지 않|삭제된 상품|찾을 수 없|페이지를 찾을/.test(t)) return { k: 'gone', r: '상품 판매중지·삭제' };
    if (/오류가 발생|일시적인 오류|잠시 후 다시/.test(t)) return { k: 'error', r: '네이버 오류 화면' };
    return { k: 'nodata', r: '화면은 열렸는데 재고 데이터가 안 옴' };
  }
  // Ver6.0: 실패 기록을 상품마다 따로 저장 (탭 여러 개가 같은 목록을 동시에 고치다 기록이 사라지던 문제)
  //         접속 불가·보안 화면 알림은 다 보낸 뒤에 탭을 닫음 (예전엔 알림이 가는 도중 탭이 닫혀서 안 갔음)
  function markFail(k, r) {
    if (!autoMode || keepMode || !productNo) return;
    try {
      GM_setValue(`${fineMode ? 'ffail' : 'fail'}_${productNo}`, { t: Date.now(), url: window.location.href.replace(/#.*$/, ''), k, r });
    } catch (e) { /* 무시 */ }
  }
  function recordFail(paused) {
    if (!autoMode || keepMode) return Promise.resolve();
    const now = Date.now();
    const fr = failReason();
    const url = window.location.href.replace(/#.*$/, '');
    markFail(fr.k, fr.r);
    console.log('[판매량추적] 조회 실패:', fr.r, url);
    const blocked = fr.k === 'down' || fr.k === 'captcha';
    // Ver6.4: 크롬 정시 조회는 막히는 순간 바로 '엣지로 대체해서 조회합니다' 알림 (10분 안에 5번 실패해서 쉬기 시작할 때도)
    if (BROWSER === 'chrome' && !fineMode) {
      if (!blocked && !paused) return Promise.resolve();
      const what = blocked ? `${fr.r}이 떴어요` : `10분 안에 스마트스토어 상품 ${BLOCK_FAILS}개가 재고를 못 받았어요 (마지막 이유: ${fr.r})`;
      const sent = chromeBlockAlert(what, url)
        .then((ok) => { if (ok && blocked) { try { GM_setValue('alert_at_' + fr.k, Date.now()); } catch (e) { /* 무시 */ } } })
        .catch(() => {});
      return Promise.race([sent, new Promise((r) => setTimeout(r, 15000))]);
    }
    if (blocked) {
      let last = 0;
      try { last = GM_getValue('alert_at_' + fr.k, 0) || 0; } catch (e) { /* 무시 */ }
      if (now - last > 60 * 60000) {
        const d = new Date(now);
        const hm = `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
        const sent = notifyPhone(fr.k === 'down' ? '네이버 접속 불가 화면' : '네이버 보안 확인 화면', `${hm} 자동조회 중 ${fr.r}이 떴어요. ${url}\n네이버가 잠깐 막은 걸 수 있어요. 이번 시간 조회 결과를 정리 페이지가 따로 알려줘요.`)
          .then((ok) => { if (ok) { try { GM_setValue('alert_at_' + fr.k, Date.now()); } catch (e) { /* 무시 */ } } });
        return Promise.race([sent, new Promise((r) => setTimeout(r, 9000))]);
      }
    }
    return Promise.resolve();
  }

  if (autoMode) {
    // 15초가 지나도 재고 데이터를 못 받으면 한 번만 새로고침해서 재시도, 그래도 없으면 15초 뒤 닫음 (합쳐서 최대 30초)
    setTimeout(() => {
      if (handled || finished) return;
      let retried = false;
      try { retried = sessionStorage.getItem('autotrack_retry') === '1'; } catch (e) { /* 무시 */ }
      if (!retried) {
        console.log('[판매량추적] 15초 동안 데이터 없음, 새로고침 재시도');
        try { sessionStorage.setItem('autotrack_retry', '1'); } catch (e) { /* 무시 */ }
        window.location.reload();
      } else {
        console.log('[판매량추적] 재시도해도 데이터 없음, 탭 닫기');
        try { sessionStorage.removeItem('autotrack_retry'); } catch (e) { /* 무시 */ }
        const paused = noteSmartstoreFail();
        finished = true;
        recordFail(paused).then(closeAutoTab);
      }
    }, 15000);
    // 혹시 멈춰도 30초 뒤에는 닫기 (예전 3분)
    setTimeout(() => { if (!finished && !handled) { const paused = noteSmartstoreFail(); finished = true; recordFail(paused).then(closeAutoTab); } }, 30000);
  }

  // ---------------- 날짜 계산 ----------------
  const pad = (n) => String(n).padStart(2, '0');
  const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const toDateKey = (k) => { const [a, b = '00:00'] = String(k).split('T'); const [y, m, dd] = a.split('-').map(Number); const [h, mi] = b.split(':').map(Number); return new Date(y, m - 1, dd, h || 0, mi || 0).getTime(); };

  // ---------------- 스마트스토어 연속 실패 시 30분 쉬기 ----------------
  // 자동조회 중 스마트스토어 페이지가 10분 안에 5번 재고를 못 받으면 30분 동안 스마트스토어 자동조회 탭은 열자마자 닫음
  // (막혀 있을 때 계속 접속해서 제한이 길어지는 걸 막으려고). brand.naver.com 링크와 10분 조회는 영향 없음
  const isSmartstore = window.location.hostname === 'smartstore.naver.com';
  const BLOCK_FAILS = 5, BLOCK_WINDOW_MS = 10 * 60000, BLOCK_PAUSE_MS = 30 * 60000;
  // Ver6.4: 방금 쉬기를 시작했으면 true (크롬 막힘 알림에 씀)
  function noteSmartstoreFail() {
    if (!autoMode || fineMode || !isSmartstore) return false;
    try {
      const now = Date.now();
      const times = (GM_getValue('ss_fail_times', []) || []).filter((x) => now - x < BLOCK_WINDOW_MS);
      times.push(now);
      GM_setValue('ss_fail_times', times);
      if (times.length >= BLOCK_FAILS) {
        GM_setValue('ss_block_until', now + BLOCK_PAUSE_MS);
        GM_setValue('ss_fail_times', []);
        console.log('[판매량추적] 스마트스토어 연속 실패, 30분 동안 스마트스토어 자동조회 쉼');
        return true;
      }
    } catch (e) { /* 무시 */ }
    return false;
  }
  // Ver6.0: 자동조회 탭이 열렸다는 표시 → 정리 페이지가 '열렸는데 결과 없는 상품'을 셀 수 있음
  if (autoMode && !fineMode && !keepMode && productNo) {
    try { GM_setValue(`open_${productNo}`, Date.now()); } catch (e) { /* 무시 */ }
  }
  // 로그인 요구로 쉬는 중이면 스마트스토어, 브랜드스토어, 10분 조회 탭 전부 열자마자 닫음
  if (autoMode && !keepMode && productNo) {
    let lu = 0;
    try { lu = GM_getValue('login_block_until', 0) || 0; } catch (e) { /* 무시 */ }
    if (lu > Date.now()) {
      console.log('[판매량추적] 네이버 로그인 요구로 쉬는 중이라 바로 닫음');
      markFail('login', '네이버 로그인 풀림으로 쉬는 중이라 건너뜀');
      try { window.stop(); } catch (e) { /* 무시 */ }
      finished = true;
      closeAutoTab();
      return;
    }
  }
  if (autoMode && !keepMode && productNo) {
    let sk = null;
    try { sk = (GM_getValue('login_skip', {}) || {})[productNo]; } catch (e) { /* 무시 */ }
    if (sk && sk.until > Date.now()) {
      console.log('[판매량추적] 이 상품은 로그인을 요구해서 잠시 건너뜀');
      markFail('login1', '이 상품만 로그인을 요구해서 6시간 건너뛰는 중');
      try { window.stop(); } catch (e) { /* 무시 */ }
      finished = true;
      closeAutoTab();
      return;
    }
  }
  if (autoMode && !fineMode && !keepMode && isSmartstore && productNo) {
    let until = 0;
    try { until = GM_getValue('ss_block_until', 0) || 0; } catch (e) { /* 무시 */ }
    if (until > Date.now()) {
      console.log('[판매량추적] 스마트스토어 쉬는 중이라 바로 닫음');
      markFail('paused', `연속 실패로 스마트스토어 조회를 ${new Date(until).getHours()}:${String(new Date(until).getMinutes()).padStart(2, '0')}까지 쉬는 중이라 건너뜀`);
      try { window.stop(); } catch (e) { /* 무시 */ }
      finished = true;
      closeAutoTab();
      return;
    }
  }

  function toDate(key) {
    const [d, t = '00:00'] = key.split('T');
    const [y, m, day] = d.split('-').map(Number);
    const [hh, mm] = t.split(':').map(Number);
    return new Date(y, m - 1, day, hh || 0, mm || 0);
  }

  // 하루 = 그날 07:00 ~ 다음날 07:00
  // 2타임(오후물량) = 08시~16시 조회, 1타임(아침물량) = 17시~다음날 07시 조회
  // 판매(재고 감소)는 '감소가 시작된 기록 시각'이 속한 타임에 넣음
  // 예) 밤에 컴퓨터가 꺼져서 18:00 다음 기록이 아침 09:00이면, 그 사이 줄어든 양은 전날 1타임(야간)
  function bizDayOf(dt) {
    const d = new Date(dt);
    if (d.getHours() < DAY_START_HOUR) d.setDate(d.getDate() - 1);
    return ymd(d);
  }

  function dayWindow(day) {
    const start = toDate(day);
    start.setHours(DAY_START_HOUR, 0, 0, 0);
    const split = new Date(start);
    split.setHours(SPLIT_HOUR, 0, 0, 0);
    const end = new Date(start);
    end.setDate(end.getDate() + 1);
    return { start, split, end };
  }

  // 하루 판매량 계산
  // s: 판매 / u: 기록이 너무 오래 비어 언제 팔렸는지 모르는 양 / x, ev: 수동변경 의심 / k: 그날 마지막 재고
  // t1, t2: 1타임, 2타임 각각의 s, u, x, ev
  function computeDay(rec, day, flags, now, key) {
    flags = flags || {};
    const { start, split, end } = dayWindow(day);
    const es = Object.keys(rec).map((t) => ({ t, dt: toDate(t), v: rec[t] })).sort((a, b) => a.dt - b.dt);
    const mk = () => ({ s: 0, u: 0, x: 0, ev: [], up: 0, upEv: [], uEv: [] });
    const all = mk();
    const t1 = mk();
    const t2 = mk();
    let k = null;
    let any = false;
    let base = false;
    for (let i = 0; i < es.length; i++) {
      const e = es[i];
      if (e.dt < start) { base = true; continue; }
      if (e.dt >= end || (now && e.dt > now)) break;
      any = true;
      k = e.v;
      const nx = es[i + 1];
      if (!nx || (now && nx.dt > now)) continue;
      const d = e.v - nx.v;
      const per = e.dt < split ? t2 : t1;
      if (d < 0) {
        // 재고가 늘면 판매 아님. 크게 늘었으면 따로 기록만 해 둠
        if (isBig(key, -d, DETECT.BIG_RISE)) [per, all].forEach((p) => { p.up += -d; p.upEv.push([nx.t, -d, e.v, nx.v]); });
        continue;
      }
      if (d === 0) continue;
      const f = flags[nx.t];
      const gapH = (nx.dt - e.dt) / 3600000;
      [per, all].forEach((p) => {
        if (f) { p.x += d; p.ev.push([nx.t, d, f.why.join(', ')]); }
        else if (gapH > LONG_GAP_HOURS) { p.u += d; p.uEv.push([e.t, nx.t, d]); }
        else p.s += d;
      });
    }
    if (!any) return null;
    return Object.assign(all, { k, base, t1, t2 });
  }

  // ---------------- 수동 재고변경 감지 설정 (대시보드와 탬퍼몽키 스크립트 값을 똑같이 맞출 것) ----------------
  const DETECT = {
    // 대시보드 전체 판매 칸과 같은 단위(박스 또는 m)로 비교
    BIG_DROP: 200, // 한 번(보통 1시간) 사이에 이 양 이상 줄면 사람이 재고를 직접 고친 것으로 의심
    BIG_RISE: 200, // 한 번에 이 양 이상 늘면 '재고 대량 증가'로 표시 (입고 또는 사람이 숫자를 늘린 것, 판매량에는 영향 없음)
  };
  // 상품별 환산값 { 상품번호: 몇 개가 1박스(또는 1m)인지 } 대시보드가 넘겨준 값을 저장해 두고 씀
  let unitMap = {};
  try { unitMap = GM_getValue('unitMap', {}) || {}; } catch (e) { /* 무시 */ }
  // 옵션만 따로 정한 단위(옵션키)가 있으면 그걸 먼저, 없으면 링크(상품번호) 단위
  const unitDivOf = (key) => Number(unitMap[key]) || Number(unitMap[String(key).split('_')[1]]) || 1;
  const isBig = (key, n, lim) => n / unitDivOf(key) >= lim;

  // 전체 기록에서 수동변경 의심 감소를 찾음
  // 결과: { 옵션키: { 시간키: { d: 감소량, why: [이유...] } } }
  function detectSuspicious(history) {
    const out = {};
    Object.keys(history).forEach((key) => {
      const rec = history[key] || {};
      const ts = Object.keys(rec).sort();
      for (let i = 1; i < ts.length; i++) {
        const d = rec[ts[i - 1]] - rec[ts[i]];
        if (d > 0 && (d >= 500 || isBig(key, d, DETECT.BIG_DROP))) { // 한 번 조회 사이 500개 이상 줄면 판매 아님
          (out[key] = out[key] || {})[ts[i]] = {
            d,
            why: [`${rec[ts[i - 1]].toLocaleString()}개에서 ${rec[ts[i]].toLocaleString()}개로 한 번에 ${d.toLocaleString()}개 줄어듦 (${d >= 500 ? '한 번 조회에 500개 이상' : `${DETECT.BIG_DROP}박스 또는 m 이상`})`],
          };
        }
      }
    });
    return out;
  }

  // 구간 판매량 계산
  // s: 판매로 본 수량 / u: 기록이 비어 언제 팔렸는지 모르는 감소량 / k: 구간 마지막 재고
  // x: 수동변경 의심 수량 / ev: 의심 목록 [[시간키, 수량, 이유]]
  function computeWindow(rec, start, end, flags) {
    flags = flags || {};
    const entries = Object.keys(rec)
      .map((k) => ({ t: k, dt: toDate(k), v: rec[k] }))
      .sort((a, b) => a.dt - b.dt);
    const before = entries.filter((e) => e.dt <= start).pop();
    const within = entries.filter((e) => e.dt > start && e.dt <= end);
    if (!within.length) return null;

    const baselineInside = before && before.dt.getTime() === start.getTime();
    const chain = baselineInside ? [before, ...within] : within;

    let s = 0;
    let x = 0;
    const ev = [];
    const take = (e, diff) => {
      const f = flags[e.t];
      if (f) { x += diff; ev.push([e.t, diff, f.why.join(', ')]); return true; }
      return false;
    };
    for (let i = 1; i < chain.length; i++) {
      const diff = chain[i - 1].v - chain[i].v;
      if (diff > 0 && !take(chain[i], diff)) s += diff;
    }
    let u = 0;
    let from = null;
    if (before && !baselineInside) {
      const diff = before.v - within[0].v;
      if (diff > 0 && !take(within[0], diff)) { u = diff; from = before.dt; }
    }
    return { s, u, k: within[within.length - 1].v, x, ev, base: !!before, from, to: within[0].dt };
  }

  // 마감이 끝난 날들의 일별 판매량 계산
  function computeFinishedDays(rec, now, flags, key) {
    const keys = Object.keys(rec).sort();
    if (!keys.length) return {};
    const out = {};
    const today = bizDayOf(now);
    const d = toDate(bizDayOf(toDate(keys[0])));
    for (let guard = 0; guard < 400; guard++) {
      const day = ymd(d);
      if (day >= today) break;
      const r = computeDay(rec, day, flags, now, key);
      if (r) out[day] = r;
      d.setDate(d.getDate() + 1);
    }
    return out;
  }

  // ---------------- 재고 데이터 읽기 ----------------
  // 단가: 상품 페이지 할인가(즉시할인 적용가) + 옵션 추가금. 못 찾으면 null
  function basePriceOf(data) {
    const b = data.benefitsView || {};
    const cands = [b.discountedSalePrice, b.mobileDiscountedSalePrice, data.discountedSalePrice, data.mobileDiscountedSalePrice, data.salePrice];
    for (const c of cands) { const n = Number(c); if (n > 0) return n; }
    return null;
  }

  function extractOptions(data) {
    const results = [];
    const base = basePriceOf(data);
    const priceWith = (add) => (base == null ? null : base + (Number(add) || 0));
    const list = data.optionCombinations || data.standardCombinations || [];

    list.forEach((o) => {
      if (o.stockQuantity != null) {
        const parts = Object.keys(o)
          .filter((k) => /^optionName\d+$/.test(k))
          .sort()
          .map((k) => o[k])
          .filter(Boolean);
        const name = parts.length ? parts.join(' / ') : String(o.id);
        results.push({ id: String(o.id), name, stock: o.stockQuantity, price: priceWith(o.price) });
      }
    });

    if (!results.length) {
      (data.simpleOptions || []).forEach((o) => {
        if (o.stockQuantity != null) {
          results.push({
            id: String(o.id || o.optionName1 || 'default'),
            name: o.optionName1 || o.name || '기본옵션',
            stock: o.stockQuantity,
            price: priceWith(o.price),
          });
        }
      });
    }

    if (!results.length && data.stockQuantity != null) {
      results.push({ id: 'default', name: '기본', stock: data.stockQuantity, price: base });
    }

    return results;
  }

  function extractProductName(data) {
    return data.name || data.productName || document.title || `상품 ${productNo}`;
  }

  function extractStoreName(data) {
    return (data.channel && data.channel.channelName) || storeSlug;
  }

  // ---------------- 깃허브 읽기/쓰기 ----------------
  function ghRequest(method, path, body, accept) {
    // GET 은 브라우저 캐시 때문에 옛날 내용을 받는 일이 없도록 매번 다른 주소로 요청
    const bust = method === 'GET' ? `?t=${Date.now()}${Math.random().toString(36).slice(2, 6)}` : '';
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method,
        url: `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/contents/${path}${bust}`,
        headers: {
          Authorization: `token ${GITHUB_TOKEN}`,
          Accept: accept || 'application/vnd.github+json',
          'Content-Type': 'application/json',
          'Cache-Control': 'no-cache',
        },
        nocache: true,
        data: body ? JSON.stringify(body) : undefined,
        timeout: 180000, // 파일이 커서 넉넉히 3분
        onload: (res) => resolve(res),
        onerror: (err) => reject(err),
        ontimeout: () => reject(new Error('timeout')),
      });
    });
  }

  async function getJsonFile(path) {
    const res = await ghRequest('GET', path);
    if (res.status === 200) {
      const json = JSON.parse(res.responseText);
      let text;
      if (json.encoding === 'base64' && json.content) {
        text = decodeURIComponent(escape(atob(json.content.replace(/\n/g, ''))));
      } else {
        // 파일이 1MB를 넘으면 content 가 비어서 오므로 원본으로 다시 받기
        const raw = await ghRequest('GET', path, null, 'application/vnd.github.raw+json');
        if (raw.status !== 200) throw new Error(`GET raw ${path} 실패 status ${raw.status}`);
        text = raw.responseText;
      }
      return { content: JSON.parse(text), sha: json.sha };
    }
    if (res.status === 404) {
      return { content: {}, sha: null };
    }
    const err = new Error(`GET ${path} 실패 status ${res.status}`);
    err.status = res.status;
    throw err;
  }

  // 파일 크기를 줄이려고 줄바꿈/들여쓰기 없이 저장 (대시보드는 똑같이 읽음)
  function encodeContent(obj) {
    return btoa(unescape(encodeURIComponent(JSON.stringify(obj))));
  }

  // 일별 보관값에서 0이나 빈 목록은 빼고 저장 (latest.json 크기 줄이기)
  function compactDay(r) {
    const out = {};
    ['s', 'u', 'k', 'x', 'up'].forEach((f) => { if (r[f]) out[f] = r[f]; });
    if (r.k === 0) out.k = 0;
    if (r.ev && r.ev.length) out.ev = r.ev;
    if (r.upEv && r.upEv.length) out.upEv = r.upEv;
    if (r.t1) out.t1 = compactDay(r.t1);
    if (r.t2) out.t2 = compactDay(r.t2);
    return out;
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // 여러 탭이 동시에 같은 파일을 고치면 충돌이 나므로 성공할 때까지 다시 읽고 다시 씀
  async function updateJsonFile(path, mutateFn, message) {
    const MAX_ATTEMPTS = 20;
    let lastError = '';
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      try {
        const { content, sha } = await getJsonFile(path);
        const updated = mutateFn(content);
        const res = await ghRequest('PUT', path, {
          message,
          content: encodeContent(updated),
          sha: sha || undefined,
        });
        if (res.status === 200 || res.status === 201) return;
        lastError = `status ${res.status} ${String(res.responseText).slice(0, 200)}`;
        // 토큰 문제는 재시도해도 소용없음
        if (res.status === 401 || res.status === 403) throw new Error(`PUT ${path} 권한 오류 ${lastError}`);
      } catch (e) {
        if (String(e.message || '').includes('권한 오류')) throw e;
        if (e.status === 401 || e.status === 403) throw e;
        lastError = e.message || String(e);
      }
      console.log(`[판매량추적] ${path} 저장 재시도 ${attempt + 1} (${lastError})`);
      await sleep(Math.min(6000, 500 * 2 ** attempt) + Math.random() * 1500);
    }
    throw new Error(`PUT ${path} 재시도 초과 (${lastError})`);
  }

  // ---------------- 메인 처리 ----------------

  // ---------------- 15일 지난 시간별 기록 보관 (재고가 바뀐 시각만, 월별 파일 data/archive/YYYY-MM.json, 영구) ----------------
  // pruned = { 옵션키: { 시각: 재고 } } 지우기 직전에 바뀐 것만 모은 것
  function collectPruned(rec, cutoffStr, key, pruned) {
    let prevV;
    Object.keys(rec).sort().forEach((t) => {
      if (t >= cutoffStr) return;
      if (prevV === undefined || rec[t] !== prevV) (pruned[key] = pruned[key] || {})[t] = rec[t];
      prevV = rec[t];
      delete rec[t];
    });
  }
  async function saveArchive(pruned, label) {
    const byMonth = {};
    Object.entries(pruned).forEach(([key, r]) => Object.entries(r).forEach(([t, v]) => {
      ((byMonth[t.slice(0, 7)] = byMonth[t.slice(0, 7)] || {})[key] = byMonth[t.slice(0, 7)][key] || {})[t] = v;
    }));
    for (const m of Object.keys(byMonth).sort()) {
      await updateJsonFile(`data/archive/${m}.json`, (arc) => {
        Object.entries(byMonth[m]).forEach(([key, r]) => {
          const a = arc[key] || {};
          Object.keys(r).sort().forEach((t) => {
            const before = Object.keys(a).filter((x) => x < t).sort().pop();
            if (before && a[before] === r[t]) return; // 이미 같은 재고로 남아 있으면 생략
            a[t] = r[t];
          });
          arc[key] = a;
        });
        return arc;
      }, `지난 시간별 기록 보관 ${m} ${label}`);
    }
  }

  // ---------------- 여러 상품을 한 번에 깃허브에 올리기 ----------------
  // entry = { channelId, productNo, storeName, productName, nowKey, today, options: [{id, name, stock}] }
  async function uploadEntries(entries) {
    if (!entries.length) return;
    const now = new Date();
    const cutoff = new Date(now);
    cutoff.setDate(cutoff.getDate() - HISTORY_KEEP_DAYS);
    const cutoffStr = ymd(cutoff);
    const dailyMap = {};
    const keyOf = (en, opt) => `${en.channelId}_${en.productNo}_${opt.id}`;
    const label = entries.length === 1 ? entries[0].storeName : `${entries.length}개 상품`;
    const stamp = entries[0].nowKey;
    let pruned = {};

    await updateJsonFile(
      'data/history.json',
      (history) => {
        entries.forEach((en) => en.options.forEach((opt) => {
          const key = keyOf(en, opt);
          const rec = history[key] || {};
          rec[en.nowKey] = opt.stock;
          history[key] = rec;
        }));
        // 새 기록까지 넣은 상태에서 수동변경 의심 구간 찾기
        const flags = detectSuspicious(history);
        // 밀린 결과가 많으면 같은 옵션이 여러 시간치 들어오므로 옵션마다 한 번만 계산 (화면 멈춤 방지)
        const keys = new Set();
        entries.forEach((en) => en.options.forEach((opt) => keys.add(keyOf(en, opt))));
        pruned = {}; // 저장 재시도 때마다 새로 모음
        keys.forEach((key) => {
          const rec = history[key];
          // 오래된 기록을 지우기 전에 일별 판매량부터 계산해 둠
          dailyMap[key] = computeFinishedDays(rec, now, flags[key] || {}, key);
          collectPruned(rec, cutoffStr, key, pruned);
        });
        return history;
      },
      `판매량 업데이트 ${label} ${stamp}`
    );

    // Ver5.8: 옵션명이 바뀐 것 모음 (도든이 품절되면 옵션명에 '12/04 순차발송' 같은 재입고 날짜를 붙임)
    let nameChanges = [];
    await updateJsonFile(
      'data/latest.json',
      (latest) => {
        nameChanges = []; // 저장 재시도 때마다 새로 모음
        // 같은 옵션이 여러 시간치면 가장 늦은 시간 값이 마지막에 들어가게 시간순 정렬
        entries.slice().sort((x, y) => (x.nowKey < y.nowKey ? -1 : x.nowKey > y.nowKey ? 1 : 0)).forEach((en) => en.options.forEach((opt) => {
          const key = keyOf(en, opt);
          const old = latest[key] || {};
          const daily = Object.assign({}, old.daily || {});
          // 단가가 바뀐 날만 기록 { 날짜: 단가 } (대시보드가 날짜별 매출 계산에 씀)
          const prices = Object.assign({}, old.prices || {});
          const np = Number(opt.price);
          if (np > 0) {
            const lastDay = Object.keys(prices).sort().pop();
            if (!lastDay || prices[lastDay] !== np) prices[en.today] = np;
          }
          Object.entries(dailyMap[key] || {}).forEach(([day, r]) => {
            // 기준 기록이 남아 있는 날은 새로 계산한 값으로, 아니면 기존 보관값 유지
            if (r.base || !daily[day] || !daily[day].t1) daily[day] = compactDay(r);
          });
          if (old.optionName && opt.name && old.optionName !== opt.name) {
            nameChanges.push({ key, store: en.storeName, at: en.nowKey, from: old.optionName, to: opt.name, fromDate: old.date, stock: opt.stock });
          }
          latest[key] = {
            store: en.storeName,
            product: en.productNo,
            productName: en.productName,
            optionName: opt.name,
            date: en.today,
            stock: opt.stock,
            price: np > 0 ? np : old.price,
            prices,
            daily,
          };
        }));
        return latest;
      },
      `판매량 업데이트 ${label} ${stamp.slice(0, 10)}`
    );
    // 옵션명 변경 기록 data/option_names.json { 옵션키: [[시각, 옵션명], ...] } (대시보드 품절·재입고 표시용, 알림은 안 보냄)
    if (nameChanges.length) {
      try {
        await updateJsonFile('data/option_names.json', (names) => {
          names = names || {};
          nameChanges.forEach((c) => {
            const list = names[c.key] || [];
            if (!list.length) list.push([`${c.fromDate || c.at.slice(0, 10)}T00:00`, c.from]);
            if (list[list.length - 1][1] !== c.to) list.push([c.at, c.to]);
            names[c.key] = list;
          });
          return names;
        }, `옵션명 변경 ${label} ${stamp.slice(0, 10)}`);
      } catch (e) { console.log('[판매량추적] 옵션명 변경 기록 실패', e); }
    }
    // 지운 기록 중 바뀐 것만 월별 보관 파일에 (실패해도 판매량 업로드에는 영향 없음)
    if (Object.keys(pruned).length) {
      try { await saveArchive(pruned, label); } catch (e) { console.log('[판매량추적] 지난 기록 보관 실패', e); }
    }
  }

  // ---------------- 상품 페이지 처리 ----------------
  async function handleStockData(channelId, data) {
    if (handled) return;
    const options = extractOptions(data);
    if (!options.length) {
      console.log('[판매량추적] 옵션 정보를 찾지 못함');
      return;
    }
    handled = true;
    try { sessionStorage.removeItem('autotrack_retry'); } catch (e) { /* 무시 */ }
    if (isSmartstore && autoMode && !fineMode) { try { GM_setValue('ss_fail_times', []); } catch (e) { /* 무시 */ } }
    try {
      const sk = GM_getValue('login_skip', {}) || {};
      if (sk[productNo]) { delete sk[productNo]; GM_setValue('login_skip', sk); }
    } catch (e) { /* 무시 */ }

    if (document.readyState === 'loading') {
      await new Promise((r) => document.addEventListener('DOMContentLoaded', r));
    }

    const now = new Date();
    const today = ymd(now);
    const entry = {
      channelId,
      productNo,
      storeName: extractStoreName(data),
      productName: extractProductName(data),
      nowKey: `${today}T${pad(now.getHours())}:00`,
      today,
      options,
    };

    if (fineMode) {
      // 10분 조회 탭: 실제 조회한 분까지 기록 (예: 14:05), #flushfine 페이지가 history_fine.json 에 올림
      // 정시 조회(14:00 기록, 14:01~02에 읽음)와 순서가 섞이지 않도록 10분 조회는 매시 05분부터 돌림
      entry.nowKey = `${today}T${pad(now.getHours())}:${pad(now.getMinutes())}`;
      GM_setValue(`fine_${productNo}_${entry.nowKey}`, entry);
      console.log(`[판매량추적] ${entry.storeName} 10분 조회 대기열에 넣음 - 옵션 ${options.length}개`);
      finished = true;
      closeAutoTab();
      return;
    }

    if (autoMode) {
      // 자동조회 탭: 깃허브에 바로 안 올리고 탬퍼몽키 저장소에만 넣고 바로 닫음
      // 모든 탭이 끝나면 bat이 여는 정리용 페이지(#flush)가 한꺼번에 올림 → 탭이 서로 기다리지 않음
      GM_setValue(`pending_${productNo}_${entry.nowKey}`, entry);
      console.log(`[판매량추적] ${entry.storeName} 저장 대기열에 넣음 - 옵션 ${options.length}개`);
      finished = true;
      closeAutoTab();
      return;
    }

    // 직접 연 탭은 예전처럼 바로 올림
    try {
      await uploadEntries([entry]);
      console.log(`[판매량추적] ${entry.storeName} / ${entry.productName} 완료 - 옵션 ${options.length}개`);
    } catch (e) {
      console.log('[판매량추적] 깃허브 업로드 실패', e);
    }
    finished = true;
  }

  // ---------------- 정리용 페이지: 대기열에 쌓인 상품을 한꺼번에 깃허브에 올림 ----------------
  const pendingKeys = () => GM_listValues().filter((k) => k.startsWith('pending_'));

  // 이번 시간 조회 결과 정리 알림 (Ver6.0)
  // 1) 탭이 열렸는데 결과가 없는 상품이 3개 이상  2) 결과 상품 수가 평소(지난 하루 최대)보다 10% 넘게 적음  3) 결과 0개
  // 이 중 하나라도 걸리면 휴대폰 알림. 이유는 상품마다 남긴 실패 기록(fail_상품번호)으로 정리
  // (BROWSER, BROWSER_KO 는 Ver6.4부터 맨 위에 있음)
  async function reportRun(startAt, okIds, uploadErr, opt) {
    opt = opt || {};
    const now = Date.now();
    const from = startAt - (opt.fill ? 20 : 50) * 60000;
    const ok = new Set(okIds || []);
    const opened = [];
    const fails = {};
    try {
      GM_listValues().forEach((k) => {
        if (k.startsWith('open_')) { const t = GM_getValue(k, 0); if (t > from && t <= now) opened.push(k.slice(5)); else if (now - t > 2 * 86400000) GM_deleteValue(k); }
        if (k.startsWith('fail_')) { const x = GM_getValue(k); if (x && x.t > from && x.t <= now) fails[k.slice(5)] = x; else if (!x || now - x.t > 2 * 86400000) GM_deleteValue(k); }
      });
    } catch (e) { /* 무시 */ }
    const missing = opened.filter((no) => !ok.has(no));
    // 평소 상품 수: 지난 24시간 조회 중 가장 많이 모은 수
    let runs = [];
    try { runs = (GM_getValue('run_counts', []) || []).filter((x) => now - x.t < 86400000); } catch (e) { /* 무시 */ }
    const best = runs.reduce((m, x) => Math.max(m, x.n), 0);
    if (!opt.fill) { try { runs.push({ t: now, n: ok.size }); GM_setValue('run_counts', runs.slice(-40)); } catch (e) { /* 무시 */ } }
    const d = new Date(now);
    const hm = `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    const lines = [];
    if (uploadErr) lines.push(`깃허브 업로드 실패: ${uploadErr} (결과는 보관했다가 다음 조회 때 다시 올려요)`);
    const low = !opt.fill && best && ok.size < best * 0.9;
    const cnt = {};
    missing.forEach((no) => { const r = fails[no] ? fails[no].r : '이유 기록 없음 (탭이 멈췄거나 아직 안 닫힘)'; cnt[r] = (cnt[r] || 0) + 1; });
    if (opt.fill) {
      // 백업 브라우저로 빠진 상품만 다시 조회한 결과는 항상 알림
      lines.push(`${BROWSER_KO}로 빠진 상품 ${opened.length}개 다시 조회 → 성공 ${ok.size}개, 실패 ${missing.length}개`);
      Object.entries(cnt).sort((x, y) => y[1] - x[1]).forEach(([r, n]) => lines.push(`· ${r} ${n}개`));
    } else if (missing.length >= 3 || low || !ok.size) {
      lines.push(`${BROWSER_KO} 성공 ${ok.size}개${best ? ` (평소 ${best}개)` : ''}, 탭 열림 ${opened.length}개, 못 받음 ${missing.length}개`);
      Object.entries(cnt).sort((x, y) => y[1] - x[1]).forEach(([r, n]) => lines.push(`· ${r} ${n}개`));
      if (!opened.length) lines.push('· 상품 탭이 하나도 안 열렸어요 (작업 스케줄러, 크롬, 탬퍼몽키 확인)');
      else if (low && missing.length < best - ok.size) lines.push(`· 탭이 안 열린 상품도 있어요 (${best - ok.size - missing.length}개 정도, 크롬이 느려졌거나 멈춤)`);
      missing.slice(0, 4).forEach((no) => { if (fails[no]) lines.push(`  ${fails[no].url.replace(/^https:\/\//, '')}`); });
      // Ver6.4: 크롬 정시 조회면 '엣지로 대체해서 조회합니다'
      if (opt.run) lines.push(BROWSER === 'chrome' ? `빠진 상품은 ${EDGE_TAKEOVER} 결과는 따로 알려줘요` : '빠진 상품은 엣지·웨일이 설정돼 있으면 곧 다시 조회하고 결과를 따로 알려줘요');
    }
    try { GM_setValue('last_report', { t: now, ok: ok.size, opened: opened.length, missing: missing.length, best, lines, reasons: cnt }); } catch (e) { /* 무시 */ }
    if (!lines.length) return;
    const title = opt.fill ? `네이버 백업 조회 (${BROWSER_KO})` : uploadErr ? '네이버 조회 업로드 실패' : !ok.size ? '네이버 조회 결과 0개' : '네이버 조회 일부 실패';
    let sent = false;
    for (let i = 0; i < 3 && !sent; i++) { sent = await notifyPhone(title, `${hm} 정리\n${lines.join('\n')}`); if (!sent) await sleep(5000); }
    try { GM_setValue('last_report_sent', sent); } catch (e) { /* 무시 */ }
  }
  // 수집 PC 상태를 깃허브에 남김 (data/collector.json) → 다른 PC나 Claude가 원격으로 판·실패 이유 확인
  // Ver6.1: 브라우저별로 따로 남기고, 이번에 받은 상품번호(okIds)도 남김 → auto_run.ps1 이 빠진 상품을 계산
  async function saveCollectorStatus(extra) {
    try {
      const r = GM_getValue('last_report', null) || {};
      await updateJsonFile('data/collector.json', (all) => {
        all = all && typeof all === 'object' && !all.version ? all : {};
        all[BROWSER] = Object.assign({
          version: GM_info && GM_info.script ? GM_info.script.version : '',
          at: new Date().toISOString(),
          ok: r.ok, opened: r.opened, missing: r.missing, best: r.best, lines: r.lines || [], reasons: r.reasons || {},
          alertSent: GM_getValue('last_report_sent', null),
          ssBlockUntil: GM_getValue('ss_block_until', 0) || 0,
          loginBlockUntil: GM_getValue('login_block_until', 0) || 0,
        }, extra || {});
        return all;
      }, `수집 PC 상태 (${BROWSER_KO})`);
    } catch (e) { console.log('[판매량추적] 상태 기록 실패', e); }
  }

  async function flushPending(fopt) {
    fopt = fopt || {};
    const flushStart = Date.now();
    const box = document.createElement('div');
    box.style.cssText = 'position:fixed;top:12px;right:12px;z-index:99999;background:#111;color:#fff;padding:12px 16px;border-radius:8px;font:14px sans-serif;';
    const say = (t) => { box.textContent = '[판매량추적] ' + t; console.log('[판매량추적] ' + t); };
    const attach = () => document.body && !box.parentNode && document.body.appendChild(box);
    let gotUnits = false;
    window.addEventListener('message', (ev) => {
      const m = ev.data;
      if (!m || m.from !== 'cs-dashboard' || m.type !== 'units' || !m.map) return;
      unitMap = m.map;
      gotUnits = true;
      try { GM_setValue('unitMap', unitMap); } catch (e) { /* 무시 */ }
    });
    if (document.readyState === 'loading') await new Promise((r) => document.addEventListener('DOMContentLoaded', r));
    attach();

    // 늦게 끝난 탭도 기다림: 20초 동안 새로 들어온 게 없으면 시작 (최대 4분)
    let last = -1;
    let stableSince = Date.now();
    const startAt = Date.now();
    while (Date.now() - startAt < 240000) {
      const n = pendingKeys().length;
      if (n !== last) { last = n; stableSince = Date.now(); }
      say(`조회 결과 모으는 중... ${n}개 상품`);
      if (Date.now() - stableSince > 20000) break;
      await sleep(2000);
    }
    // 대시보드가 환산값을 넘겨줄 때까지 최대 1분 더 기다림 (못 받으면 지난번 저장값 사용)
    for (let w = 0; w < 30 && !gotUnits; w++) { say('환산 기준 받는 중...'); await sleep(2000); }

    const keys = pendingKeys();
    const entries = keys.map((k) => GM_getValue(k)).filter(Boolean);
    const okIds = [...new Set(entries.filter((en) => en && en.nowKey && toDateKey(en.nowKey) > flushStart - 70 * 60000).map((en) => String(en.productNo)))];
    if (!entries.length) {
      say('올릴 결과 없음');
      await reportRun(flushStart, [], '', fopt);
      await saveCollectorStatus({ upload: 'none', run: fopt.run || '', fill: !!fopt.fill, okIds: [] });
    } else {
      await reportRun(flushStart, okIds, '', fopt); // 실패한 상품 알림은 업로드 전에 바로
      say(`${entries.length}개 상품을 깃허브에 올리는 중...`);
      let ok = false, lastErr = '';
      for (let attempt = 1; attempt <= 3 && !ok; attempt++) {
        try {
          await uploadEntries(entries);
          ok = true;
        } catch (e) {
          lastErr = String((e && e.message) || e).slice(0, 120);
          say(`업로드 실패 ${attempt}/3: ${lastErr}`);
          if (attempt < 3) await sleep(30000);
        }
      }
      if (!ok) await notifyPhone('네이버 조회 업로드 실패', `깃허브에 못 올렸어요: ${lastErr}\n결과는 보관했다가 다음 조회 때 다시 올려요.`);
      await saveCollectorStatus({ upload: ok ? 'ok' : 'fail: ' + lastErr, run: fopt.run || '', fill: !!fopt.fill, okIds: ok ? okIds : [] });
      if (ok) {
        keys.forEach((k) => GM_deleteValue(k));
        say(`${entries.length}개 상품 업로드 완료`);
      } else {
        // 실패하면 결과는 지우지 않고 남겨둠 → 다음 정각 조회 때 같이 올라감. 확인할 수 있게 창을 10분 열어둠
        box.style.background = '#b91c1c';
        say('업로드 실패. 결과는 보관해 두었다가 다음 조회 때 다시 올려요. 이 화면을 캡처해서 보내주세요.');
        setTimeout(() => window.close(), 600000);
        return;
      }
    }
    setTimeout(() => window.close(), 5000);
  }

  // ---------------- 10분 조회 결과 올리기 (data/history_fine.json) ----------------
  // 재고가 바뀐 시점만 저장해서 파일을 작게 유지. 대시보드가 history.json 과 합쳐서 보여줌
  async function flushFine() {
    const box = document.createElement('div');
    box.style.cssText = 'position:fixed;top:12px;right:12px;z-index:99999;background:#1e3a8a;color:#fff;padding:12px 16px;border-radius:8px;font:14px sans-serif;';
    const say = (t) => { box.textContent = '[판매량추적 10분] ' + t; console.log('[판매량추적 10분] ' + t); };
    if (document.readyState === 'loading') await new Promise((r) => document.addEventListener('DOMContentLoaded', r));
    document.body.appendChild(box);
    const fineKeys = () => GM_listValues().filter((k) => k.startsWith('fine_'));
    let last = -1, stableSince = Date.now();
    const startAt = Date.now();
    while (Date.now() - startAt < 120000) {
      const n = fineKeys().length;
      if (n !== last) { last = n; stableSince = Date.now(); }
      say(`조회 결과 모으는 중... ${n}개 상품`);
      if (Date.now() - stableSince > 10000) break;
      await sleep(2000);
    }
    const keys = fineKeys();
    const entries = keys.map((k) => GM_getValue(k)).filter(Boolean).sort((a, b) => (a.nowKey < b.nowKey ? -1 : a.nowKey > b.nowKey ? 1 : 0));
    if (!entries.length) { say('올릴 결과 없음'); setTimeout(() => window.close(), 3000); return; }
    const cutoff = new Date(); cutoff.setDate(cutoff.getDate() - HISTORY_KEEP_DAYS);
    const cutoffStr = ymd(cutoff);
    try {
      say(`${entries.length}개 상품 올리는 중...`);
      let prunedF = {};
      await updateJsonFile('data/history_fine.json', (fine) => {
        prunedF = {};
        entries.forEach((en) => en.options.forEach((opt) => {
          const key = `${en.channelId}_${en.productNo}_${opt.id}`;
          const rec = fine[key] || {};
          const ts = Object.keys(rec).sort();
          const prev = ts.length ? rec[ts[ts.length - 1]] : null;
          if (prev !== opt.stock) rec[en.nowKey] = opt.stock; // 바뀐 때만 기록
          collectPruned(rec, cutoffStr, key, prunedF);
          fine[key] = rec;
        }));
        // 마지막으로 10분 조회한 시각 (재고가 안 바뀌어도 대시보드에 최근 확인 시각을 보여주려고)
        fine._meta = { last: entries[entries.length - 1].nowKey, store: entries[0].storeName };
        return fine;
      }, `10분 조회 ${entries[0].storeName} ${entries[entries.length - 1].nowKey}`);
      if (Object.keys(prunedF).length) {
        try { await saveArchive(prunedF, '10분 조회'); } catch (e) { console.log('[판매량추적] 지난 10분 기록 보관 실패', e); }
      }
      keys.forEach((k) => GM_deleteValue(k));
      say(`${entries.length}개 상품 업로드 완료`);
    } catch (e) {
      box.style.background = '#b91c1c';
      say(`업로드 실패: ${(e && e.message) || e}. 결과는 보관했다가 다음 10분 조회 때 같이 올려요.`);
    }
    setTimeout(() => window.close(), 5000);
  }

  // ---------------- 대시보드 연결 (판매 인정 내역을 깃허브 data/approved.json 에 저장) ----------------
  // 오늘의집 대시보드에서는 오늘의집 추적기에게 휴대폰 알림 이름만 넘겨줌 (오늘의집도 같은 ntfy로 알림)
  if (isDashboard && /\/ohouse\//.test(window.location.pathname) && NTFY_TOPIC) {
    const send = () => window.postMessage({ from: 'cs-tracker', type: 'ntfyTopic', topic: NTFY_TOPIC }, '*');
    setTimeout(send, 1500); setTimeout(send, 5000);
  }
  // #flush, #flush:run=번호, #flush:run=번호:fill (fill = 백업 브라우저로 빠진 상품만 다시 조회한 것)
  const flushHash = window.location.hash.match(/^#flush(?::run=(\d+))?(:fill)?$/);
  if (isDashboard && flushHash) {
    flushPending({ run: flushHash[1] || '', fill: !!flushHash[2] });
    return;
  }
  if (isDashboard && window.location.hash === '#flushfine') {
    flushFine();
    return;
  }

  // Ver6.1: 이 브라우저(크롬·엣지·웨일)에 추적기가 준비됐다고 깃허브에 한 번 남김 → auto_run.ps1 이 백업 브라우저로 씀
  if (isDashboard && GITHUB_TOKEN && !/^#flush/.test(window.location.hash)) {
    let reg = '';
    try { reg = GM_getValue('registered_v', ''); } catch (e) { /* 무시 */ }
    if (reg !== '6.1') {
      setTimeout(() => {
        updateJsonFile('data/collector.json', (all) => {
          all = all && typeof all === 'object' && !all.version ? all : {};
          all[BROWSER] = Object.assign(all[BROWSER] || {}, { registered: new Date().toISOString(), version: GM_info && GM_info.script ? GM_info.script.version : '' });
          return all;
        }, `수집 브라우저 등록 (${BROWSER_KO})`).then(() => { try { GM_setValue('registered_v', '6.1'); } catch (e) { /* 무시 */ } }).catch(() => {});
      }, 3000);
    }
  }
  if (isDashboard) {
    const reply = (msg) => window.postMessage(Object.assign({ from: 'cs-tracker' }, msg), '*');
    window.addEventListener('message', async (ev) => {
      const m = ev.data;
      if (!m || m.from !== 'cs-dashboard') return;
      if (m.type === 'ping') {
        let lb = 0, lu = 0;
        try { lb = GM_getValue('login_block_at', 0) || 0; lu = GM_getValue('login_block_until', 0) || 0; } catch (e) { /* 무시 */ }
        let skip = {};
        try { skip = GM_getValue('login_skip', {}) || {}; } catch (e) { /* 무시 */ }
        const skipList = Object.values(skip).filter((x) => x && x.until > Date.now());
        reply({ type: 'pong', token: GITHUB_TOKEN, loginBlockAt: lb, loginBlockUntil: lu, loginSkip: skipList, trackerVersion: '6.4' });
        return;
      }
      if (m.type === 'diag') {
        // 문제 확인용: 최근 정리 결과, 쉬는 상태, 실패 기록
        const now = Date.now();
        const fails = [];
        const opens = [];
        GM_listValues().forEach((k) => {
          if (k.startsWith('fail_') || k.startsWith('ffail_')) { const x = GM_getValue(k); if (x && now - x.t < 3 * 3600000) fails.push(Object.assign({ no: k }, x)); }
          if (k.startsWith('open_')) { const t = GM_getValue(k, 0); if (now - t < 3 * 3600000) opens.push(t); }
        });
        reply({ type: 'diagResult', v: '6.4', lastReport: GM_getValue('last_report', null), lastReportSent: GM_getValue('last_report_sent', null), notifyErr: GM_getValue('last_notify_err', null), ssBlockUntil: GM_getValue('ss_block_until', 0), loginBlockUntil: GM_getValue('login_block_until', 0), alertAt: { down: GM_getValue('alert_at_down', 0), captcha: GM_getValue('alert_at_captcha', 0) }, pending: pendingKeys().length, runCounts: GM_getValue('run_counts', []), fails, opensCount: opens.length, oldFailLog: (GM_getValue('fail_log', []) || []).filter((x) => now - x.t < 6 * 3600000) });
        return;
      }
      if (m.type === 'testNotify') {
        const ok = await notifyPhone('알림 테스트', '판매량 추적 수집 PC에서 보낸 테스트 알림이에요. 이게 보이면 로그인 풀림 알림도 이렇게 와요.');
        reply({ type: 'notifyResult', ok, hasTopic: !!NTFY_TOPIC, err: ok ? '' : (lastNotifyErr || (NTFY_TOPIC ? '' : '알림 이름 없음')) });
        return;
      }
      if (m.type === 'flushNow') {
        // Ver5.5: '빠진 상품 채우기'가 모은 대기열을 지금 깃허브에 올림 (창 안 닫음)
        const keys = pendingKeys();
        const entries = keys.map((k) => GM_getValue(k)).filter(Boolean);
        if (!entries.length) { reply({ type: 'flushDone', ok: true, n: 0 }); return; }
        try {
          await uploadEntries(entries);
          keys.forEach((k) => GM_deleteValue(k));
          reply({ type: 'flushDone', ok: true, n: entries.length });
        } catch (e) {
          reply({ type: 'flushDone', ok: false, n: entries.length, error: String((e && e.message) || e) });
        }
        return;
      }
      if (m.type === 'pendingCount') { reply({ type: 'pendingCount', n: pendingKeys().length }); return; }
      if (m.type === 'setSecrets') {
        // Ver5.4: 탬퍼몽키 편집 화면을 열지 않고 대시보드에서 연결 코드(토큰)·알림 이름을 넣음
        try {
          const t = String(m.token || '').trim();
          const n = cleanTopic(m.topic);
          if (t) GM_setValue('saved_github_token', t);
          if (n) GM_setValue('saved_ntfy_topic', n);
          reply({ type: 'secretsSaved', ok: !!t || !!n });
        } catch (e) { reply({ type: 'secretsSaved', ok: false }); }
        return;
      }
      if (m.type === 'clearLoginBlock') {
        try { GM_setValue('login_block_until', 0); GM_setValue('login_block_at', 0); GM_setValue('login_skip', {}); GM_setValue('login_hits', []); } catch (e) { /* 무시 */ }
        reply({ type: 'loginBlockCleared' });
        return;
      }
      if (m.type === 'units' && m.map) { unitMap = m.map; try { GM_setValue('unitMap', unitMap); } catch (e) { /* 무시 */ } return; }
      if (m.type === 'saveCategories') {
        try {
          const changes = m.changes || {};
          let result = {};
          await updateJsonFile(
            'data/categories.json',
            (obj) => { result = Object.assign(obj, changes); return result; },
            '업체 분류 변경'
          );
          reply({ type: 'categoriesSaved', ok: true, categories: result });
        } catch (e) {
          reply({ type: 'categoriesSaved', ok: false, error: String((e && e.message) || e) });
        }
        return;
      }
      if (m.type === 'approve') {
        try {
          let result = {};
          const ids = m.ids || [];
          await updateJsonFile(
            'data/approved.json',
            (obj) => {
              ids.forEach((id) => {
                if (m.on) obj[id] = ymd(new Date());
                else delete obj[id];
              });
              result = obj;
              return obj;
            },
            `판매 인정 ${m.on ? '추가' : '취소'} ${ids.length}건`
          );
          reply({ type: 'approved', ok: true, approved: result });
        } catch (e) {
          reply({ type: 'approved', ok: false, error: String((e && e.message) || e) });
        }
      }
    });
    reply({ type: 'pong', token: GITHUB_TOKEN, trackerVersion: '6.4' });
    return;
  }

  const originalFetch = window.fetch;
  window.fetch = function (...args) {
    const req = args[0];
    const url = typeof req === 'string' ? req : req && req.url;
    const promise = originalFetch.apply(this, args);
    if (url && API_PATTERN.test(url)) {
      promise
        .then((res) => res.clone().json())
        .then((data) => {
          const m = url.match(API_PATTERN);
          handleStockData(m[1], data);
        })
        .catch(() => {});
    }
    return promise;
  };

  const OrigXHR = window.XMLHttpRequest;
  const origOpen = OrigXHR.prototype.open;
  const origSend = OrigXHR.prototype.send;
  OrigXHR.prototype.open = function (method, url, ...rest) {
    this._trackedUrl = url;
    return origOpen.call(this, method, url, ...rest);
  };
  OrigXHR.prototype.send = function (...args) {
    this.addEventListener('load', function () {
      if (this._trackedUrl && API_PATTERN.test(this._trackedUrl)) {
        try {
          const data = JSON.parse(this.responseText);
          const m = this._trackedUrl.match(API_PATTERN);
          handleStockData(m[1], data);
        } catch (e) {
          /* ignore */
        }
      }
    });
    return origSend.apply(this, args);
  };
})();
