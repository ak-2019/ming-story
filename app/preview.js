    // ===== Preview =====
    function fileNameFromPath(filePath) {
      return String(filePath || '').split(/[\\/]/).pop() || '';
    }

    function getCandidateFileNeighbors(fullPath) {
      const index = documentCandidates.findIndex(item => item.file === fullPath);
      if (index < 0) return null;
      const toEntry = item => ({ fullPath: item.file, name: fileNameFromPath(item.relativePath || item.file) });
      return {
        prev: index > 0 ? toEntry(documentCandidates[index - 1]) : null,
        next: index < documentCandidates.length - 1 ? toEntry(documentCandidates[index + 1]) : null,
        index,
        total: documentCandidates.length,
        source: 'candidates'
      };
    }

    function getTreeFileNeighbors(fullPath) {
      const container = document.getElementById('treeContainer');
      const current = [...container.querySelectorAll('.tree-label[data-type="file"]')]
        .find(label => label.dataset.fullPath === fullPath);
      if (!current) return null;
      const parent = current.closest('.tree-children') || container;
      const siblings = [...parent.children]
        .filter(item => item.classList && item.classList.contains('tree-item') && !item.classList.contains('filter-miss'))
        .map(item => item.querySelector(':scope > .tree-label'))
        .filter(label => label && label.dataset.type === 'file');
      const index = siblings.indexOf(current);
      if (index < 0) return null;
      const toEntry = label => ({
        fullPath: label.dataset.fullPath,
        name: label.querySelector('.tree-name')?.dataset.name || label.dataset.name || ''
      });
      return {
        prev: index > 0 ? toEntry(siblings[index - 1]) : null,
        next: index < siblings.length - 1 ? toEntry(siblings[index + 1]) : null,
        index,
        total: siblings.length,
        source: 'tree'
      };
    }

    function computePreviewNeighbors(fullPath) {
      if (documentListReturn) {
        const candidateNeighbors = getCandidateFileNeighbors(fullPath);
        if (candidateNeighbors) return candidateNeighbors;
      }
      return getTreeFileNeighbors(fullPath);
    }

    function clearDocumentListReturn() {
      documentListReturn = null;
      document.querySelectorAll('[data-action="back-to-doc-list"]').forEach(el => el.remove());
      if (currentPreviewNeighbors && currentPreviewNeighbors.source === 'candidates') {
        currentPreviewNeighbors = null;
        document.querySelectorAll('.preview-nav').forEach(el => el.remove());
      }
    }

    function navigatePreview(direction) {
      if (!currentPreviewNeighbors) return;
      const target = direction < 0 ? currentPreviewNeighbors.prev : currentPreviewNeighbors.next;
      if (!target) return;
      previewFile(target.fullPath, target.name, { fromDocumentList: Boolean(documentListReturn) });
    }

    async function previewFile(fullPath, fileName, options = {}) {
      const fromDocumentList = Boolean(options.fromDocumentList);
      const autoplay = Boolean(options.autoplay);
      if (!fromDocumentList) clearDocumentListReturn();
      lastPreviewRequest = { fullPath, fileName, fromDocumentList };
      currentPreviewNeighbors = computePreviewNeighbors(fullPath);
      const requestId = ++previewRequestId;
      const requestRootContextId = rootContextId;
      const requestRoot = currentRoot;
      stopDashboardRequest();
      currentContentView = 'preview';
      currentPreviewPath = fullPath;
      closeChronologyDrawer({ restoreFocus: false });
      setDashboardButtonActive(false);
      setChronologyButtonActive(false);
      if (activePreviewController) activePreviewController.abort();
      clearWordPreviewListeners();
      stopAudioPreview();
      const controller = new AbortController();
      activePreviewController = controller;
      const area = document.getElementById('previewArea');
      area.innerHTML = previewSkeleton('正在展卷...');
      area.scrollTop = 0;
      _tocOriginalHtml = '';
      _tocReadingHtml = '';
      _tocReadingBuilt = false;

      try {
        const resp = await fetch(`/api/preview?root=${encodeURIComponent(requestRoot)}&path=${encodeURIComponent(fullPath)}`, { signal: controller.signal });
        const data = await resp.json();
        if (requestId !== previewRequestId || requestRootContextId !== rootContextId || requestRoot !== currentRoot) return;

        if (!data.success) {
          if (options.fromRecent && /不存在|不是文件/.test(String(data.error || ''))) {
            removeRecentFile(fullPath);
            showToast(`最近文件已不存在或已移动：${fileName}`, 'info');
            showHomeView();
            return;
          }
          if (data.code === 'FILE_TOO_LARGE' || data.code === 'PREVIEW_UNAVAILABLE') {
            const noticeTitle = data.code === 'FILE_TOO_LARGE'
              ? '文件较大，已停止浏览器预览'
              : '当前未启用浏览器预览';
            area.innerHTML = renderPreviewTitle(data, fileName) + `<div class="result-item info"><div class="result-file">${noticeTitle}</div><div class="result-detail">${escapeHtml(data.error)}</div></div>`;
          } else {
            area.innerHTML = errorPlaceholder(data.error, { retry: true });
          }
          return;
        }

        recordRecentFile(fullPath, fileName);
        let html = renderPreviewTitle(data, fileName);

        if (data.type === 'excel') {
          html += `<div class="excel-view-bar">
            <button class="excel-view-btn" id="btnExcelOriginal" data-action="excel-view" data-view="original">原样视图</button>
            <button class="excel-view-btn active" id="btnExcelReading" data-action="excel-view" data-view="reading">阅读视图</button>
          </div>`;
          const sheetNames = Object.keys(data.data);
          const styledData = data.styled || {};
          // Original view (styled tables)
          html += `<div id="excelOriginalView" hidden>`;
          if (sheetNames.length > 1) {
            html += '<div class="sheet-tabs">';
            sheetNames.forEach((name, i) => {
              html += `<button type="button" class="sheet-tab ${i === 0 ? 'active' : ''}" data-sheet-index="${i}" data-action="switch-sheet" data-index="${i}" data-parent="excelOriginalView">${escapeHtml(name)}</button>`;
            });
            html += '</div>';
          }
          sheetNames.forEach((name, i) => {
            html += `<div class="sheet-content excel-original-view" data-sheet-index="${i}" ${i > 0 ? 'hidden' : ''}>${styledData[name] || data.data[name]}</div>`;
          });
          html += `</div>`;
          // Reading view (plain tables)
          html += `<div id="excelReadingView">`;
          if (sheetNames.length > 1) {
            html += '<div class="sheet-tabs">';
            sheetNames.forEach((name, i) => {
              html += `<button type="button" class="sheet-tab ${i === 0 ? 'active' : ''}" data-sheet-index="${i}" data-action="switch-sheet" data-index="${i}" data-parent="excelReadingView">${escapeHtml(name)}</button>`;
            });
            html += '</div>';
          }
          sheetNames.forEach((name, i) => {
            html += `<div class="sheet-content" data-sheet-index="${i}" ${i > 0 ? 'hidden' : ''}>${data.data[name]}</div>`;
          });
          html += `</div>`;
        } else if (data.type === 'word') {
          html += `<div class="word-wrap"><div class="word-toc" id="wordToc"><div class="word-view-bar"><button class="word-view-btn active" id="btnViewOriginal" data-action="word-view" data-view="original">原样</button><button class="word-view-btn" id="btnViewReading" data-action="word-view" data-view="reading">阅读</button></div><div class="word-search"><div class="word-search-row"><div class="word-search-field"><input type="text" id="wordSearchInput" class="word-search-input" placeholder="搜索内容..." autocomplete="off"><button type="button" class="word-search-clear" id="wordSearchClear" data-action="word-clear" aria-label="清空搜索" title="清空搜索" hidden>${iconMarkup('close')}</button></div><button type="button" class="word-search-btn" data-action="word-search" aria-label="搜索" title="搜索">${iconMarkup('search')}</button></div><div class="word-search-row word-search-nav" id="wordSearchNav" hidden><span id="wordSearchCount" class="word-search-count"></span><button type="button" class="word-search-nav-btn" data-action="word-nav" data-dir="-1" aria-label="上一个匹配" title="上一个匹配">${iconMarkup('chevron-up')}</button><button type="button" class="word-search-nav-btn" data-action="word-nav" data-dir="1" aria-label="下一个匹配" title="下一个匹配">${iconMarkup('chevron-down')}</button></div></div><div class="word-toc-title">目 录</div><div id="wordTocLinks"></div></div><div id="wordOriginalView"><div class="word-preview-container" id="wordContainer"></div></div><div id="wordReadingView" hidden><div class="word-reading-view" id="wordReadingBody">${sanitizePreviewHtml(data.html || '')}</div></div></div>`;
        } else if (data.type === 'text') {
          if (data.fileName && data.fileName.toLowerCase().endsWith('.log')) {
            html += `<div class="log-search-bar">
              <input type="text" id="previewLogSearchInput" class="log-search-input" placeholder="搜索日志内容..." autocomplete="off">
              <span id="previewLogSearchCount" class="log-search-count"></span>
              <button type="button" class="log-nav-btn" data-action="log-nav" data-dir="-1" data-target="logPreviewContent" aria-label="上一个匹配">▲</button>
              <button type="button" class="log-nav-btn" data-action="log-nav" data-dir="1" data-target="logPreviewContent" aria-label="下一个匹配">▼</button>
            </div>`;
            html += `<div class="text-preview log-preview" id="logPreviewContent">${formatLogContent(data.data)}</div>`;
          } else {
            html += `<div class="text-preview">${escapeHtml(data.data)}</div>`;
          }
        } else if (data.type === 'audio') {
          const mediaUrl = `/api/media?root=${encodeURIComponent(requestRoot)}&path=${encodeURIComponent(fullPath)}`;
          audioPlaylistState = getAudioPlaylist(fullPath);
          const prefs = getAudioPrefs();
          const currentRate = Number(prefs.speed) || 1;
          html += `<div class="audio-preview">
            <table class="audio-info-table" aria-label="音频文件信息"><tbody>
              <tr><th scope="row">时长</th><td id="audioDuration">读取中...</td><th scope="row">类型</th><td>${escapeHtml(data.format || '音频')}</td></tr>
              <tr><th scope="row">修改日期</th><td>${escapeHtml(formatFileTime(data.mtime) || '未知')}</td><th scope="row">大小</th><td>${escapeHtml(formatFileSize(data.size) || '未知')}</td></tr>
              ${data.formatDetails ? `<tr><th scope="row">格式介绍</th><td colspan="3">${escapeHtml(data.formatDetails.introduction || '')}</td></tr>
              <tr><th scope="row">格式对比</th><td colspan="3">${escapeHtml(data.formatDetails.comparison || '')}</td></tr>` : ''}
            </tbody></table>
            <div class="audio-player-row">
              <audio class="audio-player" id="audioPlayer" controls preload="metadata" src="${escapeHtml(mediaUrl)}"></audio>
              <label class="audio-speed-control" for="audioPlaybackRate">
                <span class="audio-speed-label"><span class="audio-speed-symbol" aria-hidden="true">×</span><span>倍速</span></span>
                <select id="audioPlaybackRate" aria-label="播放速度">
                  <option value="0.5">0.5×</option>
                  <option value="0.75">0.75×</option>
                  <option value="1" selected>1.0×</option>
                  <option value="1.25">1.25×</option>
                  <option value="1.5">1.5×</option>
                  <option value="2">2.0×</option>
                </select>
              </label>
              <div class="audio-rate-buttons" role="group" aria-label="快捷倍速">
                ${[0.75, 1, 1.25, 1.5, 2].map(rate => `<button type="button" class="audio-rate-btn${rate === currentRate ? ' active' : ''}" data-action="audio-set-rate" data-rate="${rate}">${rate}×</button>`).join('')}
              </div>
              <span class="audio-now-playing" aria-hidden="true"><span class="audio-eq"><i></i><i></i><i></i><i></i></span><span>播放中</span></span>
            </div>
            <div id="audioPlaylistMount">${renderAudioPlaylistPanelHtml()}</div>
            <div class="audio-preview-status" id="audioPreviewStatus" hidden></div>
          </div>`;
        } else if (data.type === 'pdf') {
          const pdfUrl = `/api/pdf?root=${encodeURIComponent(requestRoot)}&path=${encodeURIComponent(fullPath)}`;
          html += `<div class="pdf-preview-wrap"><iframe class="pdf-preview" src="${escapeHtml(pdfUrl)}" title="${escapeHtml(fileName)}"></iframe></div>`;
        } else if (data.type === 'zip') {
          html += `<div class="zip-preview" id="zipPreview"><div class="preview-placeholder"><div class="loading"></div><span class="placeholder-text">正在读取压缩包...</span></div></div>`;
        } else if (data.type === 'image') {
          html += `<img class="image-preview" src="${escapeHtml(data.data)}" alt="${escapeHtml(data.fileName || '')}">`;
        }

        area.innerHTML = html;
        if (data.type === 'excel') {
          initExcelFilterUI();
        } else if (data.type === 'word') {
          renderDocx(data.data, data.headings || [], requestId);
        } else if (data.type === 'audio') {
          initAudioPreview(data, { autoplay });
          if (getAudioPrefs().scope === 'all' && audioGlobalList.root !== requestRoot) {
            ensureAudioGlobalList(requestRoot).then(() => {
              if (requestId !== previewRequestId || currentPreviewPath !== fullPath || currentContentView !== 'preview') return;
              audioPlaylistState = getAudioPlaylist(fullPath);
              refreshAudioPanel();
            }).catch(() => {
              if (requestId !== previewRequestId || currentPreviewPath !== fullPath) return;
              const prefs = getAudioPrefs();
              prefs.scope = 'dir';
              saveAudioPrefs();
              audioPlaylistState = getAudioPlaylist(fullPath);
              refreshAudioPanel();
            });
          }
        } else if (data.type === 'zip') {
          loadZipPreview(requestRoot, fullPath);
        }
      } catch (e) {
        if (e.name === 'AbortError' || requestId !== previewRequestId || requestRootContextId !== rootContextId || requestRoot !== currentRoot) return;
        area.innerHTML = errorPlaceholder(`预览失败: ${e.message}`, { retry: true });
      } finally {
        if (activePreviewController === controller) activePreviewController = null;
      }
    }

    function formatAudioDuration(seconds) {
      if (!Number.isFinite(seconds) || seconds < 0) return '';
      const totalSeconds = Math.floor(seconds);
      const hours = Math.floor(totalSeconds / 3600);
      const minutes = Math.floor((totalSeconds % 3600) / 60);
      const remainingSeconds = totalSeconds % 60;
      if (hours > 0) {
        return `${hours} 小时 ${String(minutes).padStart(2, '0')} 分 ${String(remainingSeconds).padStart(2, '0')} 秒`;
      }
      if (minutes > 0) return `${minutes} 分 ${String(remainingSeconds).padStart(2, '0')} 秒`;
      return `${remainingSeconds} 秒`;
    }

    const AUDIO_PREFS_KEY = 'fileManager_audio_prefs_v1';
    let audioPrefsStore = readJsonStorage(AUDIO_PREFS_KEY, {});
    let audioPlaylistState = { items: [], index: 0 };
    let audioGlobalList = { root: '', items: [] };
    let audioApplyRate = null;
    let audioPreviewPath = '';
    let audioStopCurrentAudio = null;

    function isAudioFileName(name) {
      return /\.(mp3|wav|m4a|aac|flac|ogg|wma)$/i.test(String(name || ''));
    }

    function getAudioPrefs() {
      if (!audioPrefsStore || typeof audioPrefsStore !== 'object') audioPrefsStore = {};
      if (!audioPrefsStore.positions || typeof audioPrefsStore.positions !== 'object') audioPrefsStore.positions = {};
      if (!audioPrefsStore.bookmarks || typeof audioPrefsStore.bookmarks !== 'object') audioPrefsStore.bookmarks = {};
      const speed = Number(audioPrefsStore.speed);
      audioPrefsStore.speed = Number.isFinite(speed) && speed > 0 ? speed : 1;
      if (typeof audioPrefsStore.continuous !== 'boolean') audioPrefsStore.continuous = true;
      if (!['dir', 'all'].includes(audioPrefsStore.scope)) audioPrefsStore.scope = 'dir';
      return audioPrefsStore;
    }

    function saveAudioPrefs() {
      writeJsonStorage(AUDIO_PREFS_KEY, audioPrefsStore);
    }

    function getAudioPosition(fullPath) {
      const value = Number(getAudioPrefs().positions[fullPath]);
      return Number.isFinite(value) && value > 0 ? value : 0;
    }

    function setAudioPosition(fullPath, seconds) {
      if (!fullPath) return;
      const prefs = getAudioPrefs();
      const value = Math.floor((Number(seconds) || 0) * 10) / 10;
      if (value > 0) prefs.positions[fullPath] = value;
      else delete prefs.positions[fullPath];
      const keys = Object.keys(prefs.positions);
      if (keys.length > 300) keys.slice(0, keys.length - 300).forEach(key => delete prefs.positions[key]);
      saveAudioPrefs();
    }

    function formatAudioClock(seconds) {
      const total = Math.max(0, Math.floor(Number(seconds) || 0));
      const hours = Math.floor(total / 3600);
      const minutes = Math.floor((total % 3600) / 60);
      const secs = total % 60;
      const mm = String(minutes).padStart(2, '0');
      const ss = String(secs).padStart(2, '0');
      return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
    }

    function getAudioBookmarks(fullPath) {
      const list = getAudioPrefs().bookmarks[fullPath];
      return Array.isArray(list) ? list.filter(item => item && Number.isFinite(Number(item.time))) : [];
    }

    function saveAudioBookmarks(fullPath, list) {
      if (!fullPath) return;
      const prefs = getAudioPrefs();
      if (list.length) prefs.bookmarks[fullPath] = list;
      else delete prefs.bookmarks[fullPath];
      saveAudioPrefs();
    }

    function getAudioPlaylist(fullPath) {
      const fallbackName = fileNameFromPath(fullPath);
      const prefs = getAudioPrefs();
      if (prefs.scope === 'all' && audioGlobalList.root === currentRoot) {
        const items = audioGlobalList.items.slice();
        if (!items.some(item => item.fullPath === fullPath)) items.push({ fullPath, name: fallbackName });
        const index = Math.max(0, items.findIndex(item => item.fullPath === fullPath));
        return { items, index };
      }
      const container = document.getElementById('treeContainer');
      const current = container ? [...container.querySelectorAll('.tree-label[data-type="file"]')].find(label => label.dataset.fullPath === fullPath) : null;
      if (!current) return { items: [{ fullPath, name: fallbackName }], index: 0 };
      const parent = current.closest('.tree-children') || container;
      const items = [...parent.children]
        .filter(item => item.classList && item.classList.contains('tree-item') && !item.classList.contains('filter-miss'))
        .map(item => item.querySelector(':scope > .tree-label'))
        .filter(label => label && label.dataset.type === 'file' && isAudioFileName(label.dataset.name || ''))
        .map(label => ({ fullPath: label.dataset.fullPath, name: label.dataset.name || '' }));
      if (!items.some(item => item.fullPath === fullPath)) items.push({ fullPath, name: fallbackName });
      const episodeNumber = name => {
        const match = String(name).match(/第\s*(\d+)\s*集/);
        return match ? Number(match[1]) : Infinity;
      };
      items.sort((a, b) => {
        const episodeA = episodeNumber(a.name);
        const episodeB = episodeNumber(b.name);
        if (episodeA !== episodeB) return episodeA - episodeB;
        return a.name.localeCompare(b.name, 'zh-CN', { numeric: true });
      });
      const index = Math.max(0, items.findIndex(item => item.fullPath === fullPath));
      return { items, index };
    }

    function renderAudioPlaylistPanelHtml() {
      const prefs = getAudioPrefs();
      const fullPath = currentPreviewPath;
      const bookmarks = getAudioBookmarks(fullPath);
      const list = audioPlaylistState.items.map((item, index) => `<li class="audio-playlist-item${index === audioPlaylistState.index ? ' active' : ''}"><button type="button" class="audio-playlist-btn" data-action="audio-play-track" data-index="${index}" aria-current="${index === audioPlaylistState.index ? 'true' : 'false'}"><span class="audio-playlist-index">${index + 1}</span><span class="audio-playlist-name">${escapeHtml(item.name)}</span></button></li>`).join('');
      const bookmarkList = bookmarks.length
        ? `<ul class="audio-bookmark-list">${bookmarks.map((bookmark, index) => `<li><button type="button" class="audio-bookmark-jump" data-action="audio-jump-bookmark" data-index="${index}">${escapeHtml(bookmark.label || formatAudioClock(bookmark.time))}</button><span class="audio-bookmark-time">${formatAudioClock(bookmark.time)}</span><button type="button" class="audio-bookmark-delete" data-action="audio-delete-bookmark" data-index="${index}" aria-label="删除书签" title="删除书签">×</button></li>`).join('')}</ul>`
        : '<p class="audio-bookmarks-empty">还没有书签，播放时点击“添加当前时间书签”可快速跳转。</p>';
      return `<div class="audio-playlist" id="audioPlaylist">
        <div class="audio-playlist-head">
          <span>播放列表 <em>${audioPlaylistState.items.length} 首 · 当前第 ${audioPlaylistState.index + 1} 首</em></span>
          <div class="audio-playlist-tools">
            <button type="button" class="audio-scope-btn" data-action="audio-toggle-scope">${prefs.scope === 'all' ? '切换为当前目录' : '全部音频'}</button>
            <label class="audio-continuous-toggle"><input type="checkbox" id="audioContinuousToggle"${prefs.continuous ? ' checked' : ''}><span>连续播放</span></label>
          </div>
        </div>
        <ol class="audio-playlist-items">${list}</ol>
        <div class="audio-bookmarks">
          <div class="audio-bookmarks-head"><span>播放书签</span><button type="button" class="btn btn-outline btn-xs" data-action="audio-add-bookmark">添加当前时间书签</button></div>
          ${bookmarkList}
        </div>
      </div>`;
    }

    function refreshAudioPanel() {
      const mount = document.getElementById('audioPlaylistMount');
      if (!mount) return;
      mount.innerHTML = renderAudioPlaylistPanelHtml();
      const activeItem = mount.querySelector('.audio-playlist-item.active');
      if (activeItem) activeItem.scrollIntoView({ block: 'nearest' });
    }

    async function ensureAudioGlobalList(root) {
      if (!root) throw new Error('目录尚未加载');
      if (audioGlobalList.root === root) return audioGlobalList;
      const response = await fetch(`/api/audio-list?root=${encodeURIComponent(root)}`);
      const payload = await response.json();
      if (!payload.success) throw new Error(payload.error || '读取全部音频失败');
      if (currentRoot !== root) throw new Error('管理目录已切换');
      audioGlobalList = { root, items: payload.data || [] };
      return audioGlobalList;
    }

    async function toggleAudioScope() {
      const prefs = getAudioPrefs();
      const nextScope = prefs.scope === 'all' ? 'dir' : 'all';
      if (nextScope === 'all' && audioGlobalList.root !== currentRoot) {
        try {
          await ensureAudioGlobalList(currentRoot);
        } catch (error) {
          return showToast(`读取全部音频失败：${error.message}`, 'error');
        }
      }
      prefs.scope = nextScope;
      saveAudioPrefs();
      audioPlaylistState = getAudioPlaylist(currentPreviewPath);
      refreshAudioPanel();
      showToast(nextScope === 'all' ? '播放列表已切换为全部音频' : '播放列表已切换为当前目录', 'info');
    }

    function addAudioBookmark() {
      const player = document.getElementById('audioPlayer');
      if (!player || !currentPreviewPath) return;
      const time = Math.floor((Number(player.currentTime) || 0) * 10) / 10;
      if (!(time > 0)) return showToast('请先播放到需要标记的位置', 'info');
      const list = getAudioBookmarks(currentPreviewPath).slice();
      const label = `书签 ${formatAudioClock(time)}`;
      list.push({ time, label });
      list.sort((a, b) => Number(a.time) - Number(b.time));
      saveAudioBookmarks(currentPreviewPath, list);
      refreshAudioPanel();
      showToast(`已添加书签 ${formatAudioClock(time)}`, 'success');
    }

    function jumpAudioBookmark(index) {
      const bookmarks = getAudioBookmarks(currentPreviewPath);
      const bookmark = bookmarks[index];
      const player = document.getElementById('audioPlayer');
      if (!bookmark || !player) return;
      try { player.currentTime = Number(bookmark.time) || 0; } catch (e) {}
      player.play().catch(() => {});
    }

    function deleteAudioBookmark(index) {
      const list = getAudioBookmarks(currentPreviewPath).slice();
      if (index < 0 || index >= list.length) return;
      list.splice(index, 1);
      saveAudioBookmarks(currentPreviewPath, list);
      refreshAudioPanel();
      showToast('已删除书签', 'info');
    }

    function playAudioPlaylistTrack(index) {
      const item = audioPlaylistState.items[index];
      if (!item) return;
      if (item.fullPath === currentPreviewPath) {
        const player = document.getElementById('audioPlayer');
        if (player) player.play().catch(() => {});
        return;
      }
      previewFile(item.fullPath, item.name, { autoplay: true });
    }

    function initAudioPreview(data, options = {}) {
      const player = document.getElementById('audioPlayer');
      const duration = document.getElementById('audioDuration');
      const status = document.getElementById('audioPreviewStatus');
      const playbackRate = document.getElementById('audioPlaybackRate');
      if (!player || !duration || !status || !playbackRate) return;

      const prefs = getAudioPrefs();
      const fullPath = lastPreviewRequest ? lastPreviewRequest.fullPath : '';
      audioPreviewPath = fullPath;
      let stopped = false;
      const audioPreview = player.closest('.audio-preview');
      const setPlayingState = playing => {
        if (audioPreview && audioPreview.isConnected) audioPreview.classList.toggle('is-playing', playing);
      };
      audioStopCurrentAudio = () => { stopped = true; setPlayingState(false); };
      const supportedRates = new Set([0.5, 0.75, 1, 1.25, 1.5, 2]);
      const applyPlaybackRate = (value, persist = false) => {
        const requestedRate = Number(value);
        const rate = supportedRates.has(requestedRate) ? requestedRate : 1;
        player.defaultPlaybackRate = rate;
        player.playbackRate = rate;
        playbackRate.value = String(rate);
        document.querySelectorAll('.audio-rate-btn').forEach(button => {
          button.classList.toggle('active', Number(button.dataset.rate) === rate);
        });
        if (persist) {
          prefs.speed = rate;
          saveAudioPrefs();
        }
      };
      audioApplyRate = applyPlaybackRate;
      applyPlaybackRate(prefs.speed || 1);
      playbackRate.addEventListener('change', () => applyPlaybackRate(playbackRate.value, true));

      const updateDuration = () => {
        if (!player.isConnected) return;
        const value = formatAudioDuration(player.duration);
        duration.textContent = value || '无法读取';
      };
      const showUnsupported = message => {
        if (!player.isConnected) return;
        duration.textContent = '无法读取';
        playbackRate.disabled = true;
        status.textContent = message;
        status.hidden = false;
      };
      let positionRestored = false;
      let autoplayPending = Boolean(options.autoplay);
      let lastPositionSave = 0;
      const restorePosition = () => {
        if (positionRestored || !Number.isFinite(player.duration)) return;
        positionRestored = true;
        const saved = getAudioPosition(fullPath);
        if (saved > 0 && saved < player.duration - 2) {
          try { player.currentTime = saved; } catch (e) {}
        }
      };
      const persistPosition = force => {
        if (!fullPath || !Number.isFinite(player.currentTime)) return;
        const now = Date.now();
        if (!force && now - lastPositionSave < 3000) return;
        lastPositionSave = now;
        setAudioPosition(fullPath, player.currentTime);
      };

      player.addEventListener('loadedmetadata', () => {
        if (stopped) return;
        updateDuration();
        restorePosition();
      });
      player.addEventListener('durationchange', () => {
        if (stopped) return;
        updateDuration();
      });
      player.addEventListener('canplay', () => {
        if (stopped || !player.isConnected) return;
        playbackRate.disabled = false;
        status.hidden = true;
        if (autoplayPending) {
          autoplayPending = false;
          player.play().catch(() => {
            if (!player.isConnected) return;
            status.textContent = '浏览器阻止了自动播放，请点击播放按钮继续。';
            status.hidden = false;
          });
        }
      });
      player.addEventListener('timeupdate', () => {
        if (stopped) return;
        persistPosition(false);
      });
      player.addEventListener('play', () => {
        if (stopped) return;
        setPlayingState(true);
      });
      player.addEventListener('pause', () => {
        if (stopped) return;
        setPlayingState(false);
        const finished = player.ended || (Number.isFinite(player.duration) && player.currentTime >= player.duration - 0.25);
        if (finished) setAudioPosition(fullPath, 0);
        else persistPosition(true);
      });
      player.addEventListener('ended', () => {
        if (stopped) return;
        setPlayingState(false);
        setAudioPosition(fullPath, 0);
        if (!getAudioPrefs().continuous) return;
        const nextItem = audioPlaylistState.items[audioPlaylistState.index + 1];
        if (!nextItem) return;
        previewFile(nextItem.fullPath, nextItem.name, { autoplay: true });
      });
      player.addEventListener('error', () => {
        if (stopped) return;
        setPlayingState(false);
        const unsupported = player.error && player.error.code === 4;
        showUnsupported(unsupported
          ? `当前浏览器不支持 ${data.format || '此'} 音频格式，请使用本地播放器打开。`
          : '音频读取失败，请确认文件没有被移动、占用或损坏。');
      });

      if (data.mimeType && player.canPlayType(data.mimeType) === '') {
        showUnsupported(`当前浏览器不支持 ${data.format || '此'} 音频格式，请使用本地播放器打开。`);
      } else if (player.readyState >= 1) {
        updateDuration();
        restorePosition();
      }
      const activeItem = document.querySelector('.audio-playlist-item.active');
      if (activeItem) activeItem.scrollIntoView({ block: 'nearest' });
    }

    function switchSheet(tab, sheetIndex, parentId) {
      const parent = parentId ? document.getElementById(parentId) : document;
      parent.querySelectorAll('.sheet-tab').forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      parent.querySelectorAll('.sheet-content').forEach(content => {
        content.hidden = Number(content.dataset.sheetIndex) !== Number(sheetIndex);
      });
    }

    function switchExcelView(view) {
      const original = document.getElementById('excelOriginalView');
      const reading = document.getElementById('excelReadingView');
      const btnO = document.getElementById('btnExcelOriginal');
      const btnR = document.getElementById('btnExcelReading');
      if (!original || !reading) return;
      const showOriginal = view === 'original';
      original.hidden = !showOriginal;
      reading.hidden = showOriginal;
      btnO.classList.toggle('active', showOriginal);
      btnR.classList.toggle('active', !showOriginal);
    }

    // ===== Excel Column Filter (user-selectable filter row) =====
    function initExcelFilterUI() {
      const readingView = document.getElementById('excelReadingView');
      if (!readingView) return;
      readingView.querySelectorAll('.sheet-content').forEach(container => {
        if (container.querySelector('.filter-row-bar')) return;
        const table = container.querySelector('table');
        if (!table) return;
        const rows = table.querySelectorAll('tbody tr');
        if (rows.length === 0) return;

        // Build row selector bar
        const bar = document.createElement('div');
        bar.className = 'filter-row-bar';

        const label = document.createElement('span');
        label.textContent = '筛选行：';
        bar.appendChild(label);

        const sel = document.createElement('select');
        const noneOpt = document.createElement('option');
        noneOpt.value = '-1';
        noneOpt.textContent = '— 不筛选 —';
        sel.appendChild(noneOpt);

        const maxPreview = Math.min(rows.length, 30);
        for (let i = 0; i < maxPreview; i++) {
          const tr = rows[i];
          const rowNum = tr.getAttribute('data-row') || i;
          const cells = tr.querySelectorAll('td');
          let preview = '';
          for (let j = 0; j < Math.min(cells.length, 4); j++) {
            const t = (cells[j].textContent || '').trim().slice(0, 12);
            if (t) preview += (preview ? ' | ' : '') + t;
          }
          const opt = document.createElement('option');
          opt.value = String(i);
          opt.textContent = `第 ${parseInt(rowNum) + 1} 行: ${preview || '(空)'}`;
          sel.appendChild(opt);
        }

        bar.appendChild(sel);

        const applyBtn = document.createElement('button');
        applyBtn.textContent = '设为筛选行';
        bar.appendChild(applyBtn);

        const clearBtn = document.createElement('button');
        clearBtn.textContent = '清除筛选';
        bar.appendChild(clearBtn);

        container.insertBefore(bar, table);

        applyBtn.addEventListener('click', () => {
          const idx = parseInt(sel.value);
          setFilterRow(container, table, idx);
        });

        clearBtn.addEventListener('click', () => {
          sel.value = '-1';
          setFilterRow(container, table, -1);
        });

        // Global keyword filter bar
        const kwBar = document.createElement('div');
        kwBar.className = 'keyword-filter-bar';

        const kwLabel = document.createElement('span');
        kwLabel.textContent = '关键词：';
        kwBar.appendChild(kwLabel);

        const kwInput = document.createElement('input');
        kwInput.type = 'text';
        kwInput.placeholder = '输入关键词过滤行（多个用空格分隔，支持模糊匹配）';
        kwBar.appendChild(kwInput);

        const kwBtn = document.createElement('button');
        kwBtn.textContent = '过滤';
        kwBar.appendChild(kwBtn);

        const kwClearBtn = document.createElement('button');
        kwClearBtn.textContent = '清除';
        kwBar.appendChild(kwClearBtn);

        container.insertBefore(kwBar, table);

        const doKwFilter = () => applyKeywordFilter(table, kwInput.value, kwBtn);

        kwBtn.addEventListener('click', doKwFilter);
        kwInput.addEventListener('keydown', (e) => { if (e.isComposing || e.keyCode === 229) return; if (e.key === 'Enter') doKwFilter(); });
        kwClearBtn.addEventListener('click', () => {
          kwInput.value = '';
          applyKeywordFilter(table, '', kwBtn);
        });
      });

      // Close dropdowns on outside click
      document.removeEventListener('click', closeAllFilterDropdowns);
      document.addEventListener('click', closeAllFilterDropdowns);
    }

    function closeAllFilterDropdowns() {
      document.querySelectorAll('.col-filter-dropdown.show').forEach(d => d.classList.remove('show'));
    }

    function mapTableRowCells(rows) {
      const maps = [];
      let occupied = [];
      for (const tr of rows) {
        const map = new Map();
        const next = [];
        for (let col = 0; col < occupied.length; col++) {
          if (occupied[col] && occupied[col].remaining > 0) {
            next[col] = { remaining: occupied[col].remaining - 1, cell: occupied[col].cell };
          }
        }
        const cells = tr.querySelectorAll('td');
        let col = 0;
        let index = 0;
        while (index < cells.length) {
          while (occupied[col] && occupied[col].remaining > 0) {
            map.set(col, occupied[col].cell);
            col++;
          }
          const td = cells[index++];
          const colspan = Math.max(1, parseInt(td.getAttribute('colspan'), 10) || 1);
          const rowspan = Math.max(1, parseInt(td.getAttribute('rowspan'), 10) || 1);
          for (let k = 0; k < colspan; k++) {
            map.set(col + k, td);
            if (rowspan > 1) next[col + k] = { remaining: rowspan - 1, cell: td };
          }
          col += colspan;
        }
        while (occupied[col] && occupied[col].remaining > 0) {
          map.set(col, occupied[col].cell);
          col++;
        }
        maps.push(map);
        occupied = next;
      }
      return maps;
    }

    function setFilterRow(container, table, rowIdx) {
      const rows = table.querySelectorAll('tbody tr');

      // Clear previous filter state
      table._rowCellMaps = null;
      rows.forEach(tr => {
        tr.classList.remove('filter-row', 'filter-hidden');
        tr.querySelectorAll('.col-filter-wrap').forEach(w => w.remove());
      });

      if (rowIdx < 0 || rowIdx >= rows.length) return;

      const rowMaps = mapTableRowCells([...rows]);
      table._rowCellMaps = rowMaps;
      const filterRow = rows[rowIdx];
      filterRow.classList.add('filter-row');

      const filterCells = filterRow.querySelectorAll('td');
      const tdStartCols = new Map();
      rowMaps[rowIdx].forEach((cell, col) => {
        if (!tdStartCols.has(cell)) tdStartCols.set(cell, col);
      });

      filterCells.forEach(td => {
        const colIdx = tdStartCols.get(td);
        if (colIdx === undefined) return;
        // Collect unique values from data rows at this column
        const values = new Set();
        rows.forEach((tr, rowIndex) => {
          if (rowIndex === rowIdx) return;
          const cell = rowMaps[rowIndex].get(colIdx);
          if (cell) {
            const txt = (cell.textContent || '').trim();
            if (txt) values.add(txt);
          }
        });

        if (values.size === 0) return;

        const wrap = document.createElement('span');
        wrap.className = 'col-filter-wrap';
        wrap.dataset.col = String(colIdx);

        const btn = document.createElement('button');
        btn.className = 'col-filter-btn';
        btn.innerHTML = '&#9662;';
        btn.title = '筛选';

        const dropdown = document.createElement('div');
        dropdown.className = 'col-filter-dropdown';

        const actions = document.createElement('div');
        actions.className = 'col-filter-actions';
        const selAllBtn = document.createElement('button');
        selAllBtn.textContent = '全选';
        const clrBtn = document.createElement('button');
        clrBtn.textContent = '清除筛选';
        actions.appendChild(selAllBtn);
        actions.appendChild(clrBtn);
        dropdown.appendChild(actions);

        // Search input inside dropdown
        const searchInput = document.createElement('input');
        searchInput.type = 'text';
        searchInput.className = 'col-filter-search';
        searchInput.placeholder = '搜索...';
        dropdown.appendChild(searchInput);

        const sortedVals = [...values].sort();
        const checkboxes = [];
        const labels = [];
        sortedVals.forEach(val => {
          const lbl = document.createElement('label');
          const cb = document.createElement('input');
          cb.type = 'checkbox';
          cb.checked = true;
          cb.value = val;
          lbl.appendChild(cb);
          lbl.appendChild(document.createTextNode(val.length > 28 ? val.slice(0, 28) + '...' : val));
          dropdown.appendChild(lbl);
          checkboxes.push(cb);
          labels.push(lbl);
        });

        // Filter checkbox list by search keyword
        searchInput.addEventListener('input', () => {
          const kw = searchInput.value.trim().toLowerCase();
          labels.forEach((lbl, i) => {
            const match = !kw || sortedVals[i].toLowerCase().includes(kw);
            lbl.style.display = match ? '' : 'none';
          });
        });
        searchInput.addEventListener('click', (e) => e.stopPropagation());

        const doFilter = () => applyColumnFilters(table, rowIdx);

        selAllBtn.addEventListener('click', () => { checkboxes.forEach(cb => cb.checked = true); doFilter(); });
        clrBtn.addEventListener('click', () => { checkboxes.forEach(cb => cb.checked = true); doFilter(); });
        checkboxes.forEach(cb => cb.addEventListener('change', doFilter));

        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          document.querySelectorAll('.col-filter-dropdown.show').forEach(d => { if (d !== dropdown) d.classList.remove('show'); });
          dropdown.classList.toggle('show');
        });

        wrap.appendChild(btn);
        wrap.appendChild(dropdown);
        td.appendChild(wrap);
      });
    }

    function applyColumnFilters(table, filterRowIdx) {
      const rows = table.querySelectorAll('tbody tr');
      const filterRow = rows[filterRowIdx];
      if (!filterRow) return;
      let rowMaps = table._rowCellMaps;
      if (!Array.isArray(rowMaps) || rowMaps.length !== rows.length) {
        rowMaps = mapTableRowCells([...rows]);
        table._rowCellMaps = rowMaps;
      }

      const filters = {};
      filterRow.querySelectorAll('td').forEach(td => {
        const wrap = td.querySelector('.col-filter-wrap');
        if (!wrap) return;
        const colIdx = Number(wrap.dataset.col);
        if (!Number.isInteger(colIdx)) return;
        const cbs = wrap.querySelectorAll('input[type="checkbox"]');
        if (cbs.length === 0) return;
        const allChecked = [...cbs].every(cb => cb.checked);
        if (allChecked) {
          wrap.querySelector('.col-filter-btn').classList.remove('active');
          return;
        }
        wrap.querySelector('.col-filter-btn').classList.add('active');
        const allowed = new Set();
        cbs.forEach(cb => { if (cb.checked) allowed.add(cb.value); });
        filters[colIdx] = allowed;
      });

      rows.forEach((tr, i) => {
        if (i === filterRowIdx) return;
        const rowMap = rowMaps[i] || new Map();
        let visible = true;
        for (const [col, allowed] of Object.entries(filters)) {
          const cell = rowMap.get(Number(col));
          if (!cell) { visible = false; break; }
          const txt = (cell.textContent || '').trim();
          if (!allowed.has(txt)) { visible = false; break; }
        }
        tr.classList.toggle('filter-hidden', !visible);
      });
    }

    function applyKeywordFilter(table, keyword, kwBtn) {
      const rows = table.querySelectorAll('tbody tr');
      const kw = keyword.trim();

      // Clear highlights
      table.querySelectorAll('td.kw-highlight').forEach(td => td.classList.remove('kw-highlight'));

      if (!kw) {
        // Remove keyword filter, restore all rows (respect column filter)
        rows.forEach(tr => tr.classList.remove('kw-hidden'));
        if (kwBtn) kwBtn.classList.remove('active-kw');
        return;
      }

      if (kwBtn) kwBtn.classList.add('active-kw');

      // Split by space for multiple keywords (AND logic)
      const keywords = kw.toLowerCase().split(/\s+/).filter(k => k);

      rows.forEach(tr => {
        const cells = tr.querySelectorAll('td');
        const rowText = [...cells].map(c => (c.textContent || '').trim().toLowerCase()).join(' ');
        const match = keywords.every(k => rowText.includes(k));
        tr.classList.toggle('kw-hidden', !match);

        // Highlight matched cells
        if (match) {
          cells.forEach(cell => {
            const txt = (cell.textContent || '').toLowerCase();
            if (keywords.some(k => txt.includes(k))) {
              cell.classList.add('kw-highlight');
            }
          });
        }
      });
    }

    // ===== Word Search =====
    let _wordSearchMatches = [];
    let _wordSearchIdx = -1;

    function setWordSearchNavVisible(visible) {
      const nav = document.getElementById('wordSearchNav');
      if (nav) nav.hidden = !visible;
    }

    function setWordSearchNavButtonsEnabled(enabled) {
      document.querySelectorAll('.word-search-nav-btn').forEach(button => { button.disabled = !enabled; });
    }

    function updateWordSearchClearButton() {
      const input = document.getElementById('wordSearchInput');
      const clearBtn = document.getElementById('wordSearchClear');
      if (clearBtn) clearBtn.hidden = !input || !input.value;
    }

    function searchWord(keyword) {
      clearWordSearch();
      if (!keyword || !keyword.trim()) {
        setWordSearchNavVisible(false);
        return;
      }
      const original = document.getElementById('wordOriginalView');
      const reading = document.getElementById('wordReadingView');
      const container = (reading && !reading.hidden) ? document.getElementById('wordReadingBody') : document.getElementById('wordContainer');
      if (!container) return;
      const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, null);
      const nodes = [];
      while (walker.nextNode()) nodes.push(walker.currentNode);
      const kw = keyword.toLowerCase();
      nodes.forEach(node => {
        const text = node.textContent;
        const lower = text.toLowerCase();
        if (!lower.includes(kw)) return;
        const frag = document.createDocumentFragment();
        let lastIdx = 0;
        let idx = lower.indexOf(kw, 0);
        while (idx !== -1) {
          if (idx > lastIdx) frag.appendChild(document.createTextNode(text.substring(lastIdx, idx)));
          const mark = document.createElement('mark');
          mark.className = 'word-search-hl';
          mark.textContent = text.substring(idx, idx + keyword.length);
          frag.appendChild(mark);
          lastIdx = idx + keyword.length;
          idx = lower.indexOf(kw, lastIdx);
        }
        if (lastIdx < text.length) frag.appendChild(document.createTextNode(text.substring(lastIdx)));
        node.parentNode.replaceChild(frag, node);
      });
      _wordSearchMatches = Array.from(container.querySelectorAll('.word-search-hl'));
      const countEl = document.getElementById('wordSearchCount');
      setWordSearchNavVisible(true);
      setWordSearchNavButtonsEnabled(_wordSearchMatches.length > 0);
      if (_wordSearchMatches.length > 0) {
        _wordSearchIdx = 0;
        scrollToWordMatch(0);
      } else if (countEl) {
        countEl.textContent = '无匹配';
      }
    }

    function wordSearchNav(dir) {
      if (_wordSearchMatches.length === 0) return;
      _wordSearchIdx = (_wordSearchIdx + dir + _wordSearchMatches.length) % _wordSearchMatches.length;
      scrollToWordMatch(_wordSearchIdx);
    }

    function scrollToWordMatch(idx) {
      _wordSearchMatches.forEach((el, i) => {
        el.classList.toggle('active', i === idx);
      });
      _wordSearchMatches[idx].scrollIntoView({ behavior: 'smooth', block: 'center' });
      const countEl = document.getElementById('wordSearchCount');
      if (countEl) countEl.textContent = `共 ${_wordSearchMatches.length} 处 | ${idx + 1} / ${_wordSearchMatches.length}`;
    }

    function clearWordSearch(clearInput) {
      const containers = [document.getElementById('wordContainer'), document.getElementById('wordReadingBody')];
      containers.forEach(c => {
        if (!c) return;
        c.querySelectorAll('.word-search-hl').forEach(el => {
          const text = document.createTextNode(el.textContent);
          el.parentNode.replaceChild(text, el);
        });
        c.normalize();
      });
      _wordSearchMatches = [];
      _wordSearchIdx = -1;
      const countEl = document.getElementById('wordSearchCount');
      if (countEl) countEl.textContent = '';
      if (clearInput) {
        const input = document.getElementById('wordSearchInput');
        if (input) input.value = '';
        updateWordSearchClearButton();
        setWordSearchNavVisible(false);
        setWordSearchNavButtonsEnabled(true);
      }
    }

    // ===== Word Render (docx-preview) =====
    async function renderDocx(base64Data, serverHeadings, requestId) {
      const container = document.getElementById('wordContainer');
      if (!container) return;

      try {
        // Convert base64 to ArrayBuffer
        const binaryStr = atob(base64Data);
        const bytes = new Uint8Array(binaryStr.length);
        for (let i = 0; i < binaryStr.length; i++) {
          bytes[i] = binaryStr.charCodeAt(i);
        }
        const blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });

        await docx.renderAsync(blob, container, null, {
          className: 'docx-preview',
          inWrapper: true,
          ignoreWidth: false,
          ignoreHeight: true,
          ignoreFonts: false,
          breakPages: true,
          renderHeaders: true,
          renderFooters: true,
          renderFootnotes: true,
          renderEndnotes: true,
        });

        if (requestId !== previewRequestId || !container.isConnected) return;

        // Build TOC using server-provided headings matched to rendered DOM
        buildWordToc(container, serverHeadings, requestId);
      } catch(e) {
        if (requestId !== previewRequestId || !container.isConnected) return;
        container.innerHTML = '<div class="word-render-error">Word渲染失败: ' + escapeHtml(e.message) + '</div>';
      }
    }

    // Cache TOC links HTML for each view
    let _tocOriginalHtml = '';
    let _tocReadingHtml = '';
    let _tocReadingBuilt = false;

    function switchWordView(view) {
      clearWordSearch(true);
      const original = document.getElementById('wordOriginalView');
      const reading = document.getElementById('wordReadingView');
      const btnO = document.getElementById('btnViewOriginal');
      const btnR = document.getElementById('btnViewReading');
      const linksDiv = document.getElementById('wordTocLinks');
      if (!original || !reading) return;
      const showOriginal = view === 'original';
      original.hidden = !showOriginal;
      reading.hidden = showOriginal;
      btnO.classList.toggle('active', showOriginal);
      btnR.classList.toggle('active', !showOriginal);
      if (showOriginal) {
        if (linksDiv) { linksDiv.innerHTML = _tocOriginalHtml; bindTocClicks(linksDiv); }
      } else {
        if (!_tocReadingBuilt) { _tocReadingBuilt = true; buildReadingToc(); }
        if (linksDiv) { linksDiv.innerHTML = _tocReadingHtml; bindTocClicks(linksDiv); }
      }
    }

    function bindTocClicks(container) {
      container.querySelectorAll('a').forEach(a => {
        a.addEventListener('click', (e) => {
          e.preventDefault();
          const target = document.getElementById(a.getAttribute('href').slice(1));
          if (target) {
            target.scrollIntoView({ behavior: 'smooth', block: 'start' });
            container.querySelectorAll('a').forEach(x => x.classList.remove('active'));
            a.classList.add('active');
          }
        });
      });
    }

    function buildReadingToc() {
      const body = document.getElementById('wordReadingBody');
      if (!body) return;
      const requestId = previewRequestId;

      const headings = body.querySelectorAll('h1, h2, h3, h4, h5, h6');
      if (headings.length === 0) {
        _tocReadingHtml = '<div class="word-toc-empty">此文档无标题结构</div>';
        return;
      }

      let html = '';
      headings.forEach((h, i) => {
        const id = 'reading-toc-' + i;
        h.id = id;
        const level = parseInt(h.tagName.charAt(1));
        const text = (h.textContent || '').trim();
        const safeText = escapeHtml(text);
        html += `<a href="#${id}" data-level="${level}" title="${safeText}">${safeText}</a>`;
      });
      _tocReadingHtml = html;

      // Scroll spy for reading view
      const previewArea = document.getElementById('previewArea');
      if (previewArea) {
        const targets = [...headings];
        const handler = () => {
          if (requestId !== previewRequestId) return;
          const readingView = document.getElementById('wordReadingView');
          if (!readingView || readingView.hidden) return;
          const linksDiv = document.getElementById('wordTocLinks');
          if (!linksDiv) return;
          let current = null;
          targets.forEach(el => { if (el.getBoundingClientRect().top <= 120) current = el; });
          linksDiv.querySelectorAll('a').forEach(a => a.classList.remove('active'));
          if (current) {
            const link = linksDiv.querySelector(`a[href="#${current.id}"]`);
            if (link) link.classList.add('active');
          }
        };
        addWordScrollListener(previewArea, handler);
      }
    }

    function buildWordToc(body, serverHeadings, requestId = previewRequestId) {
      if (requestId !== previewRequestId || !body.isConnected) return;
      const linksDiv = document.getElementById('wordTocLinks');
      if (!linksDiv) return;

      let items = [];

      if (serverHeadings && serverHeadings.length > 0) {
        const allParas = body.querySelectorAll('p, h1, h2, h3, h4, h5, h6, span, div');
        const paraList = [...allParas].filter(el => {
          const t = (el.textContent || '').trim();
          return t && el.children.length <= 10;
        });

        let searchFrom = 0;
        serverHeadings.forEach((sh, i) => {
          const id = 'word-toc-' + i;
          for (let j = searchFrom; j < paraList.length; j++) {
            const elText = (paraList[j].textContent || '').trim();
            const prefix = elText.slice(0, 10);
            if (elText === sh.text || elText.startsWith(sh.text) || (prefix.length >= 4 && sh.text.startsWith(prefix))) {
              paraList[j].id = id;
              items.push({ id, level: sh.level, text: sh.text });
              searchFrom = j + 1;
              break;
            }
          }
        });
      }

      if (items.length === 0) {
        const headings = body.querySelectorAll('h1, h2, h3, h4, h5, h6');
        headings.forEach((h, i) => {
          const id = 'word-toc-' + i;
          h.id = id;
          items.push({ id, level: parseInt(h.tagName.charAt(1)), text: (h.textContent || '').trim() });
        });
      }

      if (items.length === 0) {
        const allEls = body.querySelectorAll('[class*="Heading"], [class*="heading"]');
        allEls.forEach((el, i) => {
          const id = 'word-toc-' + i;
          el.id = id;
          const cls = el.className || '';
          const levelMatch = cls.match(/(\d)/);
          const level = levelMatch ? parseInt(levelMatch[1]) : 1;
          const text = (el.textContent || '').trim();
          if (text) items.push({ id, level: Math.min(level, 6), text });
        });
      }

      if (items.length === 0) {
        _tocOriginalHtml = '<div class="word-toc-empty">此文档无标题结构</div>';
        linksDiv.innerHTML = _tocOriginalHtml;
        return;
      }

      let html = '';
      items.forEach(item => {
        const safeText = escapeHtml(item.text);
        html += `<a href="#${item.id}" data-level="${item.level}" title="${safeText}">${safeText}</a>`;
      });
      _tocOriginalHtml = html;
      linksDiv.innerHTML = html;
      bindTocClicks(linksDiv);

      // Scroll spy for original view
      const previewArea = document.getElementById('previewArea');
      if (previewArea) {
        const allTargets = items.map(item => document.getElementById(item.id)).filter(Boolean);
        const handler = () => {
          if (requestId !== previewRequestId) return;
          const originalView = document.getElementById('wordOriginalView');
          if (!originalView || originalView.hidden) return;
          const ld = document.getElementById('wordTocLinks');
          if (!ld) return;
          let current = null;
          allTargets.forEach(el => { if (el.getBoundingClientRect().top <= 120) current = el; });
          ld.querySelectorAll('a').forEach(a => a.classList.remove('active'));
          if (current) {
            const link = ld.querySelector(`a[href="#${current.id}"]`);
            if (link) link.classList.add('active');
          }
        };
        addWordScrollListener(previewArea, handler);
      }
    }

    function escapeHtml(text) {
      return String(text == null ? '' : text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }

    function sanitizePreviewHtml(html) {
      const template = document.createElement('template');
      template.innerHTML = String(html || '');
      template.content.querySelectorAll('script,iframe,object,embed,form,input,button,textarea,select,option,link,meta,base,style,svg,math').forEach(node => node.remove());
      const allowedAttributes = new Set(['href', 'src', 'alt', 'title', 'colspan', 'rowspan', 'width', 'height', 'start']);
      template.content.querySelectorAll('*').forEach(node => {
        [...node.attributes].forEach(attribute => {
          const name = attribute.name.toLowerCase();
          if (!allowedAttributes.has(name)) {
            node.removeAttribute(attribute.name);
            return;
          }
          if (name === 'href') {
            const value = attribute.value.trim();
            if (!value.startsWith('#') && !/^(https?:|mailto:)/i.test(value)) node.removeAttribute(attribute.name);
          }
          if (name === 'src' && !/^data:image\/(png|jpe?g|gif|bmp|webp);base64,/i.test(attribute.value.trim())) {
            node.removeAttribute(attribute.name);
          }
        });
        if (node.tagName === 'A' && node.hasAttribute('href') && !node.getAttribute('href').startsWith('#')) {
          node.setAttribute('target', '_blank');
          node.setAttribute('rel', 'noopener noreferrer');
        }
      });
      return template.innerHTML;
    }

    // ===== SSE Helper =====
    function ssePost(url, body, { onProgress, onDone, onError, signal }) {
      let settled = false;
      const fail = error => {
        if (settled) return;
        settled = true;
        if (onError) {
          try { onError(error); } catch (callbackError) { console.error(callbackError); }
        }
      };
      fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal }).then(async resp => {
        if (!resp.ok || !resp.body) {
          let message = `服务器返回 ${resp.status}`;
          try {
            const payload = await resp.json();
            if (payload && payload.error) message = payload.error;
          } catch (e) {}
          throw new Error(message);
        }
        const reader = resp.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        function read() {
          reader.read().then(({ done, value }) => {
            if (done) {
              if (!settled && !(signal && signal.aborted)) fail(new Error('服务器连接提前结束'));
              return;
            }
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop();
            for (const line of lines) {
              if (!line.startsWith('data: ')) continue;
              try {
                const msg = JSON.parse(line.slice(6));
                if (msg.type === 'progress' && onProgress) onProgress(msg);
                else if (msg.type === 'done' && !settled) {
                  settled = true;
                  try { if (onDone) onDone(msg); } catch (callbackError) { console.error(callbackError); }
                }
              } catch(e) {
                fail(new Error(`无法处理服务器响应：${e.message}`));
                return;
              }
            }
            if (settled) return;
            read();
          }).catch(fail);
        }
        read();
      }).catch(fail);
    }

    function formatFileSize(size) {
      if (!Number.isFinite(size)) return '';
      if (size < 1024) return `${size} B`;
      if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
      if (size < 1024 * 1024 * 1024) return `${(size / 1024 / 1024).toFixed(1)} MB`;
      if (size < 1024 * 1024 * 1024 * 1024) return `${(size / 1024 / 1024 / 1024).toFixed(1)} GB`;
      return `${(size / 1024 / 1024 / 1024 / 1024).toFixed(1)} TB`;
    }

    function formatFileTime(value) {
      if (!value) return '';
      const date = new Date(value);
      return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('zh-CN', { hour12: false });
    }

    function dashboardCount(value) {
      const number = Number(value);
      return Number.isFinite(number) && number > 0 ? Math.trunc(number) : 0;
    }

    function dashboardBarWidth(value, maximum) {
      const count = dashboardCount(value);
      const max = dashboardCount(maximum);
      if (count === 0 || max === 0) return 0;
      return Math.max(3, Math.round(count / max * 100));
    }

    function dashboardModuleDefinitions() {
      return [
        { key: 'normal', label: '正常记录', series: 'normal', empty: '当前目录中没有正常记录文件。' },
        { key: 'backup', label: '备份文件夹', series: 'backup', empty: '目录中没有“备份文件夹”，或其中暂无文件。' },
        { key: 'revoked', label: '撤回文件夹', series: 'revoked', empty: '目录中没有“撤回文件夹”，或其中暂无文件。' }
      ];
    }

    function setDashboardButtonActive(active) {
      const button = document.getElementById('dashboardButton');
      if (!button) return;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    }

    function stopDashboardRequest() {
      const scan = activeDashboardScan;
      if (scan) {
        scan.cancelled = true;
        scan.controller.abort();
        activeDashboardScan = null;
      }
      dashboardData = null;
      dashboardRequestId++;
    }

    function renderDashboardHeader(root, actions = '', meta = '') {
      return `<div class="dashboard-header">
        <div>
          <h2 class="dashboard-title">统计概览</h2>
          <div class="dashboard-subtitle"><span class="dashboard-root" title="${escapeHtml(root)}">${escapeHtml(root)}</span>${meta ? `<span>${escapeHtml(meta)}</span>` : ''}</div>
        </div>
        ${actions ? `<div class="dashboard-actions">${actions}</div>` : ''}
      </div>`;
    }

    function renderDashboardLoading(root) {
      const area = document.getElementById('previewArea');
      area.innerHTML = `<div class="dashboard">
        ${renderDashboardHeader(root, '<button class="btn btn-danger" type="button" data-action="cancel-dashboard">取消统计</button>')}
        <div class="dashboard-loading-card" role="status">
          <span class="dashboard-loading-count" id="dashboardProgressCount">0</span>
          <span class="dashboard-loading-label">个文件已扫描 · 只读统计，不会修改文件</span>
          <div class="task-progress-bar indeterminate"><span></span></div>
          <div class="dashboard-current-file" id="dashboardCurrentFile">正在读取目录...</div>
        </div>
      </div>`;
      area.scrollTop = 0;
    }

    function updateDashboardProgress(message) {
      const count = document.getElementById('dashboardProgressCount');
      const file = document.getElementById('dashboardCurrentFile');
      if (count) count.textContent = dashboardCount(message.current);
      if (file) file.textContent = message.file || '';
    }

    function renderDashboardState(title, detail) {
      const area = document.getElementById('previewArea');
      area.innerHTML = `<div class="dashboard">
        ${renderDashboardHeader(currentRoot, '<button class="btn btn-primary" type="button" data-action="show-dashboard">重新统计</button>')}
        <div class="dashboard-empty-state"><div class="result-item info"><div class="result-file">${escapeHtml(title)}</div><div class="result-detail">${escapeHtml(detail)}</div></div></div>
      </div>`;
      area.scrollTop = 0;
    }

    function cancelDashboardScan(showResult = true) {
      if (!activeDashboardScan) return;
      stopDashboardRequest();
      if (showResult && currentContentView === 'dashboard') {
        renderDashboardState('统计已取消', '扫描是只读操作，没有修改任何文件。');
      }
    }

    function renderDashboardModuleCards(activeModule, data) {
      const modules = data.modules || {};
      const audioModules = (data.audio && data.audio.modules) || {};
      const definitions = dashboardModuleDefinitions();
      const totalFiles = definitions.reduce((sum, module) => sum + dashboardCount((modules[module.key] || {}).files), 0);
      const share = key => totalFiles > 0 ? dashboardCount((modules[key] || {}).files) / totalFiles * 100 : 0;
      const distribution = definitions.map(module => `<span class="dashboard-series-${module.series}" style="width:${share(module.key).toFixed(2)}%" title="${module.label} ${share(module.key).toFixed(1)}%"></span>`).join('');
      const cards = definitions.map(module => {
        const summary = modules[module.key] || {};
        const active = module.key === activeModule;
        return `<button class="dashboard-module module-${module.key}${active ? ' active' : ''}" id="dashboardTab-${module.key}" type="button" role="tab" tabindex="${active ? 0 : -1}" aria-selected="${active}" aria-controls="dashboardViewPanel" data-action="switch-module" data-module="${module.key}">
          <span class="dashboard-module-head"><span>${module.label}</span><span class="dashboard-module-share">${share(module.key).toFixed(1)}%</span></span>
          <span class="dashboard-module-value"><strong>${dashboardCount(summary.files)}</strong><span>个文件</span></span>
          <span class="dashboard-module-meta">
            <span><b>${dashboardCount(summary.directories)}</b><small>文件夹</small></span>
            <span><b>${formatFileSize(Number(summary.bytes) || 0) || '0 B'}</b><small>占用空间</small></span>
            <span><b>${dashboardCount((audioModules[module.key] || {}).total)}</b><small>音频</small></span>
          </span>
        </button>`;
      }).join('');
      return `<div class="dashboard-caption"><h3>模块分布</h3><span>共 ${totalFiles} 个文件 · 点击模块查看明细</span></div>
        <div class="dashboard-distribution" role="img" aria-label="${escapeHtml(definitions.map(module => `${module.label} ${share(module.key).toFixed(1)}%`).join('，'))}">${distribution}</div>
        <div class="dashboard-modules" role="tablist" aria-label="统计模块">${cards}</div>`;
    }

    function dashboardTabKey(event) {
      const keys = dashboardModuleDefinitions().map(module => module.key);
      const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
      if (!step) return;
      event.preventDefault();
      const next = keys[(keys.indexOf(dashboardActiveModule) + step + keys.length) % keys.length];
      switchDashboardModule(next);
      document.getElementById(`dashboardTab-${next}`)?.focus();
    }

    function switchDashboardModule(moduleKey) {
      if (!dashboardData || !dashboardModuleDefinitions().some(module => module.key === moduleKey)) return;
      const area = document.getElementById('previewArea');
      const scrollTop = area.scrollTop;
      dashboardActiveModule = moduleKey;
      renderDashboard(dashboardData, { fromSwitch: true });
      area.scrollTop = scrollTop;
    }

    function renderDashboardEpisodes(folders, documents) {
      const maximum = Math.max(1, folders, documents);
      const row = (label, value) => `<div class="dashboard-episode-row">
        <span class="dashboard-episode-label">${label}</span>
        <div class="dashboard-bar-track" role="img" aria-label="${escapeHtml(`${label} ${value} 个`)}"><span class="dashboard-bar-fill" style="width:${dashboardBarWidth(value, maximum)}%"></span></div>
        <span class="dashboard-episode-value">${value}</span>
      </div>`;
      let note = { cls: '', text: '没有名称含“第N集”的文件夹或 Word 文档。' };
      if (folders > 0 || documents > 0) {
        const diff = Math.abs(folders - documents);
        note = diff === 0
          ? { cls: 'is-balanced', text: `文件夹与 Word 文档数量一致，均为 ${folders} 个。` }
          : { cls: 'is-diff', text: `Word 文档比剧集文件夹${documents < folders ? '少' : '多'} ${diff} 个。` };
      }
      return `<div class="dashboard-block">
        <div class="dashboard-caption"><h3>剧集记录</h3><span>名称含“第N集”</span></div>
        ${row('剧集文件夹', folders)}
        ${row('Word 文档', documents)}
        <div class="dashboard-episode-note ${note.cls}">${escapeHtml(note.text)}</div>
      </div>`;
    }

    function dashboardAudioDefinitions() {
      return [
        { key: 'body', label: '正文音频', description: '文件名含“第N集”', series: 'body', color: 'var(--primary)' },
        { key: 'normalEncore', label: '正常返场', description: '不含“第N集”，且文件名不含“撤回”', series: 'normal-encore', color: 'var(--success-ink)' },
        { key: 'revokedEncore', label: '撤回返场', description: '不含“第N集”，且文件名含“撤回”', series: 'revoked-encore', color: 'var(--info-ink)' }
      ];
    }

    function renderDashboardAudioPie(audio = {}) {
      const definitions = dashboardAudioDefinitions();
      const total = definitions.reduce((sum, item) => sum + dashboardCount(audio[item.key]), 0);
      let cursor = 0;
      const segments = definitions.map((item, index) => {
        const start = cursor;
        cursor = index === definitions.length - 1
          ? 100
          : cursor + (total > 0 ? dashboardCount(audio[item.key]) / total * 100 : 0);
        return `${item.color} ${start.toFixed(2)}% ${cursor.toFixed(2)}%`;
      });
      const style = total > 0
        ? `background:conic-gradient(${segments.join(',')})`
        : 'background:var(--surface-2)';
      const accessibleLabel = definitions.map(item => `${item.label} ${dashboardCount(audio[item.key])} 个`).join('，');
      const list = definitions.map(item => {
        const count = dashboardCount(audio[item.key]);
        const percent = total > 0 ? count / total * 100 : 0;
        return `<div class="dashboard-audio-item">
          <span class="dashboard-audio-name"><span class="dashboard-swatch dashboard-series-${item.series}"></span>${item.label}</span>
          <span class="dashboard-audio-count"><strong>${count}</strong> 个 · ${percent.toFixed(1)}%</span>
          <div class="dashboard-bar-track" role="img" aria-label="${escapeHtml(`${item.label}：${count} 个，占全部音频 ${percent.toFixed(1)}%`)}"><span class="dashboard-bar-fill dashboard-series-${item.series}" style="width:${count > 0 ? Math.max(2, percent).toFixed(2) : 0}%"></span></div>
          <span class="dashboard-audio-desc">${item.description}</span>
        </div>`;
      }).join('');
      const body = total > 0
        ? `<div class="dashboard-audio">
            <div class="dashboard-pie" role="img" aria-label="${escapeHtml(accessibleLabel)}" style="${style}"><div class="dashboard-pie-center"><strong>${total}</strong><span>个音频</span></div></div>
            <div class="dashboard-audio-list">${list}</div>
          </div>`
        : '<div class="dashboard-empty-module"><strong>暂无音频</strong>没有 mp3、wav、m4a 等音频文件。</div>';
      return `<div class="dashboard-block">
        <div class="dashboard-caption"><h3>音频构成</h3><span>${total > 0 ? `共 ${formatFileSize(Number(audio.bytes) || 0)}` : ''}</span></div>
        ${body}
      </div>`;
    }

    function animateDashboardNumber(element, value, delay = 0) {
      if (!element) return;
      const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const target = dashboardCount(value);
      if (reduceMotion || target <= 0) {
        element.textContent = String(target);
        return;
      }
      const duration = 620;
      const startedAt = performance.now() + delay;
      element.textContent = '0';
      const step = now => {
        if (!element.isConnected) return;
        const elapsed = now - startedAt;
        if (elapsed < 0) { requestAnimationFrame(step); return; }
        const progress = Math.min(1, elapsed / duration);
        const eased = 1 - Math.pow(1 - progress, 3);
        element.textContent = String(Math.round(target * eased));
        if (progress < 1) requestAnimationFrame(step);
        else element.textContent = String(target);
      };
      requestAnimationFrame(step);
    }

    function renderDashboard(data, options = {}) {
      const enter = !options.fromSwitch;
      const modules = data.modules || {};
      const episodes = data.episodes || {};
      const audio = data.audio || {};
      const definitions = dashboardModuleDefinitions();
      dashboardData = data;
      if (!definitions.some(module => module.key === dashboardActiveModule)) dashboardActiveModule = 'normal';
      const activeDefinition = definitions.find(module => module.key === dashboardActiveModule) || definitions[0];
      const moduleSummary = modules[activeDefinition.key] || {};
      const moduleAudio = audio.modules && audio.modules[activeDefinition.key] ? audio.modules[activeDefinition.key] : {};
      const moduleFiles = dashboardCount(moduleSummary.files);
      const episodeFolders = episodes.folders || {};
      const episodeWordDocuments = episodes.wordDocuments || {};
      const moduleEpisodeFolders = dashboardCount(episodeFolders[activeDefinition.key]);
      const moduleEpisodeWordDocuments = dashboardCount(episodeWordDocuments[activeDefinition.key]);
      const skipped = Array.isArray(data.skipped) ? data.skipped : [];
      const generatedAt = formatFileTime(data.generatedAt) || '刚刚';
      const excluded = dashboardCount(data.excludedDirectories);
      const scanMeta = `共读取 ${dashboardCount(data.scannedFiles)} 个文件、${dashboardCount(data.scannedDirectories)} 个目录${excluded > 0 ? `，忽略 ${excluded} 个程序、日志或目录联接` : ''}`;
      const actions = `<button class="btn btn-outline" type="button" data-action="show-dashboard">${iconMarkup('refresh')}重新统计</button>`;
      const panelBody = moduleFiles === 0
        ? `<div class="dashboard-empty-module"><strong>${activeDefinition.label}暂无文件</strong>${escapeHtml(activeDefinition.empty)}</div>`
        : `<div class="dashboard-panel-grid">
            ${renderDashboardEpisodes(moduleEpisodeFolders, moduleEpisodeWordDocuments)}
            ${renderDashboardAudioPie(moduleAudio)}
          </div>`;

      const area = document.getElementById('previewArea');
      area.innerHTML = `<div class="dashboard${enter ? ' dashboard-enter' : ''}">
        ${renderDashboardHeader(currentRoot, actions, `更新于 ${generatedAt}`)}
        ${renderDashboardModuleCards(activeDefinition.key, data)}
        <section class="dashboard-panel module-${activeDefinition.key}" id="dashboardViewPanel" role="tabpanel" aria-labelledby="dashboardTab-${activeDefinition.key}">
          <div class="dashboard-panel-title"><i aria-hidden="true"></i>${activeDefinition.label} · 明细</div>
          ${panelBody}
        </section>

        <div class="dashboard-scan-meta">${escapeHtml(scanMeta)}。统计仅按文件名和路径进行只读扫描，不会修改文件。</div>
        ${skipped.length > 0 ? `<div class="dashboard-warning">有 ${skipped.length} 个路径无法读取，以上结果不包含这些项目。</div>${renderIssueDetails([], skipped)}` : ''}
      </div>`;
      if (enter) {
        area.querySelectorAll('.dashboard-module-value strong').forEach((element, index) => {
          const value = Number(element.textContent);
          if (Number.isFinite(value) && value > 0) animateDashboardNumber(element, value, index * 60);
        });
      }
      area.scrollTop = 0;
    }
