let CATEGORIES = {};
const CAT_COLORS = ['badge-blue','badge-red','badge-yellow','badge-gray'];
const SCALE_LABELS = { small:'小', medium:'中', large:'大' };

let allVideos = [];
let currentMode = 'search';
let currentMonth = new Date();
currentMonth.setDate(1);

const MIN_MONTH = new Date(2020, 11, 1); // 2020年12月

// ─── シリーズ状態 ────────────────────────────────────────
let seriesOrder = [];        // series.json の並び順（名前のみ）
let seriesMeta = {};         // name → { completed: bool }
let seriesCatFilter = '';    // '' = すべて
let seriesStatusFilter = 'all'; // 'all' | 'completed' | 'ongoing'
let seriesShowExternal = true; // 他チャンネルコンテンツを含めるか

// ─── 検索状態 ────────────────────────────────────────────
let searchSort = 'desc';   // 'desc' | 'asc'
let searchView = 'large';  // 'large' | 'small'
let searchCat = '';        // '' = すべて
let searchScale = '';      // '' = すべて
let searchShowExternal = true; // 他チャンネルコンテンツを含めるか

// ─── カレンダー制御 ──────────────────────────────────────
let MAX_MONTH = null; // 動画ロード後に最新コンテンツの月で上書きされる

function maxMonth() {
  const d = MAX_MONTH ? new Date(MAX_MONTH) : new Date();
  d.setDate(1);
  return d;
}

function isSameMonth(a, b) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth();
}

function clampMonth() {
  if (currentMonth.getFullYear() < MIN_MONTH.getFullYear() ||
      (currentMonth.getFullYear() === MIN_MONTH.getFullYear() && currentMonth.getMonth() < MIN_MONTH.getMonth())) {
    currentMonth = new Date(MIN_MONTH);
  }
  const max = maxMonth();
  if (currentMonth.getFullYear() > max.getFullYear() ||
      (currentMonth.getFullYear() === max.getFullYear() && currentMonth.getMonth() > max.getMonth())) {
    currentMonth = new Date(max);
  }
}

function updateNavBtns() {
  const atMin = isSameMonth(currentMonth, MIN_MONTH);
  const atMax = isSameMonth(currentMonth, maxMonth());
  document.getElementById('cal-first').disabled = atMin;
  document.getElementById('cal-prev-year').disabled = atMin;
  document.getElementById('cal-prev').disabled = atMin;
  document.getElementById('cal-next').disabled = atMax;
  document.getElementById('cal-next-year').disabled = atMax;
  document.getElementById('cal-last').disabled = atMax;
}

// ─── ユーティリティ ──────────────────────────────────────
function thumbUrl(id) {
  return `https://img.youtube.com/vi/${id}/mqdefault.jpg`;
}

// ─── サムネ遅延読み込み ──────────────────────────────────
// native loading="lazy" doesn't defer correctly for images inserted while
// their ancestor tab panel is display:none, so thumbs are loaded manually
// via IntersectionObserver once the element scrolls near the viewport.
const BLANK_THUMB = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBTAA7';

let thumbObserver = null;
function getThumbObserver() {
  if (!thumbObserver && 'IntersectionObserver' in window) {
    thumbObserver = new IntersectionObserver((entries) => {
      entries.forEach(entry => {
        if (!entry.isIntersecting) return;
        const img = entry.target;
        if (img.dataset.src) {
          img.src = img.dataset.src;
          img.removeAttribute('data-src');
        }
        thumbObserver.unobserve(img);
      });
    }, { rootMargin: '500px' });
  }
  return thumbObserver;
}

function observeLazyThumbs(container) {
  const imgs = container.querySelectorAll('img[data-src]');
  const observer = getThumbObserver();
  imgs.forEach(img => {
    if (observer) {
      observer.observe(img);
    } else {
      img.src = img.dataset.src;
      img.removeAttribute('data-src');
    }
  });
}

