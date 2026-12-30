    // ===== 时间轴纪年 =====
    let MING_ERAS = [];
    let MING_EVENTS = {};
    let MING_COMPARE = {};
    let episodeMapDefaults = {};
    let chronologyDataPromise = null;

    function isValidChronologyEras(eras) {
      return Array.isArray(eras) && eras.length > 0 && eras.every(era => era && typeof era === 'object'
        && typeof era.name === 'string' && era.name.trim() && !['__proto__', 'constructor', 'prototype'].includes(era.name.trim())
        && Number.isInteger(era.years) && era.years >= 1 && era.years <= 100
        && Number.isInteger(era.startYear));
    }

    function normalizeChronologyEras(eras) {
      return eras.map(era => ({
        ...era,
        name: String(era.name).trim(),
        emperor: typeof era.emperor === 'string' ? era.emperor : '',
        posthumous: typeof era.posthumous === 'string' ? era.posthumous : '',
        note: typeof era.note === 'string' ? era.note : '',
        mausoleum: typeof era.mausoleum === 'string' ? era.mausoleum : '',
        bio: typeof era.bio === 'string' ? era.bio : '',
        born: Number.isInteger(era.born) ? era.born : null,
        died: Number.isInteger(era.died) ? era.died : null,
        reignStart: Number.isInteger(era.reignStart) ? era.reignStart : era.startYear,
        reignEnd: Number.isInteger(era.reignEnd) ? era.reignEnd : era.startYear + era.years - 1
      }));
    }

    async function ensureChronologyData() {
      if (MING_ERAS.length) return true;
      if (!chronologyDataPromise) {
        chronologyDataPromise = Promise.all([
          fetch('/data/chronology.json').then(response => {
            if (!response.ok) throw new Error('纪年数据读取失败');
            return response.json();
          }),
          fetch('/data/episode-map.json').then(response => (response.ok ? response.json() : {})).catch(() => ({}))
        ]).then(([data, map]) => {
          if (!data || !Array.isArray(data.eras) || !data.eras.length || !data.events || typeof data.events !== 'object') {
            throw new Error('纪年数据格式无效');
          }
          MING_ERAS = normalizeChronologyEras(data.eras);
          MING_EVENTS = data.events;
          MING_COMPARE = data.compare && typeof data.compare === 'object' ? data.compare : {};
          episodeMapDefaults = map && typeof map === 'object' && !Array.isArray(map) ? map : {};
          chronologyCustomData = readJsonStorage(CHRONOLOGY_CUSTOM_KEY, {});
          if (isValidChronologyEras(chronologyCustomData.eras)) {
            MING_ERAS = normalizeChronologyEras(chronologyCustomData.eras);
          }
          if (chronologyCustomData.events && typeof chronologyCustomData.events === 'object' && !Array.isArray(chronologyCustomData.events)) {
            MING_EVENTS = chronologyCustomData.events;
          }
          if (chronologyCustomData.compare && typeof chronologyCustomData.compare === 'object' && !Array.isArray(chronologyCustomData.compare)) {
            MING_COMPARE = chronologyCustomData.compare;
          }
          if (chronologyCustomData.episodeMap && typeof chronologyCustomData.episodeMap === 'object' && !Array.isArray(chronologyCustomData.episodeMap)) {
            episodeMapDefaults = { ...episodeMapDefaults, ...chronologyCustomData.episodeMap };
          }
          return true;
        }).catch(error => {
          chronologyDataPromise = null;
          throw error;
        });
      }
      return chronologyDataPromise;
    }

    const CHRONOLOGY_CATEGORY_CLASS = { '政治': 'politics', '军事': 'military', '文化': 'culture', '灾异': 'disaster' };
    const CHINESE_DIGITS = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
    const HEAVENLY_STEMS = '甲乙丙丁戊己庚辛壬癸';
    const EARTHLY_BRANCHES = '子丑寅卯辰巳午未申酉戌亥';
    const ZODIAC_ANIMALS = '鼠牛虎兔龙蛇马羊猴鸡狗猪';

    function chineseYearOrdinal(year) {
      if (year === 1) return '元';
      if (year < 10) return CHINESE_DIGITS[year];
      if (year < 20) return '十' + (year % 10 ? CHINESE_DIGITS[year % 10] : '');
      const tens = Math.floor(year / 10);
      const ones = year % 10;
      return CHINESE_DIGITS[tens] + '十' + (ones ? CHINESE_DIGITS[ones] : '');
    }

    function parseChineseYearNumber(text) {
      const raw = String(text == null ? '' : text).trim();
      if (/^\d+$/.test(raw)) return Number(raw);
      if (raw === '元') return 1;
      if (!/^[一二三四五六七八九十]+$/.test(raw)) return NaN;
      if (raw === '十') return 10;
      if (raw.includes('十')) {
        const [tensPart, onesPart] = raw.split('十');
        const tens = tensPart ? CHINESE_DIGITS.indexOf(tensPart) : 1;
        const ones = onesPart ? CHINESE_DIGITS.indexOf(onesPart) : 0;
        return tens < 0 || ones < 0 ? NaN : tens * 10 + ones;
      }
      const digit = CHINESE_DIGITS.indexOf(raw);
      return digit < 0 ? NaN : digit;
    }

    function eraYearGregorian(era, year) {
      return era.startYear + year - 1;
    }

    function eraYearLabel(eraName, year) {
      return `${eraName}${chineseYearOrdinal(year)}年`;
    }

    function eraYearFullLabel(era, year) {
      return `${eraYearLabel(era.name, year)}(${eraYearGregorian(era, year)})`;
    }

    function ganzhiOfYear(gregorianYear) {
      const offset = ((gregorianYear - 4) % 60 + 60) % 60;
      return HEAVENLY_STEMS[offset % 10] + EARTHLY_BRANCHES[offset % 12];
    }

    function zodiacOfYear(gregorianYear) {
      const offset = ((gregorianYear - 4) % 12 + 12) % 12;
      return ZODIAC_ANIMALS[offset];
    }

    function emperorAgeAt(era, gregorianYear) {
      return Number.isInteger(era.born) ? gregorianYear - era.born : null;
    }

    function formatEmperorLifespan(era) {
      return `${era.born || '不详'}—${era.died || '不详'}`;
    }

    function eraReignLabel(era) {
      return `${era.reignStart}—${era.reignEnd}`;
    }

    function getEraEvents(eraName, year) {
      const eraEvents = MING_EVENTS[eraName];
      if (!eraEvents) return [];
      const events = eraEvents[year];
      return Array.isArray(events) ? events : [];
    }

    function getEraEventCount(eraName) {
      const eraEvents = MING_EVENTS[eraName];
      if (!eraEvents) return 0;
      return Object.values(eraEvents).reduce((sum, list) => sum + (Array.isArray(list) ? list.length : 0), 0);
    }

    function chronologyTotalYears() {
      return MING_ERAS.reduce((sum, era) => sum + era.years, 0);
    }

    function chronologyYearPosition(eraIndex, year) {
      let position = 0;
      for (let i = 0; i < eraIndex; i++) position += MING_ERAS[i].years;
      return position + year - 1;
    }

    function getChronologyYearByPosition(position) {
      if (!Number.isInteger(position) || position < 0 || position >= chronologyTotalYears()) return null;
      let remaining = position;
      for (let eraIndex = 0; eraIndex < MING_ERAS.length; eraIndex++) {
        const era = MING_ERAS[eraIndex];
        if (remaining < era.years) return { eraIndex, year: remaining + 1 };
        remaining -= era.years;
      }
      return null;
    }

    function findConcurrentEraYears(eraIndex, year) {
      const gregorian = eraYearGregorian(MING_ERAS[eraIndex], year);
      const matches = [];
      MING_ERAS.forEach((era, index) => {
        for (let y = 1; y <= era.years; y++) {
          if (index === eraIndex && y === year) continue;
          if (eraYearGregorian(era, y) === gregorian) matches.push(eraYearLabel(era.name, y));
        }
      });
      return matches;
    }

    // ----- 横向对照、创作进度与本地存储 -----
    function readJsonStorage(key, fallback) {
      try {
        const raw = localStorage.getItem(key);
        if (!raw) return fallback;
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : fallback;
      } catch (e) {
        return fallback;
      }
    }

    function writeJsonStorage(key, value) {
      try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {}
    }

    const CHRONOLOGY_PROGRESS_KEY = 'fileManager_chronology_progress_v1';
    const CHRONOLOGY_EPISODE_MAP_KEY = 'fileManager_chronology_episode_map_v1';
    const CHRONOLOGY_STATUSES = [
      { key: 'todo', label: '待写' },
      { key: 'writing', label: '写作中' },
      { key: 'done', label: '已完成' },
      { key: 'proof', label: '待校对' }
    ];
    const CHRONOLOGY_STATUS_LABELS = CHRONOLOGY_STATUSES.reduce((map, item) => { map[item.key] = item.label; return map; }, {});
    let chronologyProgressStore = readJsonStorage(CHRONOLOGY_PROGRESS_KEY, {});
    let chronologyEpisodeMapStore = readJsonStorage(CHRONOLOGY_EPISODE_MAP_KEY, {});
    let chronologyNoteSaveTimer = 0;
    let pendingChronologyNote = null;
    const CHRONOLOGY_CUSTOM_KEY = 'fileManager_chronology_custom_v1';
    let chronologyCustomData = {};
    let chronologyDataManagerOpen = false;

    function saveChronologyCustomSnapshot() {
      const snapshot = { events: MING_EVENTS, compare: MING_COMPARE, episodeMap: episodeMapDefaults };
      if (isValidChronologyEras(chronologyCustomData.eras)) snapshot.eras = chronologyCustomData.eras;
      chronologyCustomData = snapshot;
      writeJsonStorage(CHRONOLOGY_CUSTOM_KEY, chronologyCustomData);
    }

    function refreshChronologyAfterDataChange() {
      if (currentContentView === 'chronology') {
        renderChronologyTimeline();
        if (chronologyState.drawer) renderChronologyDrawer();
      }
      if (globalSearchState.open && globalSearchState.query.trim()) runGlobalSearch();
    }

    function chronologyRootStorageKey() {
      return String(currentRoot || '').toLowerCase();
    }

    function getChronologyProgressMap() {
      const key = chronologyRootStorageKey();
      if (!chronologyProgressStore[key] || typeof chronologyProgressStore[key] !== 'object') chronologyProgressStore[key] = {};
      return chronologyProgressStore[key];
    }

    function getChronologyProgress(era, year) {
      const entry = getChronologyProgressMap()[`${era.name}-${year}`];
      if (!entry || typeof entry !== 'object') return { status: '', note: '' };
      return {
        status: CHRONOLOGY_STATUS_LABELS[entry.status] ? entry.status : '',
        note: typeof entry.note === 'string' ? entry.note : ''
      };
    }

    function setChronologyProgressStatus(era, year, status) {
      const map = getChronologyProgressMap();
      const key = `${era.name}-${year}`;
      const current = getChronologyProgress(era, year);
      const nextStatus = CHRONOLOGY_STATUS_LABELS[status] ? status : '';
      if (!nextStatus && !current.note) delete map[key];
      else map[key] = { status: nextStatus, note: current.note };
      writeJsonStorage(CHRONOLOGY_PROGRESS_KEY, chronologyProgressStore);
    }

    function setChronologyProgressNote(era, year, note) {
      const map = getChronologyProgressMap();
      const key = `${era.name}-${year}`;
      const current = getChronologyProgress(era, year);
      const nextNote = String(note || '').slice(0, 600);
      if (!current.status && !nextNote) delete map[key];
      else map[key] = { status: current.status, note: nextNote };
      writeJsonStorage(CHRONOLOGY_PROGRESS_KEY, chronologyProgressStore);
    }

    function getChronologyProgressSummary(era) {
      const map = getChronologyProgressMap();
      const summary = { todo: 0, writing: 0, done: 0, proof: 0, noted: 0, tracked: 0, percent: 0 };
      for (let year = 1; year <= era.years; year++) {
        const entry = map[`${era.name}-${year}`];
        if (!entry || typeof entry !== 'object') continue;
        if (CHRONOLOGY_STATUS_LABELS[entry.status]) summary[entry.status]++;
        if (entry.note) summary.noted++;
      }
      summary.tracked = summary.todo + summary.writing + summary.done + summary.proof;
      summary.percent = Math.round((summary.done / era.years) * 100);
      return summary;
    }

    function getChronologyCompare(era, year) {
      const compare = MING_COMPARE[String(eraYearGregorian(era, year))];
      return compare && typeof compare === 'object' && !Array.isArray(compare) ? compare : {};
    }

    function formatChronologyCompareText(compare) {
      return Object.entries(compare || {}).map(([region, text]) => `${region}：${text}`).join('；');
    }

    function getChronologyEpisodeMapRoot() {
      const key = chronologyRootStorageKey();
      if (!chronologyEpisodeMapStore[key] || typeof chronologyEpisodeMapStore[key] !== 'object') chronologyEpisodeMapStore[key] = {};
      return chronologyEpisodeMapStore[key];
    }

    function getEpisodeMapOverride(folderName) {
      const entry = getChronologyEpisodeMapRoot()[folderName];
      return entry && typeof entry === 'object' ? entry : null;
    }

    function setEpisodeMapOverride(folderName, eraIndex, year) {
      const map = getChronologyEpisodeMapRoot();
      const value = { eraIndex, year };
      if (folderName === '__proto__') Object.defineProperty(map, folderName, { value, writable: true, enumerable: true, configurable: true });
      else map[folderName] = value;
      writeJsonStorage(CHRONOLOGY_EPISODE_MAP_KEY, chronologyEpisodeMapStore);
    }

    function clearEpisodeMapOverride(folderName) {
      const map = getChronologyEpisodeMapRoot();
      if (!Object.prototype.hasOwnProperty.call(map, folderName)) return;
      delete map[folderName];
      writeJsonStorage(CHRONOLOGY_EPISODE_MAP_KEY, chronologyEpisodeMapStore);
    }

    function parseEpisodeMapEntry(entry) {
      if (!entry || typeof entry !== 'object') return null;
      const eraIndex = Number.isInteger(entry.eraIndex) ? entry.eraIndex : MING_ERAS.findIndex(era => era.name === entry.era);
      const year = Number(entry.year);
      if (!Number.isInteger(eraIndex) || eraIndex < 0 || eraIndex >= MING_ERAS.length) return null;
      if (!Number.isInteger(year) || year < 1 || year > MING_ERAS[eraIndex].years) return null;
      return { eraIndex, year };
    }

    function setChronologyButtonActive(active) {
      const button = document.getElementById('chronologyButton');
      if (!button) return;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    }

    function readChronologyViewPreference() {
      try {
        const saved = localStorage.getItem('fileManager_chronology_view');
        if (['overview', 'years', 'events'].includes(saved)) return saved;
      } catch (e) {}
      return 'years';
    }

    const chronologyCollapsedEras = new Set();
    const chronologyState = {
      view: readChronologyViewPreference(),
      query: '',
      drawer: null
    };
    let chronologyDrawerReturnFocus = null;
    let chronologyDrawerReturnSelector = '';
    let chronologySearchTimer = 0;
    let chronologyEpisodeState = { root: '', episodes: [], byEra: new Map(), byYear: new Map(), loaded: false, loading: false, requestId: 0 };

    function setChronologyEraExpanded(index, expanded) {
      if (expanded) chronologyCollapsedEras.delete(index);
      else chronologyCollapsedEras.add(index);
      const section = document.getElementById('chronology-era-' + index);
      if (!section) return;
      section.classList.toggle('is-collapsed', !expanded);
      const toggle = section.querySelector('.chronology-era-toggle');
      if (toggle) toggle.setAttribute('aria-expanded', expanded ? 'true' : 'false');
    }

    function toggleChronologyEra(index) {
      if (chronologyState.view === 'overview') {
        setChronologyView('years', { silent: true });
        setChronologyEraExpanded(index, true);
        scrollChronologyEraIntoView(index);
        return;
      }
      setChronologyEraExpanded(index, chronologyCollapsedEras.has(index));
      updateChronologyScrollIndicator();
    }

    function setAllChronologyEras(expanded) {
      if (expanded) chronologyCollapsedEras.clear();
      else MING_ERAS.forEach((_, index) => chronologyCollapsedEras.add(index));
      document.querySelectorAll('.chronology-era').forEach(section => {
        section.classList.toggle('is-collapsed', !expanded);
        const toggle = section.querySelector('.chronology-era-toggle');
        if (toggle) toggle.setAttribute('aria-expanded', expanded && chronologyState.view !== 'overview' ? 'true' : 'false');
      });
      updateChronologyScrollIndicator();
    }

    function setChronologyView(view, options = {}) {
      if (!['overview', 'years', 'events'].includes(view)) return;
      chronologyState.view = view;
      try { localStorage.setItem('fileManager_chronology_view', view); } catch (e) {}
      const root = document.querySelector('.chronology');
      if (root) root.dataset.view = view;
      document.querySelectorAll('.chronology-view-btn').forEach(button => {
        const active = button.dataset.view === view;
        button.classList.toggle('active', active);
        button.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
      document.querySelectorAll('.chronology-era').forEach(section => {
        const toggle = section.querySelector('.chronology-era-toggle');
        if (!toggle) return;
        const expanded = view !== 'overview' && !section.classList.contains('is-collapsed');
        toggle.setAttribute('aria-expanded', expanded ? 'true' : 'false');
      });
      if (!options.silent) updateChronologyScrollIndicator();
    }

    function escapeRegExpText(text) {
      return String(text == null ? '' : text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }

    function highlightChronologyText(text, terms) {
      const raw = String(text == null ? '' : text);
      if (!terms || !terms.length) return escapeHtml(raw);
      const patternSource = terms
        .filter(Boolean)
        .map(term => escapeRegExpText(term))
        .sort((a, b) => b.length - a.length)
        .join('|');
      if (!patternSource) return escapeHtml(raw);
      const pattern = new RegExp(patternSource, 'gi');
      let result = '';
      let lastIndex = 0;
      raw.replace(pattern, (match, offset) => {
        result += escapeHtml(raw.slice(lastIndex, offset)) + `<mark class="chronology-mark">${escapeHtml(match)}</mark>`;
        lastIndex = offset + match.length;
        return match;
      });
      result += escapeHtml(raw.slice(lastIndex));
      return result;
    }

    // ----- 本地剧集关联 -----
    function resetChronologyEpisodes() {
      chronologyEpisodeState = {
        root: '',
        episodes: [],
        byEra: new Map(),
        byYear: new Map(),
        loaded: false,
        loading: false,
        requestId: chronologyEpisodeState.requestId + 1
      };
    }

    function episodeEraYear(episode) {
      const name = String(episode && episode.name ? episode.name : '');
      const override = parseEpisodeMapEntry(getEpisodeMapOverride(name));
      if (override) return override;
      const defaultEntry = episodeMapDefaults[name] || (episode && episode.episodeNumber != null ? episodeMapDefaults[String(episode.episodeNumber)] : null);
      const mapped = parseEpisodeMapEntry(defaultEntry);
      if (mapped) return mapped;
      const eraIndex = MING_ERAS.findIndex(era => name.includes(era.name));
      if (eraIndex < 0) return null;
      const era = MING_ERAS[eraIndex];
      let year = NaN;
      const eraPattern = escapeRegExpText(era.name);
      const afterEra = name.match(new RegExp(`${eraPattern}\\s*(元|[一二三四五六七八九十百\\d]+)年`));
      if (afterEra) year = parseChineseYearNumber(afterEra[1]);
      if (!Number.isInteger(year)) {
        const boundary = name.match(/(?:^|[_\-\s])(\d+|[一二三四五六七八九十]+)年(?:[_\-\s]|$)/);
        if (boundary) year = parseChineseYearNumber(boundary[1]);
      }
      if (!Number.isInteger(year) || year < 1 || year > era.years) year = null;
      return { eraIndex, year };
    }

    function buildChronologyEpisodeIndex(episodes) {
      const byEra = new Map();
      const byYear = new Map();
      for (const episode of episodes) {
        const association = episodeEraYear(episode);
        if (!association) {
          delete episode.eraIndex;
          delete episode.eraYear;
          continue;
        }
        episode.eraIndex = association.eraIndex;
        episode.eraYear = association.year;
        if (!byEra.has(association.eraIndex)) byEra.set(association.eraIndex, []);
        byEra.get(association.eraIndex).push(episode);
        if (association.year) {
          const key = `${association.eraIndex}-${association.year}`;
          if (!byYear.has(key)) byYear.set(key, []);
          byYear.get(key).push(episode);
        }
      }
      byEra.forEach(list => list.sort((a, b) => (a.episodeNumber || 0) - (b.episodeNumber || 0)));
      byYear.forEach(list => list.sort((a, b) => (a.episodeNumber || 0) - (b.episodeNumber || 0)));
      return { byEra, byYear };
    }

    let chronologyEpisodeLoadPromise = null;

    async function loadChronologyEpisodes() {
      const root = currentRoot;
      if (!root) return;
      if (chronologyEpisodeState.root === root && chronologyEpisodeState.loaded) return;
      if (chronologyEpisodeState.root === root && chronologyEpisodeState.loading && chronologyEpisodeLoadPromise) return chronologyEpisodeLoadPromise;
      const requestId = chronologyEpisodeState.requestId + 1;
      chronologyEpisodeState = { root, episodes: [], byEra: new Map(), byYear: new Map(), loaded: false, loading: true, requestId };
      const run = (async () => {
        let episodes = null;
        try {
          const response = await fetch(`/api/chronology-episodes?root=${encodeURIComponent(root)}`);
          const payload = await response.json();
          if (requestId !== chronologyEpisodeState.requestId || currentRoot !== root) return;
          if (payload && payload.success && Array.isArray(payload.data)) episodes = payload.data;
        } catch (e) {
          episodes = null;
        }
        if (requestId !== chronologyEpisodeState.requestId || currentRoot !== root) return;
        if (!episodes) {
          chronologyEpisodeState = { root, episodes: [], byEra: new Map(), byYear: new Map(), loaded: false, loading: false, requestId };
          return;
        }
        const index = buildChronologyEpisodeIndex(episodes);
        chronologyEpisodeState = { root, episodes, byEra: index.byEra, byYear: index.byYear, loaded: true, loading: false, requestId };
        if (currentContentView === 'chronology') {
          renderChronologyTimeline();
          if (chronologyState.drawer) {
            const drawer = document.getElementById('chronologyDrawer');
            const hadFocus = drawer && drawer.contains(document.activeElement);
            renderChronologyDrawer();
            if (hadFocus) document.getElementById('chronologyDrawer')?.focus({ preventScroll: true });
          }
        }
      })();
      chronologyEpisodeLoadPromise = run;
      try {
        await run;
      } finally {
        if (chronologyEpisodeLoadPromise === run) chronologyEpisodeLoadPromise = null;
      }
    }

    function getChronologyEraEpisodeSummary(eraIndex) {
      const episodes = chronologyEpisodeState.byEra.get(eraIndex) || [];
      if (!episodes.length) return null;
      const numbers = episodes.map(ep => Number(ep.episodeNumber)).filter(Number.isFinite).sort((a, b) => a - b);
      const range = numbers.length
        ? (numbers[0] === numbers[numbers.length - 1] ? `第${numbers[0]}集` : `第${numbers[0]}–${numbers[numbers.length - 1]}集`)
        : `${episodes.length} 集`;
      const wordCount = episodes.reduce((sum, ep) => sum + (Number(ep.wordCount) || 0), 0);
      const audioCount = episodes.reduce((sum, ep) => sum + (Number(ep.audioCount) || 0), 0);
      return { episodes, range, wordCount, audioCount };
    }

    function rebuildChronologyEpisodeIndex() {
      const index = buildChronologyEpisodeIndex(chronologyEpisodeState.episodes || []);
      chronologyEpisodeState.byEra = index.byEra;
      chronologyEpisodeState.byYear = index.byYear;
    }

    function updateChronologyDrawerProgressControls(status) {
      document.querySelectorAll('#chronologyDrawer .chronology-status-btn').forEach(button => {
        const active = button.dataset.status === status;
        button.classList.toggle('active', active);
        button.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
    }

    function setChronologyStatusFromDrawer(status) {
      const drawer = chronologyState.drawer;
      if (!drawer) return;
      const era = MING_ERAS[drawer.eraIndex];
      if (!era) return;
      const current = getChronologyProgress(era, drawer.year).status;
      const next = current === status ? '' : status;
      setChronologyProgressStatus(era, drawer.year, next);
      updateChronologyDrawerProgressControls(next);
      renderChronologyTimeline();
      const saveHint = document.getElementById('chronologyProgressSave');
      if (saveHint) saveHint.textContent = '已保存';
    }

    function flushChronologyNoteSave() {
      clearTimeout(chronologyNoteSaveTimer);
      chronologyNoteSaveTimer = 0;
      const pending = pendingChronologyNote;
      pendingChronologyNote = null;
      if (!pending) return;
      setChronologyProgressNote(pending.era, pending.year, pending.value);
      if (currentContentView === 'chronology') renderChronologyTimeline();
      const saveHint = document.getElementById('chronologyProgressSave');
      if (saveHint) saveHint.textContent = '已保存';
    }

    function scheduleChronologyNoteSave(value) {
      const drawer = chronologyState.drawer;
      if (!drawer) return;
      const era = MING_ERAS[drawer.eraIndex];
      if (!era) return;
      const targetYear = drawer.year;
      if (pendingChronologyNote && (pendingChronologyNote.era !== era || pendingChronologyNote.year !== targetYear)) {
        flushChronologyNoteSave();
      }
      pendingChronologyNote = { era, year: targetYear, value };
      clearTimeout(chronologyNoteSaveTimer);
      chronologyNoteSaveTimer = setTimeout(flushChronologyNoteSave, 250);
    }

    function linkChronologyEpisodeFromDrawer() {
      const drawer = chronologyState.drawer;
      const select = document.getElementById('chronologyEpisodePicker');
      if (!drawer || !select || !select.value) return;
      const era = MING_ERAS[drawer.eraIndex];
      setEpisodeMapOverride(select.value, drawer.eraIndex, drawer.year);
      rebuildChronologyEpisodeIndex();
      if (currentContentView === 'chronology') {
        renderChronologyTimeline();
        if (chronologyState.drawer) renderChronologyDrawer();
      }
      showToast(`已关联到${eraYearLabel(era.name, drawer.year)}`, 'success');
    }

    function resetChronologyEpisodeFromDrawer(folderName) {
      if (!folderName) return;
      clearEpisodeMapOverride(folderName);
      rebuildChronologyEpisodeIndex();
      if (currentContentView === 'chronology') {
        renderChronologyTimeline();
        if (chronologyState.drawer) renderChronologyDrawer();
      }
      showToast('已恢复自动关联', 'info');
    }

    function locateChronologyEpisode(folderName) {
      if (!folderName) return;
      const found = jumpToTreeItem(folderName, { type: 'directory' });
      if (found) showToast('已在左侧定位剧集文件夹', 'info');
    }

    function openChronologyEpisode(dataset) {
      if (dataset.path && dataset.file) {
        closeChronologyDrawer({ restoreFocus: false });
        previewFile(dataset.path, dataset.file);
        return;
      }
      if (dataset.folder) locateChronologyEpisode(dataset.folder);
    }

    // ----- 纪年数据维护、素材包与缺口检查 -----
    function renderChronologyDataManagerHtml() {
      const eraOptions = MING_ERAS.map((era, index) => `<option value="${index}">${escapeHtml(era.name)}（${era.years} 年）</option>`).join('');
      const categoryOptions = Object.keys(CHRONOLOGY_CATEGORY_CLASS).map(category => `<option value="${escapeHtml(category)}">${escapeHtml(category)}</option>`).join('');
      const eventRows = [];
      MING_ERAS.forEach((era, eraIndex) => {
        for (let year = 1; year <= era.years; year++) {
          getEraEvents(era.name, year).forEach((event, index) => {
            eventRows.push(`<li class="chronology-data-row"><span class="chronology-data-tag">${escapeHtml(eraYearLabel(era.name, year))}</span><span class="chronology-event-cat cat-${CHRONOLOGY_CATEGORY_CLASS[event.category] || 'other'}">${escapeHtml(event.category)}</span><span class="chronology-data-text">${escapeHtml(event.text)}</span><button type="button" class="btn btn-outline btn-xs" data-action="chronology-delete-event" data-era="${eraIndex}" data-year="${year}" data-index="${index}">删除</button></li>`);
          });
        }
      });
      const compareRows = Object.entries(MING_COMPARE).flatMap(([year, regions]) => Object.entries(regions || {}).map(([region, text]) => `<li class="chronology-data-row"><span class="chronology-data-tag">${escapeHtml(year)}</span><span class="chronology-data-tag">${escapeHtml(region)}</span><span class="chronology-data-text">${escapeHtml(text)}</span><button type="button" class="btn btn-outline btn-xs" data-action="chronology-delete-compare" data-year="${escapeHtml(year)}" data-region="${escapeHtml(region)}">删除</button></li>`));
      const mapRows = Object.entries(episodeMapDefaults).map(([key, value]) => {
        const parsed = parseEpisodeMapEntry(value);
        const label = parsed ? eraYearLabel(MING_ERAS[parsed.eraIndex].name, parsed.year) : '无效';
        return `<li class="chronology-data-row"><span class="chronology-data-text">${escapeHtml(key)}</span><span class="chronology-data-tag">${escapeHtml(label)}</span><button type="button" class="btn btn-outline btn-xs" data-action="chronology-delete-default-map" data-key="${escapeHtml(key)}">删除</button></li>`;
      }).join('');
      return `<div class="chronology-data-manager">
        <p class="chronology-data-hint">这里的修改保存在当前浏览器，并可通过“导出 JSON”覆盖项目 <code>data/</code> 下的数据文件；点击“重置本地修改”可恢复文件数据。</p>
        <div class="chronology-data-actions">
          <button type="button" class="btn btn-outline btn-xs" data-action="chronology-export-data">导出 chronology.json</button>
          <button type="button" class="btn btn-outline btn-xs" data-action="chronology-export-map">导出 episode-map.json</button>
          <label class="btn btn-outline btn-xs chronology-import-label">导入 JSON<input type="file" id="chronologyImportInput" accept=".json,application/json" hidden></label>
          <button type="button" class="btn btn-outline btn-xs" data-action="chronology-reset-custom">重置本地修改</button>
        </div>
        <section class="chronology-data-section">
          <h4>新增大事记</h4>
          <div class="chronology-data-form">
            <select id="chronologyEventEra" aria-label="年号">${eraOptions}</select>
            <input type="number" id="chronologyEventYear" min="1" max="60" value="1" aria-label="年份" placeholder="年份">
            <select id="chronologyEventCategory" aria-label="分类">${categoryOptions}</select>
            <input type="text" id="chronologyEventText" maxlength="300" placeholder="大事记内容" aria-label="大事记内容">
            <button type="button" class="btn btn-primary btn-xs" data-action="chronology-add-event">添加</button>
          </div>
        </section>
        <section class="chronology-data-section">
          <h4>大事记（${eventRows.length} 条）</h4>
          <ul class="chronology-data-list">${eventRows.join('') || '<li class="chronology-drawer-empty">暂无大事记</li>'}</ul>
        </section>
        <section class="chronology-data-section">
          <h4>新增横向对照</h4>
          <div class="chronology-data-form">
            <input type="number" id="chronologyCompareYear" min="1300" max="1700" value="1368" aria-label="公历年份" placeholder="公历年份">
            <input type="text" id="chronologyCompareRegion" maxlength="20" placeholder="地区（蒙古 / 朝鲜 / 日本 / 欧洲…）" aria-label="地区">
            <input type="text" id="chronologyCompareText" maxlength="300" placeholder="同年动态" aria-label="同年动态">
            <button type="button" class="btn btn-primary btn-xs" data-action="chronology-add-compare">保存</button>
          </div>
          <ul class="chronology-data-list">${compareRows.join('') || '<li class="chronology-drawer-empty">暂无横向对照</li>'}</ul>
        </section>
        <section class="chronology-data-section">
          <h4>新增默认剧集映射</h4>
          <div class="chronology-data-form">
            <input type="text" id="chronologyMapKey" maxlength="120" placeholder="剧集文件夹名或集数" aria-label="剧集文件夹名或集数">
            <select id="chronologyMapEra" aria-label="年号">${eraOptions}</select>
            <input type="number" id="chronologyMapYear" min="1" max="60" value="1" aria-label="年份" placeholder="年份">
            <button type="button" class="btn btn-primary btn-xs" data-action="chronology-add-default-map">添加</button>
          </div>
          <ul class="chronology-data-list">${mapRows || '<li class="chronology-drawer-empty">暂无默认映射</li>'}</ul>
        </section>
      </div>`;
    }

    function rerenderChronologyDataManager() {
      if (!chronologyDataManagerOpen) return;
      showModal('纪年数据维护', renderChronologyDataManagerHtml(), { wide: true });
    }

    async function openChronologyDataManager() {
      chronologyDataManagerOpen = true;
      try {
        await ensureChronologyData();
      } catch (error) {
        chronologyDataManagerOpen = false;
        return showToast(`纪年数据加载失败：${error.message}`, 'error');
      }
      rerenderChronologyDataManager();
    }

    function addChronologyEventFromManager() {
      const eraIndex = Number(document.getElementById('chronologyEventEra')?.value);
      const year = Number(document.getElementById('chronologyEventYear')?.value);
      const category = document.getElementById('chronologyEventCategory')?.value || '政治';
      const text = String(document.getElementById('chronologyEventText')?.value || '').trim();
      const era = MING_ERAS[eraIndex];
      if (!era || !Number.isInteger(year) || year < 1 || year > era.years) return showToast('年份超出该年号范围', 'error');
      if (!text) return showToast('请输入大事记内容', 'error');
      if (!Object.prototype.hasOwnProperty.call(MING_EVENTS, era.name)) MING_EVENTS[era.name] = {};
      if (!Array.isArray(MING_EVENTS[era.name][year])) MING_EVENTS[era.name][year] = [];
      MING_EVENTS[era.name][year].push({ category, text });
      saveChronologyCustomSnapshot();
      refreshChronologyAfterDataChange();
      rerenderChronologyDataManager();
      showToast('已新增大事记', 'success');
    }

    function deleteChronologyEventFromManager(eraIndex, year, index) {
      const era = MING_ERAS[eraIndex];
      if (!era || !MING_EVENTS[era.name] || !Array.isArray(MING_EVENTS[era.name][year])) return;
      MING_EVENTS[era.name][year].splice(index, 1);
      if (!MING_EVENTS[era.name][year].length) delete MING_EVENTS[era.name][year];
      if (!Object.keys(MING_EVENTS[era.name]).length) delete MING_EVENTS[era.name];
      saveChronologyCustomSnapshot();
      refreshChronologyAfterDataChange();
      rerenderChronologyDataManager();
      showToast('已删除大事记', 'info');
    }

    function saveChronologyCompareFromManager() {
      const year = Number(document.getElementById('chronologyCompareYear')?.value);
      const region = String(document.getElementById('chronologyCompareRegion')?.value || '').trim();
      const text = String(document.getElementById('chronologyCompareText')?.value || '').trim();
      if (!Number.isInteger(year) || year < 1 || year > 3000) return showToast('请输入有效的公历年份', 'error');
      if (!region || !text) return showToast('请填写地区和同年动态', 'error');
      if (!MING_COMPARE[String(year)] || typeof MING_COMPARE[String(year)] !== 'object') MING_COMPARE[String(year)] = {};
      MING_COMPARE[String(year)][region] = text;
      saveChronologyCustomSnapshot();
      refreshChronologyAfterDataChange();
      rerenderChronologyDataManager();
      showToast('已保存横向对照', 'success');
    }

    function deleteChronologyCompareFromManager(year, region) {
      const regions = MING_COMPARE[String(year)];
      if (!regions) return;
      delete regions[region];
      if (!Object.keys(regions).length) delete MING_COMPARE[String(year)];
      saveChronologyCustomSnapshot();
      refreshChronologyAfterDataChange();
      rerenderChronologyDataManager();
      showToast('已删除横向对照', 'info');
    }

    function addChronologyDefaultMapFromManager() {
      const key = String(document.getElementById('chronologyMapKey')?.value || '').trim();
      const eraIndex = Number(document.getElementById('chronologyMapEra')?.value);
      const year = Number(document.getElementById('chronologyMapYear')?.value);
      const era = MING_ERAS[eraIndex];
      if (!key) return showToast('请输入剧集文件夹名或集数', 'error');
      if (['__proto__', 'constructor', 'prototype'].includes(key)) return showToast('无效的剧集名称', 'error');
      if (!era || !Number.isInteger(year) || year < 1 || year > era.years) return showToast('年份超出该年号范围', 'error');
      episodeMapDefaults[key] = { era: era.name, year };
      saveChronologyCustomSnapshot();
      rebuildChronologyEpisodeIndex();
      refreshChronologyAfterDataChange();
      rerenderChronologyDataManager();
      showToast('已添加默认映射', 'success');
    }

    function deleteChronologyDefaultMapFromManager(key) {
      if (!key || !Object.prototype.hasOwnProperty.call(episodeMapDefaults, key)) return;
      delete episodeMapDefaults[key];
      saveChronologyCustomSnapshot();
      rebuildChronologyEpisodeIndex();
      refreshChronologyAfterDataChange();
      rerenderChronologyDataManager();
      showToast('已删除默认映射', 'info');
    }

    async function handleChronologyImportFile(file) {
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('JSON 内容格式无效');
        const isChronologyData = Array.isArray(parsed.eras) || (parsed.events && typeof parsed.events === 'object') || (parsed.compare && typeof parsed.compare === 'object');
        if (isChronologyData) {
          let nextEras = null;
          if (parsed.eras !== undefined) {
            if (!isValidChronologyEras(parsed.eras)) throw new Error('eras 年号数据格式无效');
            nextEras = normalizeChronologyEras(parsed.eras);
          }
          if (parsed.events !== undefined && (!parsed.events || typeof parsed.events !== 'object' || Array.isArray(parsed.events))) {
            throw new Error('events 大事记格式无效');
          }
          if (parsed.compare !== undefined && (!parsed.compare || typeof parsed.compare !== 'object' || Array.isArray(parsed.compare))) {
            throw new Error('compare 横向对照格式无效');
          }
          if (nextEras) {
            MING_ERAS = nextEras;
            chronologyCustomData.eras = MING_ERAS;
          }
          if (parsed.events !== undefined) MING_EVENTS = parsed.events;
          if (parsed.compare !== undefined) MING_COMPARE = parsed.compare;
        } else {
          const validEntries = Object.entries(parsed).filter(([key, value]) => !['__proto__', 'constructor', 'prototype'].includes(key) && parseEpisodeMapEntry(value));
          if (!validEntries.length) throw new Error('未识别到有效的纪年数据或剧集映射');
          validEntries.forEach(([key, value]) => { episodeMapDefaults[key] = value; });
        }
        saveChronologyCustomSnapshot();
        rebuildChronologyEpisodeIndex();
        refreshChronologyAfterDataChange();
        rerenderChronologyDataManager();
        showToast('已导入 JSON 数据', 'success');
      } catch (error) {
        showToast(`导入失败：${error.message}`, 'error');
      }
    }

    async function resetChronologyCustomData() {
      chronologyCustomData = {};
      writeJsonStorage(CHRONOLOGY_CUSTOM_KEY, {});
      chronologyDataPromise = null;
      MING_ERAS = [];
      MING_EVENTS = {};
      MING_COMPARE = {};
      episodeMapDefaults = {};
      try {
        await ensureChronologyData();
        rebuildChronologyEpisodeIndex();
        refreshChronologyAfterDataChange();
        rerenderChronologyDataManager();
        showToast('已重置为项目文件中的数据', 'success');
      } catch (error) {
        showToast(`重新加载失败：${error.message}`, 'error');
      }
    }

    function getChronologyGapSummary() {
      const episodes = chronologyEpisodeState.episodes || [];
      return {
        total: episodes.length,
        unmapped: episodes.filter(episode => !Number.isInteger(episode.eraYear)),
        missingDoc: episodes.filter(episode => !(Number(episode.wordCount) > 0)),
        missingAudio: episodes.filter(episode => !(Number(episode.audioCount) > 0))
      };
    }

    function buildChronologyYearPackText(eraIndex, year) {
      const era = MING_ERAS[eraIndex];
      if (!era || !Number.isInteger(year) || year < 1 || year > era.years) return '';
      const header = [
        `【${eraYearFullLabel(era, year)} · 创作素材包】`,
        `皇帝：${era.emperor} · 在位 ${eraReignLabel(era)} · 生卒 ${formatEmperorLifespan(era)} · 陵寝 ${era.mausoleum}`,
        `谥号：${era.posthumous}${era.note ? `（${era.note}）` : ''}`,
        `简介：${era.bio}`,
        ''
      ].join('\n');
      return `${header}${formatChronologyYearText(eraIndex, year)}`;
    }

    function buildChronologyEraPackText(eraIndex) {
      const era = MING_ERAS[eraIndex];
      if (!era) return '';
      const lines = [
        `# ${era.name}年号素材包`,
        `- 皇帝：${era.emperor}`,
        `- 谥号：${era.posthumous}${era.note ? `（${era.note}）` : ''}`,
        `- 在位：${eraReignLabel(era)} · 生卒：${formatEmperorLifespan(era)} · 陵寝：${era.mausoleum}`,
        `- 简介：${era.bio}`,
        ''
      ];
      for (let year = 1; year <= era.years; year++) {
        const gregorian = eraYearGregorian(era, year);
        lines.push(`## ${eraYearFullLabel(era, year)} · ${ganzhiOfYear(gregorian)}年 · 属${zodiacOfYear(gregorian)}`);
        const progress = getChronologyProgress(era, year);
        if (progress.status || progress.note) lines.push(`- 创作进度：${progress.status ? CHRONOLOGY_STATUS_LABELS[progress.status] : '未标记'}${progress.note ? ` · 备注：${progress.note}` : ''}`);
        const events = getEraEvents(era.name, year);
        events.forEach(event => lines.push(`- [${event.category}] ${event.text}`));
        const compareText = formatChronologyCompareText(getChronologyCompare(era, year));
        if (compareText) lines.push(`- 同年对照：${compareText}`);
        const episodes = chronologyEpisodeState.byYear.get(`${eraIndex}-${year}`) || [];
        episodes.forEach(episode => lines.push(`- 关联剧集：${episode.name}（文档 ${episode.wordCount || 0} · 音频 ${episode.audioCount || 0}）`));
        lines.push('');
      }
      return lines.join('\n');
    }

    function buildChronologyGapSummaryText() {
      const gaps = getChronologyGapSummary();
      const lines = [`剧集缺口检查（共 ${gaps.total} 个剧集文件夹）`, `未映射年份：${gaps.unmapped.length}`];
      gaps.unmapped.forEach(episode => lines.push(`· ${episode.name}`));
      lines.push(`缺少文档：${gaps.missingDoc.length}`);
      gaps.missingDoc.forEach(episode => lines.push(`· ${episode.name}`));
      lines.push(`缺少音频：${gaps.missingAudio.length}`);
      gaps.missingAudio.forEach(episode => lines.push(`· ${episode.name}`));
      return lines.join('\n');
    }

    function renderChronologyPackModalHtml() {
      const eraOptions = MING_ERAS.map((era, index) => `<option value="${index}">${escapeHtml(era.name)}（${era.years} 年）</option>`).join('');
      const gaps = getChronologyGapSummary();
      const list = (items, emptyText) => items.length
        ? `<ul class="chronology-gap-list">${items.slice(0, 12).map(episode => `<li><span>${escapeHtml(episode.name)}</span><button type="button" class="btn btn-outline btn-xs" data-action="chronology-gap-locate" data-folder="${escapeHtml(episode.name)}">定位</button></li>`).join('')}${items.length > 12 ? `<li class="chronology-gap-more">还有 ${items.length - 12} 个…</li>` : ''}</ul>`
        : `<p class="chronology-drawer-empty">${emptyText}</p>`;
      return `<div class="chronology-pack">
        <section class="chronology-pack-section">
          <h4>缺口检查 <span>共 ${gaps.total} 个剧集文件夹</span></h4>
          <div class="chronology-gap-grid">
            <div class="chronology-gap-card"><strong>${gaps.unmapped.length}</strong><span>未映射年份</span></div>
            <div class="chronology-gap-card"><strong>${gaps.missingDoc.length}</strong><span>缺少文档</span></div>
            <div class="chronology-gap-card"><strong>${gaps.missingAudio.length}</strong><span>缺少音频</span></div>
          </div>
          <details class="chronology-gap-details"><summary>未映射年份的剧集</summary>${list(gaps.unmapped, '全部剧集都已关联到年份')}</details>
          <details class="chronology-gap-details"><summary>缺少 Word 文档的剧集</summary>${list(gaps.missingDoc, '所有剧集都已有文档')}</details>
          <details class="chronology-gap-details"><summary>缺少音频的剧集</summary>${list(gaps.missingAudio, '所有剧集都已有音频')}</details>
          <button type="button" class="btn btn-outline btn-xs" data-action="chronology-pack-copy-gaps">复制缺口摘要</button>
        </section>
        <section class="chronology-pack-section">
          <h4>生成素材包</h4>
          <div class="chronology-pack-form">
            <label>年号<select id="chronologyPackEra">${eraOptions}</select></label>
            <label>年份<input type="number" id="chronologyPackYear" min="1" max="60" value="1"></label>
          </div>
          <div class="chronology-pack-actions">
            <button type="button" class="btn btn-primary btn-xs" data-action="chronology-pack-copy-year">复制本年素材</button>
            <button type="button" class="btn btn-outline btn-xs" data-action="chronology-pack-export-year">导出本年素材 MD</button>
            <button type="button" class="btn btn-outline btn-xs" data-action="chronology-pack-export-era">导出整年号素材 MD</button>
          </div>
          <p class="chronology-pack-hint">素材包包含：年份干支与皇帝年龄、大事记、同年对照、创作进度与备注、关联剧集与文档 / 音频数量、皇帝档案与简介。</p>
        </section>
      </div>`;
    }

    async function openChronologyPackModal() {
      showModal('创作素材包与缺口检查', '<div class="preview-placeholder"><div class="loading"></div><span class="placeholder-text">正在整理纪年素材与本地剧集...</span></div>', { wide: true });
      const loadingMarker = document.querySelector('#modalContent .preview-placeholder');
      const modalStillOpen = () => Boolean(loadingMarker && loadingMarker.isConnected && document.getElementById('modalOverlay').classList.contains('show'));
      try {
        await ensureChronologyData();
        await loadChronologyEpisodes();
        if (!modalStillOpen()) return;
        showModal('创作素材包与缺口检查', renderChronologyPackModalHtml(), { wide: true });
      } catch (error) {
        if (!modalStillOpen()) return;
        showModal('创作素材包与缺口检查', `<div class="result-item error"><div class="result-file">加载失败</div><div class="result-detail">${escapeHtml(error.message)}</div></div>`, { wide: true });
      }
    }

    function readChronologyPackTarget() {
      const eraIndex = Number(document.getElementById('chronologyPackEra')?.value);
      const year = Number(document.getElementById('chronologyPackYear')?.value);
      const era = MING_ERAS[eraIndex];
      if (!era || !Number.isInteger(year) || year < 1 || year > era.years) {
        showToast('年份超出该年号范围', 'error');
        return null;
      }
      return { eraIndex, year, era };
    }

    // ----- 搜索、渲染与刻度 -----
    function computeChronologyFilter() {
      const raw = chronologyState.query.trim();
      if (!raw) return null;
      const terms = raw.toLowerCase().split(/\s+/).filter(Boolean);
      const eraMatches = new Map();
      let totalYears = 0;
      let totalEvents = 0;
      MING_ERAS.forEach((era, eraIndex) => {
        const eraIdentityText = [era.name, era.emperor, era.posthumous, era.note || '', era.mausoleum || ''].join(' ').toLowerCase();
        if (terms.every(term => eraIdentityText.includes(term))) {
          totalYears += era.years;
          totalEvents += getEraEventCount(era.name);
          eraMatches.set(eraIndex, { eraMatched: true, yearMatch: null });
          return;
        }
        const yearMatch = new Set();
        for (let year = 1; year <= era.years; year++) {
          const gregorian = eraYearGregorian(era, year);
          const events = getEraEvents(era.name, year);
          const yearEpisodes = chronologyEpisodeState.byYear.get(`${eraIndex}-${year}`) || [];
          const yearText = [
            eraYearLabel(era.name, year), String(gregorian), ganzhiOfYear(gregorian), zodiacOfYear(gregorian),
            era.name, era.emperor,
            ...events.map(event => `${event.category} ${event.text}`),
            ...yearEpisodes.map(ep => `${ep.name} ${ep.title || ''}`),
            getChronologyProgress(era, year).note,
            ...Object.entries(getChronologyCompare(era, year)).map(([region, text]) => `${region} ${text}`)
          ].join(' ').toLowerCase();
          if (terms.every(term => yearText.includes(term))) {
            yearMatch.add(year);
            totalYears++;
            totalEvents += events.length;
          }
        }
        if (yearMatch.size) {
          eraMatches.set(eraIndex, { eraMatched: false, yearMatch });
          return;
        }
        const episodes = chronologyEpisodeState.byEra.get(eraIndex) || [];
        const eraExtraText = [era.bio || '', ...episodes.map(ep => `${ep.name} ${ep.title || ''}`)].join(' ').toLowerCase();
        if (terms.every(term => eraExtraText.includes(term))) {
          totalYears += era.years;
          totalEvents += getEraEventCount(era.name);
          eraMatches.set(eraIndex, { eraMatched: true, yearMatch: null });
        }
      });
      return { raw, terms, eraMatches, totalYears, totalEvents };
    }

    function renderChronologyEventItem(event, terms, extraClass = '') {
      const catClass = CHRONOLOGY_CATEGORY_CLASS[event.category] || 'other';
      return `<li class="chronology-event-item${extraClass ? ' ' + extraClass : ''}"><span class="chronology-event-cat cat-${catClass}">${escapeHtml(event.category)}</span><span class="chronology-event-text">${highlightChronologyText(event.text, terms)}</span></li>`;
    }

    function renderChronologyYear(era, eraIndex, year, terms) {
      const gregorian = eraYearGregorian(era, year);
      const label = eraYearFullLabel(era, year);
      const ganzhi = ganzhiOfYear(gregorian);
      const zodiac = zodiacOfYear(gregorian);
      const age = emperorAgeAt(era, gregorian);
      const events = getEraEvents(era.name, year);
      const episodes = chronologyEpisodeState.byYear.get(`${eraIndex}-${year}`) || [];
      const meta = `${ganzhi}年 · 属${zodiac}${age != null ? ` · ${age}岁` : ''}`;
      const eventCount = events.length
        ? `<span class="chronology-year-event-count">${iconMarkup('log')}${events.length} 事</span>`
        : '';
      const progress = getChronologyProgress(era, year);
      const progressBadge = progress.status
        ? `<span class="chronology-year-progress status-${progress.status}">${CHRONOLOGY_STATUS_LABELS[progress.status]}</span>`
        : '';
      const noteBadge = progress.note
        ? `<span class="chronology-year-note" title="${escapeHtml(progress.note)}">${iconMarkup('log')}</span>`
        : '';
      const chips = episodes.map(episode => {
        const wordFile = episode.wordFiles && episode.wordFiles[0];
        const attrs = wordFile
          ? `data-path="${escapeHtml(wordFile.fullPath)}" data-file="${escapeHtml(wordFile.name)}"`
          : `data-folder="${escapeHtml(episode.name)}"`;
        return `<button type="button" class="chronology-episode-chip" data-action="chronology-open-episode" ${attrs} title="第${escapeHtml(String(episode.episodeNumber || ''))}集 ${escapeHtml(episode.title || episode.name || '')}">${iconMarkup('book')}第${escapeHtml(String(episode.episodeNumber || ''))}集</button>`;
      }).join('');
      const inlineEvents = events.length
        ? `<ul class="chronology-year-events">${events.map(event => renderChronologyEventItem(event, terms)).join('')}</ul>`
        : '';
      return `<li class="chronology-year${year === 1 ? ' is-first' : ''}${events.length ? ' has-events' : ''}" data-year="${year}">
        <div class="chronology-year-row">
          <button type="button" class="chronology-year-main" data-action="chronology-open-year" data-era-index="${eraIndex}" data-year="${year}" title="查看${escapeHtml(label)}详情">
            <span class="chronology-year-name">${highlightChronologyText(label, terms)}</span>
            <span class="chronology-year-meta">${highlightChronologyText(meta, terms)}</span>
            ${eventCount}
            ${progressBadge}
            ${noteBadge}
          </button>
          ${chips ? `<span class="chronology-year-episodes">${chips}</span>` : ''}
        </div>
        ${inlineEvents}
      </li>`;
    }

    function renderChronologyEra(era, eraIndex, options = {}) {
      const terms = options.terms || [];
      const filter = options.filter || null;
      const yearFilter = options.yearFilter || null;
      const episodeSummary = getChronologyEraEpisodeSummary(eraIndex);
      const years = [];
      for (let year = 1; year <= era.years; year++) {
        if (yearFilter && !yearFilter.has(year)) continue;
        years.push(renderChronologyYear(era, eraIndex, year, terms));
      }
      const range = era.years > 1
        ? `${escapeHtml(eraYearFullLabel(era, 1))} — ${escapeHtml(eraYearFullLabel(era, era.years))}`
        : escapeHtml(eraYearFullLabel(era, 1));
      const note = era.note ? `<em class="chronology-era-note">（${escapeHtml(era.note)}）</em>` : '';
      const eventCount = getEraEventCount(era.name);
      const collapsed = chronologyCollapsedEras.has(eraIndex) && !filter;
      const expandedAttr = !collapsed && chronologyState.view !== 'overview' ? 'true' : 'false';
      const episodeBadge = episodeSummary
        ? `<button type="button" class="chronology-episode-summary" data-action="chronology-locate-episode" data-folder="${escapeHtml(episodeSummary.episodes[0].name)}" title="在左侧定位剧集文件夹">${iconMarkup('book')}本地剧集 ${escapeHtml(episodeSummary.range)} · 文档 ${episodeSummary.wordCount} · 音频 ${episodeSummary.audioCount}</button>`
        : '';
      const progressSummary = getChronologyProgressSummary(era);
      const progressMeta = progressSummary.tracked
        ? `<span class="chronology-meta-item"><span class="chronology-meta-label">进度</span>已完成 ${progressSummary.done}/${era.years}${progressSummary.writing ? ` · 写作中 ${progressSummary.writing}` : ''}${progressSummary.proof ? ` · 待校对 ${progressSummary.proof}` : ''}${progressSummary.todo ? ` · 待写 ${progressSummary.todo}` : ''}</span>`
        : '';
      const progressBar = progressSummary.tracked
        ? `<div class="chronology-era-progress">
            <div class="chronology-progress-bar" aria-hidden="true">
              <span class="seg-done" style="--w:${Math.round(progressSummary.done / era.years * 100)}%"></span>
              <span class="seg-writing" style="--w:${Math.round(progressSummary.writing / era.years * 100)}%"></span>
              <span class="seg-proof" style="--w:${Math.round(progressSummary.proof / era.years * 100)}%"></span>
              <span class="seg-todo" style="--w:${Math.round(progressSummary.todo / era.years * 100)}%"></span>
            </div>
            <span class="chronology-progress-text">创作进度：已完成 ${progressSummary.done} · 写作中 ${progressSummary.writing} · 待校对 ${progressSummary.proof} · 待写 ${progressSummary.todo}${progressSummary.noted ? ` · 备注 ${progressSummary.noted}` : ''}（共 ${era.years} 年）</span>
          </div>`
        : '';
      return `<section class="chronology-era${collapsed ? ' is-collapsed' : ''}" id="chronology-era-${eraIndex}" data-era-index="${eraIndex}">
        <span class="chronology-era-marker" aria-hidden="true" data-action="chronology-toggle-era" data-era-index="${eraIndex}" title="展开或收起${escapeHtml(era.name)}年份">${escapeHtml(era.name.slice(0, 1))}</span>
        <header class="chronology-era-head">
          <button type="button" class="chronology-era-toggle" data-action="chronology-toggle-era" data-era-index="${eraIndex}" aria-expanded="${expandedAttr}" aria-controls="chronology-years-${eraIndex}">
            <span class="chronology-era-titles">
              <span class="chronology-era-titleline"><span class="chronology-era-name">${highlightChronologyText(era.name, terms)}</span><span class="chronology-era-emperor">${highlightChronologyText(era.emperor, terms)}</span></span>
              <span class="chronology-era-range">${range} · ${era.years} 年${eventCount ? ` · 大事记 ${eventCount} 件` : ''}</span>
            </span>
            <span class="chronology-era-chevron" aria-hidden="true">${iconMarkup('chevron-down')}</span>
          </button>
        </header>
        <p class="chronology-era-posthumous"><span>谥号</span>${escapeHtml(era.posthumous)}${note}</p>
        <p class="chronology-era-bio">${highlightChronologyText(era.bio, terms)}</p>
        <div class="chronology-era-meta">
          <span class="chronology-meta-item"><span class="chronology-meta-label">在位</span>${escapeHtml(eraReignLabel(era))}</span>
          <span class="chronology-meta-item"><span class="chronology-meta-label">生卒</span>${escapeHtml(formatEmperorLifespan(era))}</span>
          <span class="chronology-meta-item"><span class="chronology-meta-label">陵寝</span>${highlightChronologyText(era.mausoleum, terms)}</span>
          ${episodeBadge}
          ${progressMeta}
        </div>
        ${progressBar}
        <div class="chronology-years-wrap"><ol class="chronology-years" id="chronology-years-${eraIndex}">${years.join('')}</ol></div>
      </section>`;
    }

    function renderChronologyTimelineHtml(filter) {
      const terms = filter ? filter.terms : [];
      const parts = [];
      MING_ERAS.forEach((era, eraIndex) => {
        const matchInfo = filter ? filter.eraMatches.get(eraIndex) : null;
        if (filter && !matchInfo) return;
        const yearFilter = matchInfo && !matchInfo.eraMatched ? matchInfo.yearMatch : null;
        parts.push(renderChronologyEra(era, eraIndex, { filter, terms, yearFilter }));
      });
      if (!parts.length) {
        return `<div class="chronology-empty">${iconMarkup('search')}<span>未找到匹配的纪年，试试年号、公历年份、干支或大事关键词</span><button type="button" class="btn btn-outline btn-xs" data-action="chronology-search-clear">清空搜索</button></div>`;
      }
      return parts.join('');
    }

    function updateChronologySearchStatus(filter) {
      const status = document.getElementById('chronologySearchStatus');
      if (!status) return;
      if (!filter) {
        status.textContent = '';
        status.hidden = true;
        return;
      }
      status.hidden = false;
      if (filter.eraMatches.size === 0) status.textContent = `未找到与“${filter.raw}”匹配的纪年`;
      else status.textContent = `“${filter.raw}”匹配 ${filter.totalYears} 年 · ${filter.totalEvents} 件大事`;
    }

    function updateChronologyScaleProgress() {
      MING_ERAS.forEach((era, index) => {
        const segment = document.querySelector(`.chronology-scale-seg[data-era-index="${index}"]`);
        if (!segment) return;
        const summary = getChronologyProgressSummary(era);
        const baseTitle = `${era.name} ${era.startYear}—${era.startYear + era.years - 1} · ${era.years}年`;
        let fill = segment.querySelector('.chronology-scale-fill');
        if (!summary.tracked) {
          if (fill) fill.remove();
          segment.title = baseTitle;
          return;
        }
        if (!fill) {
          fill = document.createElement('span');
          fill.className = 'chronology-scale-fill';
          segment.appendChild(fill);
        }
        fill.style.setProperty('--era-progress', `${summary.percent}%`);
        segment.title = `${baseTitle} · 已完成 ${summary.done}/${era.years}`;
      });
    }

    function renderChronologyTimeline() {
      const container = document.getElementById('chronologyTimeline');
      if (!container) return;
      const filter = computeChronologyFilter();
      container.innerHTML = renderChronologyTimelineHtml(filter);
      updateChronologyScaleProgress();
      updateChronologySearchStatus(filter);
      updateChronologyScrollIndicator();
    }

    function renderChronology() {
      const totalYears = chronologyTotalYears();
      const firstLabel = eraYearFullLabel(MING_ERAS[0], 1);
      const lastEra = MING_ERAS[MING_ERAS.length - 1];
      const lastLabel = eraYearFullLabel(lastEra, lastEra.years);
      const totalEvents = MING_ERAS.reduce((sum, era) => sum + getEraEventCount(era.name), 0);
      const filter = computeChronologyFilter();
      const eraLinks = MING_ERAS.map((era, index) => `<button type="button" class="chronology-era-link" data-action="chronology-jump" data-era-index="${index}">${escapeHtml(era.name)}</button>`).join('');
      const scaleSegments = MING_ERAS.map((era, index) => {
        const summary = getChronologyProgressSummary(era);
        const fill = summary.tracked ? `<span class="chronology-scale-fill" style="--era-progress:${summary.percent}%"></span>` : '';
        const progressTitle = summary.tracked ? ` · 已完成 ${summary.done}/${era.years}` : '';
        return `<button type="button" class="chronology-scale-seg" style="--era-years:${era.years}" data-action="chronology-jump" data-era-index="${index}" title="${escapeHtml(era.name)} ${era.startYear}—${era.startYear + era.years - 1} · ${era.years}年${progressTitle}" aria-label="跳转到${escapeHtml(era.name)}">${fill}</button>`;
      }).join('');
      const viewButtons = [['overview', '概览'], ['years', '年份'], ['events', '大事记']].map(([view, label]) => {
        const active = chronologyState.view === view;
        return `<button type="button" class="chronology-view-btn${active ? ' active' : ''}" data-action="chronology-set-view" data-view="${view}" aria-pressed="${active ? 'true' : 'false'}">${label}</button>`;
      }).join('');
      return `<div class="chronology" data-view="${chronologyState.view}">
        <div class="chronology-header">
          <div>
            <h2 class="chronology-title">时间轴纪年</h2>
            <div class="chronology-subtitle"><span>明 · ${escapeHtml(firstLabel)} — ${escapeHtml(lastLabel)}</span><span>共 ${MING_ERAS.length} 个年号 · ${totalYears} 年 · 大事记 ${totalEvents} 件</span></div>
          </div>
          <div class="chronology-actions">
            <button type="button" class="btn btn-outline" data-action="chronology-back">返回</button>
          </div>
        </div>
        <div class="chronology-toolbar">
          <div class="chronology-search">
            ${iconMarkup('search')}
            <input type="search" id="chronologySearchInput" class="chronology-search-input" placeholder="搜索年号、年份、公历、干支、大事…" value="${escapeHtml(chronologyState.query)}" autocomplete="off" aria-label="搜索纪年">
            <button type="button" class="chronology-search-clear" id="chronologySearchClear" data-action="chronology-search-clear" aria-label="清空搜索"${chronologyState.query.trim() ? '' : ' hidden'}>${iconMarkup('close')}</button>
          </div>
          <div class="chronology-view-switch" role="group" aria-label="视图切换">${viewButtons}</div>
          <div class="chronology-toolbar-actions">
            <button type="button" class="btn btn-outline btn-xs" data-action="chronology-expand-all">展开全部</button>
            <button type="button" class="btn btn-outline btn-xs" data-action="chronology-collapse-all">收起全部</button>
            <button type="button" class="btn btn-outline btn-xs" data-action="chronology-export-md">导出 MD</button>
            <button type="button" class="btn btn-outline btn-xs" data-action="chronology-export-csv">导出 CSV</button>
            <button type="button" class="btn btn-outline btn-xs" data-action="chronology-pack-open">素材包</button>
            <button type="button" class="btn btn-outline btn-xs" data-action="chronology-data-manager">数据维护</button>
            <select id="chronologyPrintTemplate" class="chronology-print-template" aria-label="打印模板">
              ${[['view', '当前视图'], ['landscape', '横版年表'], ['cards', '竖版卡片'], ['events', '仅大事记']].map(([value, label]) => `<option value="${value}"${getChronologyPrintTemplate() === value ? ' selected' : ''}>打印：${label}</option>`).join('')}
            </select>
            <button type="button" class="btn btn-outline btn-xs" data-action="chronology-print">打印</button>
          </div>
        </div>
        <div class="chronology-search-status" id="chronologySearchStatus" aria-live="polite" hidden></div>
        <div class="chronology-sticky">
          <nav class="chronology-eras" aria-label="年号快速跳转">${eraLinks}</nav>
          <div class="chronology-scale" role="group" aria-label="年号刻度概览">
            <div class="chronology-scale-track">${scaleSegments}</div>
            <span class="chronology-scale-cursor" aria-hidden="true"></span>
          </div>
        </div>
        <div class="chronology-timeline" id="chronologyTimeline">${renderChronologyTimelineHtml(filter)}</div>
      </div>`;
    }

    function updateChronologyScrollIndicator() {
      if (currentContentView !== 'chronology') return;
      const area = document.getElementById('previewArea');
      const root = area ? area.querySelector('.chronology') : null;
      if (!area || !root) return;
      const scale = root.querySelector('.chronology-scale');
      if (scale) {
        const maxScroll = Math.max(1, area.scrollHeight - area.clientHeight);
        const progress = Math.max(0, Math.min(1, area.scrollTop / maxScroll));
        scale.style.setProperty('--chronology-progress', progress.toFixed(4));
      }
      const sections = [...root.querySelectorAll('.chronology-era')];
      if (!sections.length) {
        root.querySelectorAll('.chronology-era-link.is-active, .chronology-scale-seg.is-active').forEach(el => el.classList.remove('is-active'));
        return;
      }
      const referenceLine = area.getBoundingClientRect().top + 140;
      let activeIndex = Number(sections[0].dataset.eraIndex);
      for (const section of sections) {
        if (section.getBoundingClientRect().top <= referenceLine) activeIndex = Number(section.dataset.eraIndex);
        else break;
      }
      root.querySelectorAll('.chronology-era-link').forEach(link => {
        link.classList.toggle('is-active', Number(link.dataset.eraIndex) === activeIndex);
      });
      root.querySelectorAll('.chronology-scale-seg').forEach(segment => {
        segment.classList.toggle('is-active', Number(segment.dataset.eraIndex) === activeIndex);
      });
    }

    function scrollChronologyEraIntoView(index) {
      const area = document.getElementById('previewArea');
      if (!area) return;
      const target = document.getElementById('chronology-era-' + index);
      if (!target) return;
      const nav = document.querySelector('.chronology-sticky');
      const navHeight = nav ? nav.getBoundingClientRect().height : 0;
      const offset = target.getBoundingClientRect().top - area.getBoundingClientRect().top + area.scrollTop;
      area.scrollTo({ top: Math.max(0, offset - navHeight - 12), behavior: 'smooth' });
    }

    function jumpToChronologyEra(index) {
      if (!MING_ERAS[index]) return;
      if (chronologyState.view === 'overview') setChronologyView('years', { silent: true });
      if (chronologyState.query) {
        clearTimeout(chronologySearchTimer);
        renderChronologyTimeline();
        if (!document.getElementById('chronology-era-' + index)) clearChronologySearch({ render: true });
      }
      setChronologyEraExpanded(index, true);
      scrollChronologyEraIntoView(index);
    }

    function handleChronologySearchInput(value) {
      chronologyState.query = String(value || '');
      const clearButton = document.getElementById('chronologySearchClear');
      if (clearButton) clearButton.hidden = !chronologyState.query.trim();
      clearTimeout(chronologySearchTimer);
      chronologySearchTimer = setTimeout(() => {
        if (currentContentView !== 'chronology') return;
        renderChronologyTimeline();
      }, 120);
    }

    function clearChronologySearch(options = {}) {
      clearTimeout(chronologySearchTimer);
      chronologyState.query = '';
      const input = document.getElementById('chronologySearchInput');
      if (input) input.value = '';
      const clearButton = document.getElementById('chronologySearchClear');
      if (clearButton) clearButton.hidden = true;
      if (options.render) renderChronologyTimeline();
    }

    function openFirstChronologyMatch() {
      const filter = computeChronologyFilter();
      if (!filter) return false;
      const entries = [...filter.eraMatches.entries()];
      const preferred = entries.find(([eraIndex, info]) => {
        if (!info.eraMatched) return false;
        const era = MING_ERAS[eraIndex];
        const identity = `${era.name} ${era.emperor} ${era.posthumous}`.toLowerCase();
        return filter.terms.every(term => identity.includes(term));
      }) || entries[0];
      if (!preferred) {
        showToast('没有匹配的年份', 'info');
        return false;
      }
      const [eraIndex, info] = preferred;
      const year = info.yearMatch && info.yearMatch.size ? Math.min(...info.yearMatch) : 1;
      const trigger = document.querySelector(`.chronology-year-main[data-era-index="${eraIndex}"][data-year="${year}"]`);
      const visibleTrigger = trigger && trigger.offsetParent !== null ? trigger : null;
      openChronologyDrawer(eraIndex, year, visibleTrigger);
      return true;
    }

    // ----- 年份详情抽屉 -----
    function formatChronologyYearText(eraIndex, year) {
      const era = MING_ERAS[eraIndex];
      if (!era || !Number.isInteger(year)) return '';
      const gregorian = eraYearGregorian(era, year);
      const age = emperorAgeAt(era, gregorian);
      const events = getEraEvents(era.name, year);
      const episodes = chronologyEpisodeState.byYear.get(`${eraIndex}-${year}`) || [];
      const concurrent = findConcurrentEraYears(eraIndex, year);
      const progress = getChronologyProgress(era, year);
      const compareText = formatChronologyCompareText(getChronologyCompare(era, year));
      const lines = [
        eraYearFullLabel(era, year),
        `干支：${ganzhiOfYear(gregorian)}年 · 生肖：${zodiacOfYear(gregorian)}${age != null ? ` · ${era.emperor}时年${age}岁` : ''}`,
        `年号：${era.name}（${era.emperor}）· 在位 ${eraReignLabel(era)} · 陵寝 ${era.mausoleum}`
      ];
      if (concurrent.length) lines.push(`同年亦为：${concurrent.join('、')}`);
      if (progress.status || progress.note) {
        lines.push(`创作进度：${progress.status ? CHRONOLOGY_STATUS_LABELS[progress.status] : '未标记'}${progress.note ? ` · 备注：${progress.note}` : ''}`);
      }
      lines.push(events.length ? '大事记：' : '大事记：（本年暂无收录）');
      events.forEach(event => lines.push(`· [${event.category}] ${event.text}`));
      if (compareText) lines.push(`同年对照：${compareText}`);
      if (episodes.length) {
        lines.push('关联本地剧集：');
        episodes.forEach(episode => lines.push(`· ${episode.name}（文档 ${episode.wordCount || 0} · 音频 ${episode.audioCount || 0}）`));
      }
      return lines.join('\n');
    }

    function renderChronologyDrawerHtml() {
      const drawer = chronologyState.drawer;
      if (!drawer) return '';
      const era = MING_ERAS[drawer.eraIndex];
      if (!era) return '';
      const year = drawer.year;
      const gregorian = eraYearGregorian(era, year);
      const label = eraYearFullLabel(era, year);
      const age = emperorAgeAt(era, gregorian);
      const events = getEraEvents(era.name, year);
      const episodes = chronologyEpisodeState.byYear.get(`${drawer.eraIndex}-${year}`) || [];
      const eraEpisodes = chronologyEpisodeState.byEra.get(drawer.eraIndex) || [];
      const concurrent = findConcurrentEraYears(drawer.eraIndex, year);
      const compare = getChronologyCompare(era, year);
      const progress = getChronologyProgress(era, year);
      const position = chronologyYearPosition(drawer.eraIndex, year);
      const total = chronologyTotalYears();
      const note = era.note ? `（${escapeHtml(era.note)}）` : '';
      const eventList = events.length
        ? `<ul class="chronology-event-list">${events.map(event => renderChronologyEventItem(event, null)).join('')}</ul>`
        : '<p class="chronology-drawer-empty">本年暂无收录大事记</p>';
      const episodeList = episodes.length
        ? `<ul class="chronology-drawer-episodes">${episodes.map(episode => {
            const wordFile = episode.wordFiles && episode.wordFiles[0];
            const override = getEpisodeMapOverride(episode.name);
            return `<li class="chronology-drawer-episode">
              <div class="chronology-drawer-episode-name">${escapeHtml(episode.name)}</div>
              <div class="chronology-drawer-episode-meta">文档 ${Number(episode.wordCount) || 0} · 音频 ${Number(episode.audioCount) || 0}${override ? ' · 手动关联' : ''}</div>
              <div class="chronology-drawer-episode-actions">
                ${wordFile ? `<button type="button" class="btn btn-outline btn-xs" data-action="chronology-open-episode" data-path="${escapeHtml(wordFile.fullPath)}" data-file="${escapeHtml(wordFile.name)}">${iconMarkup('book')}预览文档</button>` : ''}
                <button type="button" class="btn btn-outline btn-xs" data-action="chronology-locate-episode" data-folder="${escapeHtml(episode.name)}">定位文件夹</button>
                ${override ? `<button type="button" class="btn btn-outline btn-xs" data-action="chronology-reset-episode-map" data-folder="${escapeHtml(episode.name)}">恢复自动</button>` : ''}
              </div>
            </li>`;
          }).join('')}</ul>`
        : '';
      const linkedNames = new Set(episodes.map(episode => episode.name));
      const unlinkedEpisodes = eraEpisodes.filter(episode => !linkedNames.has(episode.name));
      const episodePicker = eraEpisodes.length
        ? `<div class="chronology-episode-linker">
            ${unlinkedEpisodes.length
              ? `<select id="chronologyEpisodePicker" class="chronology-episode-select" aria-label="选择要关联到本年的剧集">
                  ${unlinkedEpisodes.map(episode => {
                    const suffix = Number.isInteger(episode.eraYear) ? `（现关联${eraYearLabel(era.name, episode.eraYear)}）` : '（未归类）';
                    return `<option value="${escapeHtml(episode.name)}">第${escapeHtml(String(episode.episodeNumber || ''))}集 ${escapeHtml(episode.title || episode.name)}${escapeHtml(suffix)}</option>`;
                  }).join('')}
                </select>
                <button type="button" class="btn btn-outline btn-xs" data-action="chronology-link-episode">${iconMarkup('book')}关联到本年</button>`
              : '<p class="chronology-drawer-empty">本年号下的本地剧集均已关联到本年。</p>'}
          </div>`
        : '<p class="chronology-drawer-empty">本年号下暂无本地剧集文件夹。</p>';
      const compareSection = Object.keys(compare).length
        ? `<section class="chronology-drawer-section">
            <h4>同年对照 <span>${escapeHtml(String(gregorian))} 年</span></h4>
            <dl class="chronology-compare">${Object.entries(compare).map(([region, text]) => `<div><dt>${escapeHtml(region)}</dt><dd>${escapeHtml(text)}</dd></div>`).join('')}</dl>
          </section>`
        : '';
      const progressSection = `<section class="chronology-drawer-section">
          <h4>创作进度 <span id="chronologyProgressSave">本地保存</span></h4>
          <div class="chronology-status-group" role="group" aria-label="创作状态">
            ${CHRONOLOGY_STATUSES.map(status => `<button type="button" class="chronology-status-btn status-${status.key}${progress.status === status.key ? ' active' : ''}" data-action="chronology-set-status" data-status="${status.key}" aria-pressed="${progress.status === status.key ? 'true' : 'false'}">${status.label}</button>`).join('')}
          </div>
          <label class="chronology-note-label" for="chronologyNoteInput">年份备注</label>
          <textarea id="chronologyNoteInput" class="chronology-note-input" rows="3" maxlength="600" placeholder="记录本年的创作要点、待查史料或修改意见…">${escapeHtml(progress.note)}</textarea>
        </section>`;
      return `<div class="chronology-drawer-head">
          <div>
            <span class="chronology-drawer-eyebrow">${escapeHtml(era.name)} · ${escapeHtml(era.emperor)}</span>
            <h3 class="chronology-drawer-title" id="chronologyDrawerTitle">${escapeHtml(label)}</h3>
          </div>
          <button type="button" class="chronology-drawer-close" data-action="chronology-drawer-close" aria-label="关闭详情">${iconMarkup('close')}</button>
        </div>
        <div class="chronology-drawer-body">
          <div class="chronology-drawer-facts">
            <div class="chronology-fact"><span>干支</span><strong>${escapeHtml(ganzhiOfYear(gregorian))}年</strong></div>
            <div class="chronology-fact"><span>生肖</span><strong>${escapeHtml(zodiacOfYear(gregorian))}</strong></div>
            <div class="chronology-fact"><span>皇帝年龄</span><strong>${age != null ? `${age} 岁` : '—'}</strong></div>
            <div class="chronology-fact"><span>在位</span><strong>${escapeHtml(eraReignLabel(era))}</strong></div>
          </div>
          ${concurrent.length ? `<p class="chronology-drawer-concurrent">同年亦为：${concurrent.map(item => escapeHtml(item)).join('、')}</p>` : ''}
          ${progressSection}
          <section class="chronology-drawer-section">
            <h4>大事记 <span>${events.length} 件</span></h4>
            ${eventList}
          </section>
          ${compareSection}
          <section class="chronology-drawer-section">
            <h4>皇帝档案</h4>
            <dl class="chronology-profile">
              <div><dt>庙号/姓名</dt><dd>${escapeHtml(era.emperor)}</dd></div>
              <div><dt>生卒</dt><dd>${escapeHtml(formatEmperorLifespan(era))}</dd></div>
              <div><dt>陵寝</dt><dd>${escapeHtml(era.mausoleum)}</dd></div>
              <div><dt>谥号</dt><dd>${escapeHtml(era.posthumous)}${note}</dd></div>
            </dl>
            <p class="chronology-drawer-bio">${escapeHtml(era.bio)}</p>
          </section>
          <section class="chronology-drawer-section">
            <h4>关联本地剧集 <span>${episodes.length} 集已关联</span></h4>
            ${episodeList}
            ${episodePicker}
          </section>
        </div>
        <div class="chronology-drawer-foot">
          <button type="button" class="btn btn-outline btn-xs chronology-drawer-prev" data-action="chronology-drawer-step" data-dir="-1"${position <= 0 ? ' disabled' : ''}>${iconMarkup('chevron-up')}上一年</button>
          <button type="button" class="btn btn-outline btn-xs chronology-drawer-copy" data-action="chronology-copy-year">${iconMarkup('copy')}复制</button>
          <button type="button" class="btn btn-outline btn-xs chronology-drawer-print" data-action="chronology-print-year">打印</button>
          <button type="button" class="btn btn-outline btn-xs chronology-drawer-next" data-action="chronology-drawer-step" data-dir="1"${position >= total - 1 ? ' disabled' : ''}>下一年${iconMarkup('chevron-down')}</button>
        </div>`;
    }

    function renderChronologyDrawer() {
      flushChronologyNoteSave();
      const drawer = document.getElementById('chronologyDrawer');
      if (!drawer) return;
      if (chronologyState.drawer && !MING_ERAS[chronologyState.drawer.eraIndex]) {
        closeChronologyDrawer({ restoreFocus: false });
        return;
      }
      drawer.innerHTML = renderChronologyDrawerHtml();
    }

    function openChronologyDrawer(eraIndex, year, trigger) {
      const era = MING_ERAS[eraIndex];
      if (!era || !Number.isInteger(year) || year < 1 || year > era.years) return;
      const overlay = document.getElementById('chronologyDrawerOverlay');
      if (!overlay) return;
      chronologyState.drawer = { eraIndex, year };
      chronologyDrawerReturnFocus = trigger || document.activeElement;
      chronologyDrawerReturnSelector = trigger && trigger.dataset && trigger.dataset.eraIndex !== undefined && trigger.dataset.year !== undefined
        ? `.chronology-year-main[data-era-index="${trigger.dataset.eraIndex}"][data-year="${trigger.dataset.year}"]`
        : '';
      renderChronologyDrawer();
      overlay.classList.add('show');
      overlay.setAttribute('aria-hidden', 'false');
      requestAnimationFrame(() => document.getElementById('chronologyDrawer')?.focus({ preventScroll: true }));
    }

    function closeChronologyDrawer(options = {}) {
      flushChronologyNoteSave();
      const overlay = document.getElementById('chronologyDrawerOverlay');
      chronologyState.drawer = null;
      let target = chronologyDrawerReturnFocus;
      if (chronologyDrawerReturnSelector && (!target || !target.isConnected)) {
        target = document.querySelector(chronologyDrawerReturnSelector);
      }
      chronologyDrawerReturnFocus = null;
      chronologyDrawerReturnSelector = '';
      if (!overlay || !overlay.classList.contains('show')) return;
      overlay.classList.remove('show');
      overlay.setAttribute('aria-hidden', 'true');
      if (options.restoreFocus !== false) restoreFocus(target);
    }

    function chronologyDrawerStep(dir) {
      const drawer = chronologyState.drawer;
      if (!drawer) return;
      const target = getChronologyYearByPosition(chronologyYearPosition(drawer.eraIndex, drawer.year) + dir);
      if (!target) return;
      chronologyState.drawer = target;
      renderChronologyDrawer();
      const selector = dir < 0 ? '.chronology-drawer-prev' : '.chronology-drawer-next';
      const button = document.querySelector(selector);
      if (button && !button.disabled) button.focus({ preventScroll: true });
      else document.getElementById('chronologyDrawer')?.focus({ preventScroll: true });
    }

    // ----- 导出 -----
    function escapeCsvCell(value) {
      const text = String(value == null ? '' : value);
      return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    }

    function downloadChronologyFile(filename, content, mime) {
      const blob = new Blob([content], { type: mime });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    function buildChronologyMarkdown() {
      const lines = ['# 大明纪年（1368—1644）', '', `共 ${MING_ERAS.length} 个年号 · ${chronologyTotalYears()} 年`, ''];
      MING_ERAS.forEach(era => {
        lines.push(`## ${era.name}（${era.emperor}）`);
        lines.push(`- 谥号：${era.posthumous}${era.note ? `（${era.note}）` : ''}`);
        lines.push(`- 在位：${eraReignLabel(era)} · 生卒：${formatEmperorLifespan(era)} · 陵寝：${era.mausoleum}`);
        lines.push(`- 简介：${era.bio}`);
        lines.push('');
        for (let year = 1; year <= era.years; year++) {
          const gregorian = eraYearGregorian(era, year);
          const age = emperorAgeAt(era, gregorian);
          lines.push(`### ${eraYearFullLabel(era, year)} · ${ganzhiOfYear(gregorian)}年 · 属${zodiacOfYear(gregorian)}${age != null ? ` · 时年${age}岁` : ''}`);
          const events = getEraEvents(era.name, year);
          if (events.length) events.forEach(event => lines.push(`- [${event.category}] ${event.text}`));
          else lines.push('- （本年暂无收录大事记）');
          const compareText = formatChronologyCompareText(getChronologyCompare(era, year));
          if (compareText) lines.push(`- 同年对照：${compareText}`);
          const progress = getChronologyProgress(era, year);
          if (progress.status || progress.note) lines.push(`- 创作进度：${progress.status ? CHRONOLOGY_STATUS_LABELS[progress.status] : '未标记'}${progress.note ? ` · 备注：${progress.note}` : ''}`);
          lines.push('');
        }
      });
      return lines.join('\n');
    }

    function buildChronologyCsv() {
      const rows = [['年号', '年份', '年号纪年', '公历', '干支', '生肖', '皇帝', '皇帝年龄', '大事记', '同年对照', '创作状态', '备注']];
      MING_ERAS.forEach(era => {
        for (let year = 1; year <= era.years; year++) {
          const gregorian = eraYearGregorian(era, year);
          const age = emperorAgeAt(era, gregorian);
          const events = getEraEvents(era.name, year).map(event => `[${event.category}] ${event.text}`).join('；');
          const compareText = formatChronologyCompareText(getChronologyCompare(era, year));
          const progress = getChronologyProgress(era, year);
          rows.push([
            era.name, String(year), eraYearLabel(era.name, year), String(gregorian),
            `${ganzhiOfYear(gregorian)}年`, zodiacOfYear(gregorian), era.emperor,
            age != null ? `${age}岁` : '', events, compareText,
            progress.status ? CHRONOLOGY_STATUS_LABELS[progress.status] : '', progress.note
          ]);
        }
      });
      return '\ufeff' + rows.map(row => row.map(escapeCsvCell).join(',')).join('\r\n');
    }

    function exportChronology(format) {
      if (format === 'csv') {
        downloadChronologyFile('大明纪年.csv', buildChronologyCsv(), 'text/csv;charset=utf-8');
        showToast('已导出 大明纪年.csv', 'success');
      } else {
        downloadChronologyFile('大明纪年.md', buildChronologyMarkdown(), 'text/markdown;charset=utf-8');
        showToast('已导出 大明纪年.md', 'success');
      }
    }

    function runChronologyPrint(mode, template = 'view') {
      const safeTemplate = ['view', 'landscape', 'cards', 'events'].includes(template) ? template : 'view';
      document.body.classList.add('is-printing-chronology');
      document.body.classList.toggle('is-printing-year', mode === 'year');
      document.body.classList.add(`print-template-${safeTemplate}`);
      let cleaned = false;
      let cleanupTimer = 0;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        if (cleanupTimer) { clearTimeout(cleanupTimer); cleanupTimer = 0; }
        document.body.classList.remove('is-printing-chronology', 'is-printing-year', 'print-template-view', 'print-template-landscape', 'print-template-cards', 'print-template-events');
        window.removeEventListener('afterprint', cleanup);
      };
      window.addEventListener('afterprint', cleanup);
      window.print();
      if (!cleaned) cleanupTimer = setTimeout(cleanup, 60000);
    }

    function printChronology() {
      if (currentContentView !== 'chronology') return;
      const select = document.getElementById('chronologyPrintTemplate');
      const template = select && ['view', 'landscape', 'cards', 'events'].includes(select.value) ? select.value : getChronologyPrintTemplate();
      writeJsonStorage(PRINT_TEMPLATE_KEY, { value: template });
      runChronologyPrint('view', template);
    }

    function printChronologyYear() {
      if (currentContentView !== 'chronology' || !chronologyState.drawer) return;
      runChronologyPrint('year', 'view');
    }

    async function showChronology() {
      stopDashboardRequest();
      previewRequestId++;
      if (activePreviewController) activePreviewController.abort();
      activePreviewController = null;
      clearWordPreviewListeners();
      stopAudioPreview();
      if (activeLabel) activeLabel.classList.remove('active');
      activeLabel = null;
      currentContentView = 'chronology';
      closeChronologyDrawer({ restoreFocus: false });
      setDashboardButtonActive(false);
      setChronologyButtonActive(true);
      const area = document.getElementById('previewArea');
      if (!MING_ERAS.length) {
        area.innerHTML = loadingPlaceholder('正在翻阅纪年...');
        try {
          await ensureChronologyData();
        } catch (error) {
          if (currentContentView === 'chronology') area.innerHTML = errorPlaceholder(`纪年数据加载失败：${error.message}`, { retry: false });
          return;
        }
        if (currentContentView !== 'chronology') return;
      }
      area.innerHTML = renderChronology();
      area.scrollTop = 0;
      updateChronologySearchStatus(computeChronologyFilter());
      updateChronologyScrollIndicator();
      loadChronologyEpisodes();
    }

    const WELCOME_QUICK_ACTIONS = [
      { action: 'show-dashboard', icon: 'chart', title: '统计概览', desc: '模块分布与音频构成' },
      { action: 'show-chronology', icon: 'calendar', title: '时间轴纪年', desc: '洪武元年至崇祯十六年' },
      { action: 'open-global-search', icon: 'search', title: '全局搜索', desc: '文件与全文检索 · Ctrl+K' },
      { action: 'open-batch-rename', icon: 'log', title: '批量重命名', desc: '查找替换、前后缀与补零' },
      { action: 'find-duplicates', icon: 'alert', title: '重复音频检测', desc: '大小分组与内容校验' },
      { action: 'open-maintenance', icon: 'shield', title: '数据安全与维护', desc: '备份、恢复与清理' }
    ];

    function buildWelcomeRecentHtml() {
      if (!currentRoot || typeof getRecentFiles !== 'function') return '';
      const recent = getRecentFiles().slice(0, 4);
      if (!recent.length) return '';
      return `<section class="welcome-recent" aria-label="最近打开">
        <div class="welcome-section-title"><span>最近打开</span></div>
        <div class="welcome-recent-list">${recent.map(file => `<button type="button" class="welcome-recent-item" data-action="welcome-recent" data-path="${escapeHtml(file.fullPath)}" data-file="${escapeHtml(file.name)}" title="${escapeHtml(file.fullPath)}">
          <span class="welcome-recent-icon" aria-hidden="true">${iconMarkup('log')}</span>
          <span class="welcome-recent-name">${escapeHtml(file.name)}</span>
        </button>`).join('')}</div>
      </section>`;
    }

    function refreshWelcomeRecent() {
      const mount = document.getElementById('welcomeRecentMount');
      if (!mount) return;
      const html = buildWelcomeRecentHtml();
      mount.innerHTML = html;
      mount.hidden = !html;
    }

    function showWelcomePlaceholder() {
      currentContentView = 'placeholder';
      setDashboardButtonActive(false);
      setChronologyButtonActive(false);
      const area = document.getElementById('previewArea');
      area.innerHTML = `<div class="preview-placeholder welcome-placeholder">
        <div class="welcome-motto-slot" id="welcomeMottoMount"></div>
        <div class="welcome-copy">
          <svg class="icon" aria-hidden="true"><use href="#i-book"></use></svg>
          <span class="welcome-copy-title">点击左侧卷目，翻阅典籍</span>
          <span class="welcome-copy-sub">支持 Word · Excel · PDF · ZIP · 音频 · 文本 · 图片；<kbd>Ctrl</kbd> + <kbd>K</kbd> 全局搜索</span>
        </div>
        <section class="welcome-quick" aria-label="快捷入口">
          <div class="welcome-section-title"><span>常用入口</span></div>
          <div class="welcome-quick-grid">${WELCOME_QUICK_ACTIONS.map(item => `<button type="button" class="welcome-quick-card" data-action="${item.action}">
            <span class="welcome-quick-icon" aria-hidden="true">${iconMarkup(item.icon)}</span>
            <span class="welcome-quick-copy"><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(item.desc)}</small></span>
          </button>`).join('')}</div>
        </section>
        <div id="welcomeRecentMount" hidden></div>
      </div>`;
      const mount = document.getElementById('welcomeMottoMount');
      if (mount) mount.replaceChildren(createMottoPlaque('compact'));
      refreshWelcomeRecent();
      area.scrollTop = 0;
    }

    function showHomeView() {
      stopDashboardRequest();
      closeChronologyDrawer({ restoreFocus: false });
      if (activePreviewController) {
        activePreviewController.abort();
        activePreviewController = null;
      }
      previewRequestId++;
      clearWordPreviewListeners();
      stopAudioPreview();
      if (typeof clearDocumentListReturn === 'function') clearDocumentListReturn();
      lastPreviewRequest = null;
      currentPreviewNeighbors = null;
      currentPreviewPath = '';
      activeLabel = null;
      document.querySelectorAll('.tree-label.active').forEach(el => el.classList.remove('active'));
      showWelcomePlaceholder();
    }

    function leaveChronology() {
      closeChronologyDrawer({ restoreFocus: false });
      setChronologyButtonActive(false);
      if (lastPreviewRequest && lastPreviewRequest.fullPath) {
        previewFile(lastPreviewRequest.fullPath, lastPreviewRequest.fileName, { fromDocumentList: lastPreviewRequest.fromDocumentList });
        return;
      }
      showWelcomePlaceholder();
    }

    (function initChronologyScrollTracking() {
      const area = document.getElementById('previewArea');
      if (!area) return;
      let raf = 0;
      area.addEventListener('scroll', () => {
        if (currentContentView !== 'chronology' || raf) return;
        raf = requestAnimationFrame(() => {
          raf = 0;
          updateChronologyScrollIndicator();
        });
      });
    })();

    function showDashboard() {
      if (!currentRoot) {
        showToast('目录尚未加载完成，请稍后再试', 'info');
        return;
      }

      stopDashboardRequest();
      previewRequestId++;
      if (activePreviewController) activePreviewController.abort();
      activePreviewController = null;
      clearWordPreviewListeners();
      stopAudioPreview();
      if (activeLabel) activeLabel.classList.remove('active');
      activeLabel = null;
      currentContentView = 'dashboard';
      closeChronologyDrawer({ restoreFocus: false });
      setDashboardButtonActive(true);
      setChronologyButtonActive(false);
      dashboardActiveModule = 'normal';

      const requestId = ++dashboardRequestId;
      const requestRoot = currentRoot;
      const requestRootContextId = rootContextId;
      const scan = { controller: new AbortController(), cancelled: false };
      activeDashboardScan = scan;
      renderDashboardLoading(requestRoot);

      ssePost('/api/dashboard-stats', { root: requestRoot }, {
        signal: scan.controller.signal,
        onProgress(message) {
          if (activeDashboardScan !== scan || requestId !== dashboardRequestId || requestRoot !== currentRoot) return;
          updateDashboardProgress(message);
        },
        onDone(data) {
          if (scan.cancelled || requestId !== dashboardRequestId || requestRootContextId !== rootContextId || requestRoot !== currentRoot) return;
          if (activeDashboardScan === scan) activeDashboardScan = null;
          if (!data.success) {
            renderDashboardState('统计失败', data.error || '服务器未能完成统计，请重新尝试。');
            return;
          }
          renderDashboard(data);
        },
        onError(error) {
          if (scan.cancelled || error.name === 'AbortError' || requestId !== dashboardRequestId || requestRoot !== currentRoot) return;
          if (activeDashboardScan === scan) activeDashboardScan = null;
          renderDashboardState('统计失败', error.message || '连接已中断，请重新尝试。');
        }
      });
    }

    function renderPreviewTitle(data, fallbackName) {
      const typeLabels = { excel: 'Excel', word: 'Word', audio: '音频', text: '文本', image: '图片', pdf: 'PDF', zip: 'ZIP 压缩包' };
      const parts = [];
      if (typeLabels[data.type]) parts.push(typeLabels[data.type]);
      if (Number.isFinite(data.size)) parts.push(formatFileSize(data.size));
      const time = formatFileTime(data.mtime);
      if (time) parts.push(`修改于 ${time}`);
      const copyButton = currentPreviewPath ? '<button type="button" class="btn btn-outline btn-xs" data-action="copy-path" title="复制完整路径">复制路径</button>' : '';
      const backButton = documentListReturn ? '<button type="button" class="btn btn-outline btn-xs" data-action="back-to-doc-list" title="返回待处理的文档清单">返回清单</button>' : '';
      const neighbors = currentPreviewNeighbors;
      const nav = neighbors && neighbors.total > 1
        ? `<span class="preview-nav"><span class="preview-nav-index">${neighbors.index + 1} / ${neighbors.total}</span><button type="button" class="btn btn-outline btn-xs preview-nav-btn" data-action="preview-prev" title="${neighbors.prev ? `上一个：${escapeHtml(neighbors.prev.name)}` : '没有上一个文件'}" aria-label="上一个文件" ${neighbors.prev ? '' : 'disabled'}>上一个</button><button type="button" class="btn btn-outline btn-xs preview-nav-btn" data-action="preview-next" title="${neighbors.next ? `下一个：${escapeHtml(neighbors.next.name)}` : '没有下一个文件'}" aria-label="下一个文件" ${neighbors.next ? '' : 'disabled'}>下一个</button></span>`
        : '';
      return `<div class="preview-title"><span class="preview-title-name">${escapeHtml(data.fileName || fallbackName || '')}</span><span class="preview-title-side">${nav}${backButton}<span class="preview-title-meta">${escapeHtml(parts.join(' · '))}</span>${copyButton}</span></div>`;
    }


    function renderResultSummary(summary = {}) {
      const success = Number(summary.success) || 0;
      const skipped = Number(summary.skipped) || 0;
      const failed = Number(summary.failed) || 0;
      return `<div class="result-summary">
        <div class="result-summary-item success"><span class="result-summary-count">${success}</span><span class="result-summary-label">成功</span></div>
        <div class="result-summary-item skipped"><span class="result-summary-count">${skipped}</span><span class="result-summary-label">跳过</span></div>
        <div class="result-summary-item failed"><span class="result-summary-count">${failed}</span><span class="result-summary-label">失败</span></div>
      </div>`;
    }

    function renderIssueDetails(skipped = [], errors = []) {
      const items = [];
      skipped.forEach(item => items.push({ kind: '跳过', file: item.file || item.path || '', detail: item.reason || item.error || '无法读取' }));
      errors.forEach(item => items.push({ kind: '失败', file: item.file || item.path || '', detail: item.error || item.reason || '未知错误' }));
      if (items.length === 0) return '';
      const rows = items.map(item => `<div class="issue-row"><strong>${escapeHtml(item.kind)}</strong> · ${escapeHtml(item.file)}<br>${escapeHtml(item.detail)}</div>`).join('');
      return `<details class="issue-details" ${errors.length > 0 ? 'open' : ''}><summary>查看异常详情（${items.length} 项）</summary><div class="issue-details-body"><div class="issue-details-tools"><button type="button" class="btn btn-outline btn-xs" data-action="copy-issues">复制异常信息</button></div>${rows}</div></details>`;
    }

    function renderScanSummary({ totalScanned = 0, found = 0, skipped = [], errors = [], unit = '个文件' }) {
      return `<p>扫描 <strong>${totalScanned}</strong> ${unit} · 找到 <strong>${found}</strong> 个 · 跳过 <strong>${skipped.length}</strong> 项 · 读取失败 <strong>${errors.length}</strong> 项</p>${renderIssueDetails(skipped, errors)}`;
    }

    function showTaskProgress(title, message = '准备开始', cancellable = false) {
      showModal(title, `<div class="task-progress">
        <div id="taskProgressText">${escapeHtml(message)}</div>
        <div class="task-progress-bar indeterminate" id="taskProgressBarTrack"><span id="taskProgressBar"></span></div>
        <div id="taskProgressFile" class="task-current-file"></div>
        ${cancellable ? '<div class="task-progress-actions"><button class="btn btn-danger" type="button" data-action="cancel-scan">取消扫描</button></div>' : ''}
      </div>`);
    }

    function showTaskError(title, message) {
      showModal(title, `<div class="result-item error"><div class="result-file">操作未完成</div><div class="result-detail">${escapeHtml(message)}</div></div>`);
    }

    function updateTaskProgress(current, total, file, label) {
      const text = document.getElementById('taskProgressText');
      const bar = document.getElementById('taskProgressBar');
      const track = document.getElementById('taskProgressBarTrack');
      const currentFile = document.getElementById('taskProgressFile');
      const pct = total > 0 ? Math.round(current / total * 100) : 0;
      if (text) text.textContent = total > 0 ? `${label} ${current}/${total}（${pct}%）` : `${label} ${current} 个文件`;
      if (track) track.classList.toggle('indeterminate', total <= 0);
      if (bar && total > 0) bar.style.width = `${pct}%`;
      if (currentFile) currentFile.textContent = file || '';
    }

    function beginCancellableScan(title, message, onCancel) {
      if (activeScan) {
        const previous = activeScan;
        previous.cancelled = true;
        previous.controller.abort();
        if (previous.onCancel) previous.onCancel();
      }
      const scan = { controller: new AbortController(), cancelled: false, title, onCancel };
      activeScan = scan;
      showTaskProgress(title, message, true);
      return scan;
    }

    function finishScan(scan) {
      if (activeScan === scan) activeScan = null;
      return !scan.cancelled;
    }

    function cancelActiveScan(showResult = true) {
      const scan = activeScan;
      if (!scan) return;
      scan.cancelled = true;
      activeScan = null;
      scan.controller.abort();
      if (scan.onCancel) scan.onCancel();
      if (showResult) {
        showModal(scan.title, '<div class="result-item info"><div class="result-file">扫描已取消</div><div class="result-detail">没有执行任何文件修改。</div></div>');
      } else {
        showToast('扫描已取消，没有修改文件', 'info');
      }
    }

    function selectedIndexes(selector) {
      return [...document.querySelectorAll(selector + ':checked')].map(el => Number(el.value));
    }

    function updateSelectionControls({ selector, actionButtonId, selectAllButtonId, clearAllButtonId, summaryId, actionPrefix, itemLabel }) {
      const options = [...document.querySelectorAll(`.${selector}`)].filter(option => !option.disabled);
      const selectedCount = options.filter(option => option.checked).length;
      const totalCount = options.length;
      const actionButton = document.getElementById(actionButtonId);
      const selectAllButton = document.getElementById(selectAllButtonId);
      const clearAllButton = document.getElementById(clearAllButtonId);
      const summary = document.getElementById(summaryId);

      if (actionButton) {
        actionButton.textContent = `${actionPrefix} ${selectedCount} 个${itemLabel}`;
        actionButton.disabled = totalCount === 0 || selectedCount === 0;
      }
      if (selectAllButton) selectAllButton.disabled = totalCount === 0 || selectedCount === totalCount;
      if (clearAllButton) clearAllButton.disabled = totalCount === 0 || selectedCount === 0;
      if (summary) summary.textContent = totalCount === 0
        ? '没有可选项'
        : `已选择 ${selectedCount} / ${totalCount} 个${itemLabel}`;
    }

    function setSelection(selector, checked, update) {
      const options = [...document.querySelectorAll(`.${selector}`)].filter(option => !option.disabled);
      if (options.length === 0) {
        update();
        return;
      }
      options.forEach(option => { option.checked = checked; });
      update();
    }

    function updateAudioSelection() {
      updateSelectionControls({
        selector: 'audio-select',
        actionButtonId: 'audioActionButton',
        selectAllButtonId: 'audioSelectAllButton',
        clearAllButtonId: 'audioClearAllButton',
        summaryId: 'audioSelectionSummary',
        actionPrefix: '移动选中的',
        itemLabel: '音频'
      });
    }

    function updateDocumentSelection() {
      updateSelectionControls({
        selector: 'document-select',
        actionButtonId: 'documentActionButton',
        selectAllButtonId: 'documentSelectAllButton',
        clearAllButtonId: 'documentClearAllButton',
        summaryId: 'documentSelectionSummary',
        actionPrefix: '处理选中的',
        itemLabel: '文档'
      });
    }
