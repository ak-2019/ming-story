    // ===== 全局搜索命令面板 =====
    const SEARCH_HISTORY_KEY = 'fileManager_search_history_v1';
    const RECENT_FILES_KEY = 'fileManager_recent_files_v1';
    const GLOBAL_SEARCH_FILTERS = [
      { key: 'all', label: '全部' },
      { key: 'files', label: '文件与全文' },
      { key: 'episodes', label: '本地剧集' },
      { key: 'chronology', label: '纪年与大事' },
      { key: 'logs', label: '操作日志' },
      { key: 'commands', label: '快捷命令' }
    ];
    const GLOBAL_COMMANDS = [
      { id: 'chronology', label: '打开时间轴纪年', keywords: '纪年 时间轴 年号 chronology', action: () => showChronology() },
      { id: 'pack', label: '创作素材包与缺口检查', keywords: '素材 缺口 剧集 pack', action: () => openChronologyPackModal() },
      { id: 'data', label: '纪年数据维护', keywords: '数据 大事记 对照 映射 导入 导出', action: () => openChronologyDataManager() },
      { id: 'dashboard', label: '打开统计概览', keywords: '统计 概览 扫描 dashboard', action: () => showDashboard() },
      { id: 'logs', label: '打开操作日志', keywords: '日志 记录 logs', action: () => viewLogs() },
      { id: 'duplicates', label: '重复音频检测', keywords: '重复 音频 查重 duplicate', action: () => findDuplicateAudio() },
      { id: 'rename', label: '批量重命名', keywords: '重命名 补零 rename', action: () => openBatchRenameModal() },
      { id: 'maintenance', label: '数据安全与维护', keywords: '备份 校验 清理 维护', action: () => openMaintenanceModal() },
      { id: 'appearance', label: '外观与主题设置', keywords: '主题 护眼 夜间 字号 外观', action: () => openAppearanceModal() },
      { id: 'help', label: '快捷键帮助', keywords: '快捷键 帮助 键盘', action: () => openShortcutsHelp() }
    ];
    const globalSearchState = {
      open: false,
      query: '',
      results: [],
      activeIndex: -1,
      returnFocus: null,
      timer: 0,
      loading: false,
      requestId: 0,
      filter: 'all',
      expandedGroups: new Set()
    };

    function getSearchHistory() {
      const store = readJsonStorage(SEARCH_HISTORY_KEY, { items: [] });
      return Array.isArray(store.items) ? store.items.filter(item => typeof item === 'string' && item.trim()).slice(0, 8) : [];
    }

    function recordSearchHistory(query) {
      const text = String(query || '').trim();
      if (!text) return;
      const items = [text, ...getSearchHistory().filter(item => item !== text)].slice(0, 8);
      writeJsonStorage(SEARCH_HISTORY_KEY, { items });
    }

    function getRecentFiles() {
      const store = readJsonStorage(RECENT_FILES_KEY, { items: [] });
      if (!Array.isArray(store.items)) return [];
      const normalize = value => String(value || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
      const rootKey = normalize(currentRoot);
      return store.items.filter(item => {
        if (!item || !item.fullPath || !item.name) return false;
        if (!rootKey) return true;
        const itemRoot = normalize(item.root);
        if (itemRoot) return itemRoot === rootKey;
        return normalize(item.fullPath).startsWith(`${rootKey}/`);
      }).slice(0, 10);
    }

    function recordRecentFile(fullPath, name) {
      if (!fullPath || !name) return;
      const store = readJsonStorage(RECENT_FILES_KEY, { items: [] });
      const all = Array.isArray(store.items) ? store.items.filter(item => item && item.fullPath && item.name) : [];
      const items = [{ fullPath, name, root: currentRoot || '' }, ...all.filter(item => item.fullPath !== fullPath)].slice(0, 20);
      writeJsonStorage(RECENT_FILES_KEY, { items });
    }

    function removeRecentFile(fullPath) {
      if (!fullPath) return;
      const store = readJsonStorage(RECENT_FILES_KEY, { items: [] });
      const items = Array.isArray(store.items) ? store.items.filter(item => item && item.fullPath !== fullPath) : [];
      writeJsonStorage(RECENT_FILES_KEY, { items });
    }

    function globalSearchVisibleGroups() {
      const groups = [];
      for (const group of globalSearchState.results || []) {
        if (globalSearchState.filter !== 'all' && group.key !== globalSearchState.filter) continue;
        const expanded = globalSearchState.expandedGroups.has(group.key);
        const items = expanded ? group.items : group.items.slice(0, group.limit || 6);
        if (!items.length) continue;
        groups.push({ ...group, visibleItems: items, hasMore: group.items.length > items.length });
      }
      return groups;
    }

    function globalSearchFlatItems() {
      const flat = [];
      for (const group of globalSearchVisibleGroups()) {
        for (const item of group.visibleItems) flat.push(item);
      }
      return flat;
    }

    function openGlobalSearch() {
      const overlay = document.getElementById('globalSearchOverlay');
      if (!overlay) return;
      globalSearchState.open = true;
      globalSearchState.returnFocus = document.activeElement;
      globalSearchState.query = '';
      globalSearchState.results = [];
      globalSearchState.activeIndex = -1;
      globalSearchState.loading = false;
      globalSearchState.filter = 'all';
      globalSearchState.expandedGroups = new Set();
      globalSearchState.requestId++;
      clearTimeout(globalSearchState.timer);
      const input = document.getElementById('globalSearchInput');
      if (input) input.value = '';
      const clearButton = document.getElementById('globalSearchClear');
      if (clearButton) clearButton.hidden = true;
      renderGlobalSearchResults();
      overlay.classList.add('show');
      overlay.setAttribute('aria-hidden', 'false');
      const targetInput = document.getElementById('globalSearchInput');
      if (targetInput) targetInput.focus();
      ensureChronologyData().catch(() => {});
      loadChronologyEpisodes();
    }

    function closeGlobalSearch(options = {}) {
      const overlay = document.getElementById('globalSearchOverlay');
      clearTimeout(globalSearchState.timer);
      globalSearchState.open = false;
      globalSearchState.loading = false;
      globalSearchState.requestId++;
      if (overlay && overlay.classList.contains('show')) {
        overlay.classList.remove('show');
        overlay.setAttribute('aria-hidden', 'true');
      }
      const target = globalSearchState.returnFocus;
      globalSearchState.returnFocus = null;
      if (options.restoreFocus !== false) restoreFocus(target);
    }

    function handleGlobalSearchInput(value) {
      globalSearchState.query = String(value || '');
      const clearButton = document.getElementById('globalSearchClear');
      if (clearButton) clearButton.hidden = !globalSearchState.query.trim();
      clearTimeout(globalSearchState.timer);
      globalSearchState.requestId++;
      globalSearchState.expandedGroups = new Set();
      const query = globalSearchState.query.trim();
      if (!query) {
        globalSearchState.loading = false;
        globalSearchState.results = [];
        globalSearchState.activeIndex = -1;
        globalSearchState.filter = 'all';
        renderGlobalSearchResults();
        return;
      }
      globalSearchState.loading = true;
      renderGlobalSearchResults();
      globalSearchState.timer = setTimeout(runGlobalSearch, 180);
    }

    function searchTreeItems(terms) {
      const container = document.getElementById('treeContainer');
      if (!container) return [];
      const items = [];
      for (const label of container.querySelectorAll('.tree-label')) {
        if (label.closest('.filter-miss')) continue;
        const name = label.dataset.name || '';
        if (!terms.every(term => name.toLowerCase().includes(term))) continue;
        const isDirectory = label.dataset.type === 'directory';
        const parentPath = (label.dataset.fullPath || '').replace(/[\\/][^\\/]*$/, '');
        items.push({
          type: isDirectory ? 'directory' : 'file',
          name,
          fullPath: label.dataset.fullPath || '',
          meta: `${isDirectory ? '文件夹' : '文件'} · ${parentPath.split(/[\\/]/).pop() || ''}`
        });
        if (items.length >= 30) break;
      }
      return items;
    }

    function searchEpisodeItems(terms) {
      const items = [];
      for (const episode of chronologyEpisodeState.episodes || []) {
        const text = `${episode.name} ${episode.title || ''} 第${episode.episodeNumber || ''}集`.toLowerCase();
        if (!terms.every(term => text.includes(term))) continue;
        const wordFile = episode.wordFiles && episode.wordFiles[0];
        items.push({
          type: 'episode',
          name: `第${episode.episodeNumber || '?'}集 ${episode.title || episode.name}`,
          meta: `${episode.name} · 文档 ${episode.wordCount || 0} · 音频 ${episode.audioCount || 0}`,
          folder: episode.name,
          path: wordFile ? wordFile.fullPath : '',
          file: wordFile ? wordFile.name : ''
        });
        if (items.length >= 30) break;
      }
      return items;
    }

    function searchChronologyItems(terms) {
      if (!MING_ERAS.length) return [];
      const items = [];
      for (let eraIndex = 0; eraIndex < MING_ERAS.length; eraIndex++) {
        const era = MING_ERAS[eraIndex];
        for (let year = 1; year <= era.years; year++) {
          const gregorian = eraYearGregorian(era, year);
          const events = getEraEvents(era.name, year);
          const compare = getChronologyCompare(era, year);
          const progress = getChronologyProgress(era, year);
          const text = [
            eraYearFullLabel(era, year), eraYearLabel(era.name, year), String(gregorian),
            ganzhiOfYear(gregorian), zodiacOfYear(gregorian), era.name, era.emperor,
            ...events.map(event => `${event.category} ${event.text}`),
            ...Object.entries(compare).map(([region, content]) => `${region} ${content}`),
            progress.note
          ].join(' ').toLowerCase();
          if (!terms.every(term => text.includes(term))) continue;
          const matchedEvent = events.find(event => terms.every(term => `${event.category} ${event.text}`.toLowerCase().includes(term)));
          const matchedCompare = Object.entries(compare).find(([region, content]) => terms.every(term => `${region} ${content}`.toLowerCase().includes(term)));
          let snippet = `${era.emperor} · ${eraYearLabel(era.name, year)}`;
          if (matchedEvent) snippet = `[${matchedEvent.category}] ${matchedEvent.text}`;
          else if (matchedCompare) snippet = `${matchedCompare[0]}：${matchedCompare[1]}`;
          else if (progress.note && terms.every(term => progress.note.toLowerCase().includes(term))) snippet = `备注：${progress.note}`;
          else if (events[0]) snippet = `[${events[0].category}] ${events[0].text}`;
          items.push({ type: 'year', name: eraYearFullLabel(era, year), meta: snippet, eraIndex, year });
          if (items.length >= 30) break;
        }
        if (items.length >= 30) break;
      }
      return items;
    }

    async function runGlobalSearch() {
      const query = globalSearchState.query.trim();
      if (!query || !globalSearchState.open) return;
      const requestId = ++globalSearchState.requestId;
      const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
      const root = currentRoot || document.getElementById('rootPath').value.trim();
      const rootContext = rootContextId;
      try { await ensureChronologyData(); } catch (e) {}
      await loadChronologyEpisodes();
      if (requestId !== globalSearchState.requestId || !globalSearchState.open) return;
      if (rootContext !== rootContextId) { runGlobalSearch(); return; }
      const commands = GLOBAL_COMMANDS
        .filter(command => terms.every(term => `${command.label} ${command.keywords}`.toLowerCase().includes(term)))
        .map(command => ({ type: 'command', id: command.id, label: command.label, meta: command.keywords }));
      let fileItems = [];
      let logItems = [];
      if (root) {
        try {
          const [searchResp, logResp] = await Promise.all([
            fetch(`/api/search-files?root=${encodeURIComponent(root)}&q=${encodeURIComponent(query)}&limit=12`).then(response => response.json()).catch(() => null),
            fetch(`/api/logs-search?root=${encodeURIComponent(root)}&q=${encodeURIComponent(query)}&limit=12`).then(response => response.json()).catch(() => null)
          ]);
          if (requestId !== globalSearchState.requestId || !globalSearchState.open) return;
          if (rootContext !== rootContextId) { runGlobalSearch(); return; }
          if (searchResp && searchResp.success && searchResp.data) {
            const nameItems = (searchResp.data.nameMatches || []).map(item => ({
              type: item.type === 'directory' ? 'directory' : 'file',
              name: item.name,
              fullPath: item.fullPath,
              meta: item.type === 'directory' ? `文件夹 · ${item.parent}` : `${item.kind ? `${item.kind.toUpperCase()} · ` : ''}${item.parent}`
            }));
            const contentItems = (searchResp.data.contentMatches || []).map(item => ({
              type: 'file',
              name: item.name,
              fullPath: item.fullPath,
              meta: `内容命中 · ${item.parent} · ${item.snippet || ''}`
            }));
            fileItems = [...nameItems, ...contentItems];
          }
          if (logResp && logResp.success && Array.isArray(logResp.data)) {
            logItems = logResp.data.map(entry => ({
              type: 'log',
              name: `${entry.date}${entry.time ? ` ${entry.time}` : ''}${entry.action ? ` · ${entry.action}` : ''}`,
              meta: entry.text || '',
              file: entry.file,
              date: entry.date
            }));
          }
        } catch (e) {}
      }
      if (!fileItems.length) fileItems = searchTreeItems(terms);
      const groups = [];
      if (commands.length) groups.push({ key: 'commands', label: '快捷命令', items: commands, limit: 5 });
      if (fileItems.length) groups.push({ key: 'files', label: '文件与全文', items: fileItems, limit: 6 });
      const episodeItems = searchEpisodeItems(terms);
      if (episodeItems.length) groups.push({ key: 'episodes', label: '本地剧集', items: episodeItems, limit: 6 });
      const chronologyItems = searchChronologyItems(terms);
      if (chronologyItems.length) groups.push({ key: 'chronology', label: '纪年与大事', items: chronologyItems, limit: 6 });
      if (logItems.length) groups.push({ key: 'logs', label: '操作日志', items: logItems, limit: 6 });
      if (requestId !== globalSearchState.requestId || !globalSearchState.open) return;
      if (rootContext !== rootContextId) { runGlobalSearch(); return; }
      globalSearchState.loading = false;
      globalSearchState.results = groups;
      globalSearchState.expandedGroups = new Set();
      globalSearchState.activeIndex = globalSearchVisibleGroups().length ? 0 : -1;
      renderGlobalSearchResults();
    }

    function renderGlobalSearchEmptyHtml() {
      const recent = getRecentFiles();
      const history = getSearchHistory();
      let html = '';
      if (recent.length) {
        html += `<div class="global-search-group" role="group" aria-label="最近打开"><div class="global-search-group-title">最近打开<span>${recent.length}</span></div>${recent.map(file => `<button type="button" class="global-search-item" role="option" data-action="global-search-recent" data-path="${escapeHtml(file.fullPath)}" data-file="${escapeHtml(file.name)}"><span class="global-search-item-icon" aria-hidden="true">${iconMarkup('log')}</span><span class="global-search-item-body"><span class="global-search-item-name">${escapeHtml(file.name)}</span></span><span class="global-search-item-kind">最近</span></button>`).join('')}</div>`;
      }
      if (history.length) {
        html += `<div class="global-search-history"><span>最近搜索</span>${history.map(item => `<button type="button" class="global-search-history-chip" data-action="global-search-history" data-query="${escapeHtml(item)}">${escapeHtml(item)}</button>`).join('')}</div>`;
      }
      html += `<div class="global-search-group" role="group" aria-label="快捷命令"><div class="global-search-group-title">快捷命令<span>${GLOBAL_COMMANDS.length}</span></div>${GLOBAL_COMMANDS.map(command => `<button type="button" class="global-search-item" role="option" data-action="global-search-command" data-command="${command.id}"><span class="global-search-item-icon" aria-hidden="true">${iconMarkup('chevron-down')}</span><span class="global-search-item-body"><span class="global-search-item-name">${escapeHtml(command.label)}</span><span class="global-search-item-meta">${escapeHtml(command.keywords)}</span></span><span class="global-search-item-kind">命令</span></button>`).join('')}</div>`;
      return html;
    }

    function renderGlobalSearchFilterBar() {
      return `<div class="global-search-filters" role="group" aria-label="结果类型">${GLOBAL_SEARCH_FILTERS.map(filter => `<button type="button" class="global-search-filter${globalSearchState.filter === filter.key ? ' active' : ''}" data-action="global-search-filter" data-filter="${filter.key}" aria-pressed="${globalSearchState.filter === filter.key ? 'true' : 'false'}">${filter.label}</button>`).join('')}</div>`;
    }

    function renderGlobalSearchResults() {
      const container = document.getElementById('globalSearchResults');
      const summary = document.getElementById('globalSearchSummary');
      if (!container) return;
      const query = globalSearchState.query.trim();
      const filterBar = renderGlobalSearchFilterBar();
      if (!query) {
        container.innerHTML = renderGlobalSearchEmptyHtml();
        if (summary) summary.textContent = '';
        return;
      }
      if (globalSearchState.loading) {
        container.innerHTML = `${filterBar}<div class="global-search-empty"><div class="loading"></div><span>正在搜索...</span></div>`;
        if (summary) summary.textContent = '';
        return;
      }
      const groups = globalSearchVisibleGroups();
      if (!groups.length) {
        container.innerHTML = `${filterBar}<div class="global-search-empty">${iconMarkup('search')}<span>没有找到与“${escapeHtml(query)}”相关的内容</span></div>`;
        if (summary) summary.textContent = '';
        return;
      }
      const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
      let flatIndex = -1;
      let visibleCount = 0;
      const html = groups.map(group => {
        const items = group.visibleItems.map(item => {
          flatIndex++;
          visibleCount++;
          const active = flatIndex === globalSearchState.activeIndex;
          const icon = item.type === 'command' ? 'chevron-down' : item.type === 'year' ? 'calendar' : item.type === 'log' ? 'log' : 'book';
          const kindLabel = item.type === 'command' ? '命令' : group.label;
          return `<button type="button" class="global-search-item${active ? ' active' : ''}" role="option" aria-selected="${active ? 'true' : 'false'}" data-action="global-search-pick" data-flat-index="${flatIndex}" data-group="${group.key}">
            <span class="global-search-item-icon" aria-hidden="true">${iconMarkup(icon)}</span>
            <span class="global-search-item-body"><span class="global-search-item-name">${highlightChronologyText(item.label || item.name, terms)}</span><span class="global-search-item-meta">${highlightChronologyText(item.meta || '', terms)}</span></span>
            <span class="global-search-item-kind">${escapeHtml(kindLabel)}</span>
          </button>`;
        }).join('');
        const more = group.hasMore
          ? `<button type="button" class="global-search-more" data-action="global-search-more" data-group="${group.key}">展开全部 ${group.items.length} 条</button>`
          : '';
        return `<div class="global-search-group" role="group" aria-label="${escapeHtml(group.label)}"><div class="global-search-group-title">${escapeHtml(group.label)}<span>${group.items.length}</span></div>${items}${more}</div>`;
      }).join('');
      container.innerHTML = filterBar + html;
      if (summary) summary.textContent = `显示 ${visibleCount} 条结果`;
      const activeItem = container.querySelector('.global-search-item.active');
      if (activeItem) activeItem.scrollIntoView({ block: 'nearest' });
    }

    function maybeShowGlobalSearchInput() {
      const input = document.getElementById('globalSearchInput');
      if (input) input.focus();
    }

    function setGlobalSearchFilter(filter) {
      globalSearchState.filter = filter;
      globalSearchState.activeIndex = globalSearchVisibleGroups().length ? 0 : -1;
      renderGlobalSearchResults();
      maybeShowGlobalSearchInput();
    }

    function expandGlobalSearchGroup(groupKey) {
      const previous = globalSearchFlatItems()[globalSearchState.activeIndex] || null;
      globalSearchState.expandedGroups.add(groupKey);
      if (previous) {
        const index = globalSearchFlatItems().indexOf(previous);
        globalSearchState.activeIndex = index >= 0 ? index : 0;
      }
      renderGlobalSearchResults();
      maybeShowGlobalSearchInput();
    }

    function moveGlobalSearchActive(delta) {
      const total = globalSearchFlatItems().length;
      if (!total) return;
      const next = Math.max(0, Math.min(total - 1, globalSearchState.activeIndex + delta));
      if (next === globalSearchState.activeIndex) return;
      globalSearchState.activeIndex = next;
      renderGlobalSearchResults();
    }

    function pickGlobalSearchResult(flatIndex) {
      const item = globalSearchFlatItems()[flatIndex];
      if (!item) return;
      executeGlobalSearchItem(item);
    }

    function pickGlobalSearchActive() {
      if (globalSearchState.loading) return;
      if (globalSearchState.activeIndex < 0) {
        if (!globalSearchFlatItems().length) return;
        globalSearchState.activeIndex = 0;
      }
      pickGlobalSearchResult(globalSearchState.activeIndex);
    }

    function executeGlobalCommand(commandId) {
      const command = GLOBAL_COMMANDS.find(item => item.id === commandId);
      if (!command) return;
      closeGlobalSearch();
      command.action();
    }

    function executeGlobalSearchItem(item) {
      const query = globalSearchState.query.trim();
      if (query) recordSearchHistory(query);
      if (item.type === 'command') {
        executeGlobalCommand(item.id);
        return;
      }
      closeGlobalSearch({ restoreFocus: false });
      if (item.type === 'file') {
        previewFile(item.fullPath, item.name);
      } else if (item.type === 'directory') {
        jumpToTreeItem(item.name, { fullPath: item.fullPath, type: 'directory' });
      } else if (item.type === 'episode') {
        if (item.path && item.file) previewFile(item.path, item.file);
        else locateChronologyEpisode(item.folder);
      } else if (item.type === 'year') {
        showChronology().then(() => {
          if (currentContentView !== 'chronology') return;
          openChronologyDrawer(item.eraIndex, item.year, null);
          scrollChronologyEraIntoView(item.eraIndex);
        });
      } else if (item.type === 'log') {
        viewLogs({ dateFile: item.file, query });
      }
    }