function thumbImg(className, id, title, external) {
  if (!external) {
    return `<img class="${className}" src="${BLANK_THUMB}" data-src="${thumbUrl(id)}" alt="${title}">`;
  }
  // 他チャンネルのコンテンツ: 占有領域(className側の寸法)はそのままに、
  // 画像自体を一回り小さく縁取り、チップで明示する。
  return `<span class="${className} thumb-frame">` +
    `<img class="thumb-frame-img" src="${BLANK_THUMB}" data-src="${thumbUrl(id)}" alt="${title}">` +
    `<span class="thumb-chip">他チャンネル</span>` +
    `</span>`;
}

// ─── 段階的レンダリング ──────────────────────────────────
// 検索/シリーズ一覧は最大1600件超になり得るため、一度に innerHTML すると
// 初期表示がブロックされる。画面を埋める分だけ即時描画し、残りは
// requestIdleCallback で少しずつ追加することで体感速度を改善する。
let renderToken = 0;

function scheduleIdle(fn) {
  if ('requestIdleCallback' in window) return requestIdleCallback(fn, { timeout: 200 });
  return setTimeout(fn, 0);
}

function htmlToFragment(html) {
  const tmp = document.createElement('div');
  tmp.innerHTML = html;
  const frag = document.createDocumentFragment();
  while (tmp.firstChild) frag.appendChild(tmp.firstChild);
  return frag;
}

// ─── 検索結果の無限スクロール読み込み ──────────────────────
// カテゴリ・検索は最大1600件超になり得るため、200件ずつ描画し、
// 一覧の末尾付近までスクロールしたら次の200件を追加する。
// スクロール位置を直接判定する方式（末尾に番兵要素を置いて
// IntersectionObserver で検知する方式は、環境によって再発火しない
// ケースが確認できたため採用しない）。
const SEARCH_BATCH_SIZE = 200;
const SEARCH_LOAD_MARGIN = 800; // 残りこの距離(px)まで来たら次を読み込む
let searchItems = [];
let searchLoaded = 0;
let searchScrollListenerAttached = false;
let searchScrollTicking = false;

function appendNextSearchBatch() {
  const grid = document.getElementById('search-results');
  if (!grid) return;

  const next = searchItems.slice(searchLoaded, searchLoaded + SEARCH_BATCH_SIZE);
  if (!next.length) return;

  const frag = htmlToFragment(next.map(videoCardHTML).join(''));
  observeLazyThumbs(frag);
  grid.appendChild(frag);
  searchLoaded += next.length;

  // 追加後もまだ画面が埋まっていない（大画面など）場合に備えて再チェック
  requestAnimationFrame(maybeLoadMoreSearch);
}

function maybeLoadMoreSearch() {
  if (currentMode !== 'search') return;
  if (searchLoaded >= searchItems.length) return;
  const distanceToBottom = document.documentElement.scrollHeight - (window.scrollY + window.innerHeight);
  if (distanceToBottom < SEARCH_LOAD_MARGIN) {
    appendNextSearchBatch();
  }
}

function ensureSearchScrollListener() {
  if (searchScrollListenerAttached) return;
  searchScrollListenerAttached = true;
  const onScroll = () => {
    if (searchScrollTicking) return;
    searchScrollTicking = true;
    requestAnimationFrame(() => {
      maybeLoadMoreSearch();
      searchScrollTicking = false;
    });
  };
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll);
  // 'scroll' events can be missed in some environments (e.g. scroll caused
  // by keyboard/assistive nav, or delivery quirks in certain browsers), so
  // a cheap periodic check backs up the event listener.
  setInterval(maybeLoadMoreSearch, 400);
}

function renderSearchInfinite(grid, items) {
  searchItems = items;
  searchLoaded = 0;
  grid.innerHTML = '';
  ensureSearchScrollListener();
  appendNextSearchBatch();
}

function renderChunked(container, items, toHTML, { firstChunk = 40, chunkSize = 150 } = {}) {
  const token = ++renderToken;
  container.innerHTML = '';

  const first = items.slice(0, firstChunk);
  container.appendChild(htmlToFragment(first.map(toHTML).join('')));
  observeLazyThumbs(container);

  let i = firstChunk;
  (function step() {
    if (token !== renderToken || i >= items.length) return;
    scheduleIdle(() => {
      if (token !== renderToken) return;
      const next = items.slice(i, i + chunkSize);
      const frag = htmlToFragment(next.map(toHTML).join(''));
      observeLazyThumbs(frag);
      container.appendChild(frag);
      i += chunkSize;
      step();
    });
  })();
}

function fmtDate(iso) {
  const d = new Date(iso);
  return `${d.getFullYear()}/${String(d.getMonth()+1).padStart(2,'0')}/${String(d.getDate()).padStart(2,'0')}`;
}

function videoDate(v) {
  return v.streamStartedAt || v.publishedAt;
}

// ─── CALENDAR MODE ───────────────────────────────────────
function renderCalendar() {
  const y = currentMonth.getFullYear();
  const m = currentMonth.getMonth();
  document.getElementById('cal-month-label').textContent = `${y}年 ${m+1}月`;

  const firstDay = new Date(y, m, 1).getDay();
  const daysInMonth = new Date(y, m+1, 0).getDate();
  const daysInPrevMonth = new Date(y, m, 0).getDate();
  const today = new Date();

  const byDate = {};
  allVideos.forEach(v => {
    const d = new Date(videoDate(v));
    if (d.getFullYear() === y && d.getMonth() === m) {
      const key = d.getDate();
      if (!byDate[key]) byDate[key] = [];
      byDate[key].push(v);
    }
  });

  const grid = document.getElementById('cal-grid');
  grid.innerHTML = '';

  let cells = [];
  for (let i = firstDay - 1; i >= 0; i--) cells.push({ day: daysInPrevMonth - i, cur: false });
  for (let i = 1; i <= daysInMonth; i++) cells.push({ day: i, cur: true });
  while (cells.length % 7 !== 0) cells.push({ day: cells.length - daysInMonth - firstDay + 2, cur: false });

  cells.forEach(cell => {
    const div = document.createElement('div');
    div.className = 'cal-cell' + (!cell.cur ? ' other-month' : '');
    const isToday = cell.cur && today.getFullYear()===y && today.getMonth()===m && today.getDate()===cell.day;
    if (isToday) div.classList.add('today');
    if (cell.cur && byDate[cell.day]?.some(v => v.scale === 'large')) div.classList.add('has-large');
    div.innerHTML = `<div class="cal-date-num">${cell.day}</div>`;
    if (cell.cur && byDate[cell.day]) {
      byDate[cell.day].forEach(v => {
        div.innerHTML += `
          <a class="cal-thumb-wrap" href="${v.url}" target="_blank" rel="noopener">
            ${thumbImg('cal-thumb', v.id, v.title, v.external)}
            <span class="cal-thumb-title">${v.title}</span>
          </a>`;
      });
    }
    grid.appendChild(div);
  });

  observeLazyThumbs(grid);
}

// ─── SERIES MODE ─────────────────────────────────────────
function buildSeriesCatFilter() {
  const grouped = {};
  allVideos.forEach(v => {
    if (v.series) {
      if (!grouped[v.series]) grouped[v.series] = [];
      grouped[v.series].push(v);
    }
  });
  Object.values(grouped).forEach(vs => vs.sort((a,b) => videoDate(a).localeCompare(videoDate(b))));

  const catSet = new Set();
  Object.values(grouped).forEach(vs => { if (vs[0]?.category) catSet.add(vs[0].category); });

  const row = document.getElementById('series-cat-row');
  row.innerHTML = '<span class="filter-label">カテゴリ：</span>';

  const allBtn = document.createElement('button');
  allBtn.className = 'filter-btn active';
  allBtn.textContent = 'すべて';
  allBtn.addEventListener('click', () => {
    seriesCatFilter = '';
    row.querySelectorAll('.filter-btn').forEach(b => b.classList.toggle('active', b === allBtn));
    if (currentMode === 'series') renderSeries();
  });
  row.appendChild(allBtn);

  catSet.forEach(cat => {
    const info = CATEGORIES[cat] || { label: cat };
    const btn = document.createElement('button');
    btn.className = 'filter-btn';
    btn.dataset.cat = cat;
    btn.textContent = info.label;
    btn.addEventListener('click', () => {
      seriesCatFilter = cat;
      row.querySelectorAll('.filter-btn').forEach(b => b.classList.toggle('active', (b.dataset.cat || '') === cat));
      if (currentMode === 'series') renderSeries();
    });
    row.appendChild(btn);
  });
}

function renderSeries() {
  const container = document.getElementById('series-container');
  const grouped = {};

  const pool = seriesShowExternal ? allVideos : allVideos.filter(v => !v.external);
  pool.forEach(v => {
    if (v.series) {
      if (!grouped[v.series]) grouped[v.series] = [];
      grouped[v.series].push(v);
    }
  });
  Object.values(grouped).forEach(vs => vs.sort((a,b) => videoDate(a).localeCompare(videoDate(b))));

  // seriesOrder の順に並べ、そこにないシリーズを末尾に追加
  let ordered = seriesOrder.filter(n => grouped[n]);
  Object.keys(grouped).forEach(n => { if (!ordered.includes(n)) ordered.push(n); });

  // フィルター適用
  ordered = ordered.filter(name => {
    const part1 = grouped[name][0];
    const meta = seriesMeta[name] || { completed: false };
    if (seriesCatFilter && part1.category !== seriesCatFilter) return false;
    if (seriesStatusFilter === 'completed' && !meta.completed) return false;
    if (seriesStatusFilter === 'ongoing' && meta.completed) return false;
    return true;
  });

  if (!ordered.length) {
    container.innerHTML = '<p style="color:var(--text-muted);padding:1rem">該当するシリーズがありません。</p>';
    return;
  }

  function seriesRowHTML(name) {
    const videos = grouped[name];
    const part1 = videos[0];
    const rest = videos.slice(1);
    const meta = seriesMeta[name] || { completed: false };
    const cat = CATEGORIES[part1.category] || { label: part1.category || '未分類', color: 'badge-gray' };

    return `
      <div class="series-row">
        <div class="series-rep">
          <a class="series-rep-thumb-wrap" href="${part1.url}" target="_blank" rel="noopener">
            ${thumbImg('series-rep-thumb', part1.id, part1.title, part1.external)}
          </a>
          <div class="series-rep-info">
            <div class="series-rep-name">${name}</div>
            <div class="series-rep-meta">
              <span class="badge ${cat.color}">${cat.label}</span>
              ${meta.completed ? '<span class="badge badge-gray">完結</span>' : ''}
              <span class="text-muted text-xs">${videos.length}本</span>
            </div>
          </div>
        </div>
        <div class="series-rest">
          ${rest.length
            ? rest.map(v => `
                <a class="series-mini" href="${v.url}" target="_blank" rel="noopener">
                  ${thumbImg('series-mini-thumb', v.id, v.title, v.external)}
                  <div class="series-mini-title">${v.title}</div>
                </a>`).join('')
            : '<span style="color:var(--text-muted);font-size:0.8rem;padding:0.25rem;align-self:center;">1本のみ</span>'}
        </div>
      </div>`;
  }

  renderChunked(container, ordered, seriesRowHTML, { firstChunk: 8, chunkSize: 20 });
}

// ─── CATEGORY / SEARCH MODE ──────────────────────────────
function resetSearch() {
  document.getElementById('search-q').value = '';
  document.getElementById('date-from').value = '';
  document.getElementById('date-to').value = '';
  searchCat = '';
  searchScale = '';
  searchShowExternal = true;
  document.querySelectorAll('.cat-filter-btn').forEach(b => b.classList.toggle('active', (b.dataset.cat || '') === ''));
  document.querySelectorAll('.scale-filter-btn').forEach(b => b.classList.toggle('active', (b.dataset.scale || '') === ''));
  setToggleBtn(document.getElementById('search-external-toggle'), true);
  applySearch();
}

function setToggleBtn(btn, on) {
  if (!btn) return;
  btn.setAttribute('aria-pressed', String(on));
  btn.classList.toggle('active', on);
  btn.textContent = on ? '表示' : '非表示';
}

function renderSearch() {
  applySearch();
}

function applySearch() {
  const q = document.getElementById('search-q').value.toLowerCase().trim();
  const dateFrom = document.getElementById('date-from').value;
  const dateTo = document.getElementById('date-to').value;

  let results = allVideos;
  if (!searchShowExternal) results = results.filter(v => !v.external);
  if (searchCat) results = results.filter(v => v.category === searchCat);
  if (searchScale) results = results.filter(v => v.scale === searchScale);
  if (q) results = results.filter(v => v.title.toLowerCase().includes(q) || (v.description || '').toLowerCase().includes(q));
  if (dateFrom) results = results.filter(v => videoDate(v) >= dateFrom);
  if (dateTo) results = results.filter(v => videoDate(v) <= dateTo + 'T99');

  results = [...results].sort((a, b) =>
    searchSort === 'asc'
      ? videoDate(a).localeCompare(videoDate(b))
      : videoDate(b).localeCompare(videoDate(a))
  );

  const grid = document.getElementById('search-results');
  grid.className = 'video-grid' + (searchView === 'small' ? ' compact' : '');
  if (results.length) {
    renderSearchInfinite(grid, results);
  } else {
    searchItems = [];
    searchLoaded = 0;
    grid.innerHTML = '<p style="color:var(--text-muted);padding:1rem">該当するコンテンツがありません。</p>';
  }

  document.getElementById('search-count').textContent = `${results.length}件`;
}

function videoCardHTML(v) {
  const cat = CATEGORIES[v.category] || { label: v.category, color: 'badge-gray' };
  return `
    <a class="video-card" href="${v.url}" target="_blank" rel="noopener">
      ${thumbImg('video-thumb', v.id, v.title, v.external)}
      <div class="video-info">
        <div class="video-title">${v.title}</div>
        <div class="video-meta">
          <span class="badge ${cat.color}">${cat.label}</span>
          ${v.scale ? `<span class="badge badge-gray">${SCALE_LABELS[v.scale]||v.scale}</span>` : ''}
          <span class="video-date">${fmtDate(videoDate(v))}</span>
        </div>
      </div>
    </a>`;
}

const MODES = ['search', 'series', 'calendar'];

function switchMode(mode) {
  currentMode = mode;
  document.querySelectorAll('.mode-tab').forEach(t => t.classList.toggle('active', t.dataset.mode === mode));
  document.getElementById('view-calendar').classList.toggle('hidden', mode !== 'calendar');
  document.getElementById('view-series').classList.toggle('hidden', mode !== 'series');
  document.getElementById('view-search').classList.toggle('hidden', mode !== 'search');

  // reflect the active tab in the URL hash so a reload restores it;
  // 'search' is the default landing tab, so it stays hash-less
  const hash = mode === 'search' ? '' : '#' + mode;
  if (location.hash !== hash) history.replaceState(null, '', location.pathname + location.search + hash);

  if (mode === 'calendar') renderCalendar();
  if (mode === 'series') renderSeries();
  if (mode === 'search') renderSearch();
}

document.addEventListener('DOMContentLoaded', () => {
  // モード切り替え
  document.querySelectorAll('.mode-tab').forEach(btn => {
    btn.addEventListener('click', () => switchMode(btn.dataset.mode));
  });

  // カレンダーナビ
  document.getElementById('cal-first').addEventListener('click', () => {
    currentMonth = new Date(MIN_MONTH);
    renderCalendar(); updateNavBtns();
  });
  document.getElementById('cal-prev-year').addEventListener('click', () => {
    currentMonth.setFullYear(currentMonth.getFullYear() - 1);
    clampMonth(); renderCalendar(); updateNavBtns();
  });
  document.getElementById('cal-prev').addEventListener('click', () => {
    currentMonth.setMonth(currentMonth.getMonth() - 1);
    clampMonth(); renderCalendar(); updateNavBtns();
  });
  document.getElementById('cal-next').addEventListener('click', () => {
    currentMonth.setMonth(currentMonth.getMonth() + 1);
    clampMonth(); renderCalendar(); updateNavBtns();
  });
  document.getElementById('cal-next-year').addEventListener('click', () => {
    currentMonth.setFullYear(currentMonth.getFullYear() + 1);
    clampMonth(); renderCalendar(); updateNavBtns();
  });
  document.getElementById('cal-last').addEventListener('click', () => {
    currentMonth = maxMonth();
    renderCalendar(); updateNavBtns();
  });

  // 検索イベント（入力欄）
  ['search-q','date-from','date-to'].forEach(id => {
    document.getElementById(id)?.addEventListener('input', () => {
      if (currentMode === 'search') applySearch();
    });
  });

  // 規模フィルターボタン
  document.querySelectorAll('.scale-filter-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      searchScale = btn.dataset.scale;
      document.querySelectorAll('.scale-filter-btn').forEach(b => b.classList.toggle('active', b === btn));
      if (currentMode === 'search') applySearch();
    });
  });

  // 並び順ボタン
  document.querySelectorAll('.sort-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      searchSort = btn.dataset.sort;
      document.querySelectorAll('.sort-btn').forEach(b => b.classList.toggle('active', b === btn));
      if (currentMode === 'search') applySearch();
    });
  });

  // 表示サイズボタン
  document.querySelectorAll('.view-size-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      searchView = btn.dataset.size;
      document.querySelectorAll('.view-size-btn').forEach(b => b.classList.toggle('active', b === btn));
      if (currentMode === 'search') applySearch();
    });
  });

  // シリーズ状態フィルター
  document.querySelectorAll('.series-status-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      seriesStatusFilter = btn.dataset.status;
      document.querySelectorAll('.series-status-btn').forEach(b => b.classList.toggle('active', b === btn));
      if (currentMode === 'series') renderSeries();
    });
  });

  // 他チャンネル表示トグル（検索／シリーズ）
  document.getElementById('search-external-toggle')?.addEventListener('click', function() {
    searchShowExternal = !searchShowExternal;
    setToggleBtn(this, searchShowExternal);
    if (currentMode === 'search') applySearch();
  });
  document.getElementById('series-external-toggle')?.addEventListener('click', function() {
    seriesShowExternal = !seriesShowExternal;
    setToggleBtn(this, seriesShowExternal);
    if (currentMode === 'series') renderSeries();
  });

  // データ読み込み（videos + categories + series を並列）
  Promise.all([
    fetch('data/videos.json').then(r => r.json()),
    fetch('data/video-categories.json').then(r => r.json()),
    fetch('data/series.json').then(r => r.json()),
  ]).then(([vdata, cats, seriesData]) => {
    // カテゴリ構築
    const COLORS = ['badge-blue','badge-red','badge-yellow','badge-gray'];
    const catRow = document.getElementById('cat-filter-row');

    // カテゴリフィルター「すべて」ボタン
    if (catRow) {
      const allCatBtn = document.createElement('button');
      allCatBtn.className = 'filter-btn active cat-filter-btn';
      allCatBtn.textContent = 'すべて';
      allCatBtn.addEventListener('click', () => {
        searchCat = '';
        catRow.querySelectorAll('.filter-btn').forEach(b => b.classList.toggle('active', b === allCatBtn));
        if (currentMode === 'search') applySearch();
      });
      catRow.appendChild(allCatBtn);
    }

    cats.forEach((name, i) => {
      CATEGORIES[name] = { label: name, color: COLORS[i % COLORS.length] };
      if (catRow) {
        const btn = document.createElement('button');
        btn.className = 'filter-btn cat-filter-btn';
        btn.dataset.cat = name;
        btn.textContent = name;
        btn.addEventListener('click', () => {
          searchCat = name;
          catRow.querySelectorAll('.filter-btn').forEach(b => b.classList.toggle('active', (b.dataset.cat || '') === name));
          if (currentMode === 'search') applySearch();
        });
        catRow.appendChild(btn);
      }
    });

    // シリーズ状態構築（文字列配列・オブジェクト配列どちらにも対応）
    seriesData.forEach(s => {
      const name = typeof s === 'string' ? s : s.name;
      const completed = typeof s === 'object' && s.completed === true;
      seriesOrder.push(name);
      seriesMeta[name] = { completed };
    });

    allVideos = (vdata.videos || []).sort((a,b) => videoDate(b).localeCompare(videoDate(a)));

    // 最新コンテンツの月をカレンダー上限に設定（配信枠の予定日も考慮）
    const latestDate = allVideos.reduce((max, v) => {
      const d = new Date(videoDate(v));
      return d > max ? d : max;
    }, new Date(0));
    if (latestDate > new Date()) MAX_MONTH = latestDate;

    buildSeriesCatFilter();
    const initialMode = MODES.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'search';
    switchMode(initialMode);
    updateNavBtns();
  });
});
