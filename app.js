    // ===== 检测是否通过 file:// 协议直接打开 =====
    if (location.protocol === 'file:') {
      document.getElementById('guideOverlay').style.display = 'block';
      document.getElementById('guideStatus').style.display = 'none';
      document.getElementById('guideActions').style.display = 'block';
      throw new Error('stop');
    }

    let currentRoot = '';
    let totalFiles = 0;
    let activeLabel = null;
    let audioCandidates = [];
    let documentCandidates = [];
    let activeScan = null;
    let activePreviewController = null;
    let activeRootSettingsController = null;
    let previewRequestId = 0;
    let treeLoadId = 0;
    let rootContextId = 0;
    let rootSettingsRequestId = 0;
    let dashboardRequestId = 0;
    let activeDashboardScan = null;
    let dashboardData = null;
    let dashboardActiveModule = 'normal';
    let currentContentView = 'placeholder';
    let currentPreviewPath = '';
    let lastPreviewRequest = null;
    let currentPreviewNeighbors = null;
    let documentListReturn = null;
    let documentScanMeta = null;
    let treeSortMode = 'default';
    let suppressTreeFocus = false;
    let modalReturnFocus = null;
    let confirmReturnFocus = null;
    let wordScrollListeners = [];

    function clearWordPreviewListeners() {
      wordScrollListeners.forEach(({ element, handler }) => element.removeEventListener('scroll', handler));
      wordScrollListeners = [];
    }

    function stopAudioPreview() {
      const player = document.getElementById('audioPlayer');
      if (!player) return;
      if (currentPreviewPath && Number.isFinite(player.currentTime) && player.currentTime > 0 && !player.ended) {
        setAudioPosition(currentPreviewPath, player.currentTime);
      }
      player.pause();
      player.removeAttribute('src');
      player.load();
    }

    function addWordScrollListener(element, handler) {
      element.addEventListener('scroll', handler);
      wordScrollListeners.push({ element, handler });
    }

    // ===== Tooltip =====
    (function() {
      const bubble = document.getElementById('tipBubble');
      document.addEventListener('mouseover', (e) => {
        if (!e.target || !e.target.closest) return;
        const tip = e.target.closest('.btn-tip');
        if (!tip) return;
        const text = tip.getAttribute('data-tip');
        if (!text) return;
        bubble.textContent = text;
        bubble.className = 'tip-bubble';
        const rect = tip.getBoundingClientRect();
        bubble.style.visibility = 'hidden';
        bubble.style.display = 'block';
        const bw = bubble.offsetWidth;
        const bh = bubble.offsetHeight;
        bubble.style.visibility = '';
        let left = rect.left + rect.width / 2 - bw / 2;
        if (left < 4) left = 4;
        if (left + bw > window.innerWidth - 4) left = window.innerWidth - 4 - bw;
        if (rect.top - bh - 10 > 0) {
          bubble.style.top = (rect.top - bh - 8) + 'px';
          bubble.classList.add('tip-up');
        } else {
          bubble.style.top = (rect.bottom + 8) + 'px';
          bubble.classList.add('tip-down');
        }
        bubble.style.left = left + 'px';
        bubble.classList.add('show');
      });
      document.addEventListener('mouseout', (e) => {
        if (!e.target || !e.target.closest) return;
        const tip = e.target.closest('.btn-tip');
        if (!tip) return;
        if (e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest('.btn-tip') === tip) return;
        bubble.classList.remove('show');
      });
    })();

    // ===== Toast =====
    const TOAST_SEALS = { success: '成', error: '误', info: '讯' };

    function showToast(message, type = 'info') {
      const container = document.getElementById('toastContainer');
      while (container.children.length >= 4) container.firstElementChild.remove();
      const toast = document.createElement('div');
      toast.className = `toast ${type}`;
      toast.setAttribute('role', type === 'error' ? 'alert' : 'status');
      toast.title = '点击关闭';
      const seal = document.createElement('span');
      seal.className = 'toast-seal';
      seal.setAttribute('aria-hidden', 'true');
      seal.textContent = TOAST_SEALS[type] || TOAST_SEALS.info;
      const text = document.createElement('span');
      text.className = 'toast-text';
      text.textContent = message;
      toast.append(seal, text);
      container.appendChild(toast);
      let timer = null;
      const dismiss = () => {
        clearTimeout(timer);
        if (toast.classList.contains('leaving')) return;
        toast.classList.add('leaving');
        setTimeout(() => toast.remove(), 260);
      };
      const arm = () => { timer = setTimeout(dismiss, type === 'error' ? 5000 : 3000); };
      toast.addEventListener('click', dismiss);
      toast.addEventListener('mouseenter', () => clearTimeout(timer));
      toast.addEventListener('mouseleave', arm);
      arm();
    }

    function copyText(text, successMessage = '已复制') {
      const done = () => showToast(successMessage, 'success');
      if (navigator.clipboard && window.isSecureContext) {
        return navigator.clipboard.writeText(text).then(done, () => showToast('复制失败，请手动选择文字复制', 'error'));
      }
      const area = document.createElement('textarea');
      area.value = text;
      area.style.cssText = 'position:fixed;opacity:0;pointer-events:none;';
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      if (ok) done();
      else showToast('复制失败，请手动选择文字复制', 'error');
      return Promise.resolve();
    }

    function copyIssueDetails(button) {
      const rows = button.closest('.issue-details')?.querySelectorAll('.issue-row') || [];
      const text = [...rows].map(row => row.innerText.replace(/\s*\n\s*/g, ' — ')).join('\n');
      copyText(text, `已复制 ${rows.length} 条异常信息`);
    }

    function showRootSettings() {
      const saved = document.getElementById('rootPath').value.trim();
      showModal('目录设置', `
        <p class="form-hint">留空将使用程序所在文件夹的上级目录。</p>
        <input id="rootSettingsInput" class="text-input" type="text" value="${escapeHtml(saved)}" placeholder="输入 Windows 文件夹路径" autocomplete="off">
        <div id="rootSettingsError" class="form-error" role="alert"></div>
        <div class="form-actions">
          <button class="btn btn-primary" id="rootSettingsApply" data-action="apply-root-settings">应用目录</button>
        </div>
      `);
      setTimeout(() => document.getElementById('rootSettingsInput')?.focus(), 0);
    }

    async function applyRootSettings() {
      const input = document.getElementById('rootSettingsInput');
      const nextRoot = input ? input.value.trim() : '';
      const errorEl = document.getElementById('rootSettingsError');
      const applyButton = document.getElementById('rootSettingsApply');
      const loadId = ++rootSettingsRequestId;
      if (activeRootSettingsController) activeRootSettingsController.abort();
      const controller = new AbortController();
      activeRootSettingsController = controller;
      if (errorEl) {
        errorEl.classList.remove('show');
        errorEl.textContent = '';
      }
      if (applyButton) {
        applyButton.disabled = true;
        applyButton.textContent = '正在检查...';
      }

      try {
        const url = nextRoot ? `/api/tree?root=${encodeURIComponent(nextRoot)}` : '/api/tree';
        const resp = await fetch(url, { signal: controller.signal });
        const data = await resp.json();
        if (loadId !== rootSettingsRequestId) return;
        if (!data.success) throw new Error(data.error || '目录不可用');
        treeLoadId++;
        document.getElementById('rootPath').value = nextRoot;
        applyLoadedTree(data);
        if (activeRootSettingsController === controller) activeRootSettingsController = null;
        closeModal();
        showToast(`已加载目录: ${data.root}`, 'success');
      } catch (e) {
        if (loadId !== rootSettingsRequestId) return;
        if (e.name === 'AbortError') return;
        if (errorEl) {
          errorEl.textContent = `无法使用该目录：${e.message}`;
          errorEl.classList.add('show');
        }
      } finally {
        if (activeRootSettingsController === controller) activeRootSettingsController = null;
        if (loadId === rootSettingsRequestId && applyButton) {
          applyButton.disabled = false;
          applyButton.textContent = '应用目录';
        }
      }
    }

    // ===== Guide =====
    function showGuide() {
      const content = `
        <div class="guide-doc">
          <h3 class="guide-doc-title">一、系统介绍</h3>
          <p class="guide-doc-p">
            本系统是一个本地文件管理工具，用于浏览、预览和批量处理“大明帝国”项目中的文件。<br>
            主要针对<strong>返场故事撤回</strong>相关的文件操作场景，提供一站式的查找、移动、删除和备份功能。<br>
            系统基于 Node.js 运行在本地，所有操作均在本机完成，不涉及网络传输。
          </p>

          <h3 class="guide-doc-title">二、使用方法</h3>
          <p class="guide-doc-p">
            <strong>1. 启动</strong> — 双击 <code>启动文件管理系统.vbs</code>，浏览器自动打开。开发环境也可以使用 <code>start.bat</code>。<br>
            <strong>2. 选择目录</strong> — 默认管理程序所在文件夹的上级目录；需要切换范围时，从右上角目录设置修改。系统会自动记忆上次的目录。<br>
            <strong>3. 浏览文件</strong> — 左侧目录树点击文件夹展开，点击文件在右侧预览。<br>
            <strong>4. 查看统计</strong> — 点击右上角“统计”，查看当前目录的模块、剧集和音频构成。<br>
            <strong>5. 执行操作</strong> — 批量操作会先扫描并显示文件清单，确认后才会执行。<br>
            <strong>6. 查看日志</strong> — 每次操作自动记录日志，可通过右上角日志按钮查看。
          </p>

          <h3 class="guide-doc-title">三、功能详细说明</h3>

          <div class="guide-card guide-card-info">
            <strong>整理撤回音频</strong><br>
            <span>扫描当前目录下所有文件，将文件名包含“撤回”的音频文件自动移动到“撤回文件夹”中。重名文件会自动添加编号后缀。操作完成后目录树自动刷新。</span>
          </div>

          <div class="guide-card guide-card-warn">
            <strong>处理撤回文档</strong><br>
            <span>扫描所有 Word 文档（.docx），查找内容中同时包含“返场故事”和“撤回”关键词的段落。用户可以先勾选文件，再删除命中段落及其后的全部内容，原文件会自动备份。</span>
          </div>

          <div class="guide-card guide-card-accent">
            <strong>安全修改与恢复</strong><br>
            <span>对用户勾选的 Word 文档，删除从“返场故事+撤回”所在段落开始的后续内容。操作前原文件会自动备份到“备份文件夹”，完成后可以一键恢复。</span>
          </div>

          <div class="guide-card guide-card-success">
            <strong>操作日志</strong><br>
            <span>所有批量操作（移动、查找、删除）的执行结果会自动记录到“操作日志”文件夹中，按日期分文件存储。点击日志按钮可查看历史操作记录。</span>
          </div>

          <div class="guide-card guide-card-info">
            <strong>统计概览</strong><br>
            <span>只读扫描当前管理目录；顶部三张卡片同时对比正常、备份、撤回三个模块，点击卡片查看该模块的剧集记录和音频构成。扫描过程中可以取消；无法读取的路径会单独提示，不会修改任何文件。</span>
          </div>

          <div class="guide-card guide-card-muted">
            <strong>文件预览</strong><br>
            <span>支持 Word（.docx，原样+阅读双视图）、Excel（原样+阅读双视图，可筛选）、音频（可倍速）、文本/日志和图片预览；预览标题右侧可复制文件完整路径。Word 预览支持目录导航和 <kbd>Ctrl+F</kbd> 内容搜索定位。</span>
          </div>

          <div class="guide-card guide-card-muted">
            <strong>快捷键</strong><br>
            <span>
              <kbd>Esc</kbd> 关闭弹窗 / 取消确认 &nbsp;&nbsp;
              <kbd>Ctrl+F</kbd> 聚焦 Word 搜索框 &nbsp;&nbsp;
              <kbd>Enter</kbd> 执行搜索<br>
              <kbd>Ctrl+K</kbd> 全局搜索 &nbsp;&nbsp; <kbd>/</kbd> 筛选左侧已加载的文件 &nbsp;&nbsp;
              <kbd>↑</kbd> <kbd>↓</kbd> 在目录树中移动 &nbsp;&nbsp;
              <kbd>←</kbd> <kbd>→</kbd> 折叠 / 展开文件夹 &nbsp;&nbsp;
              <kbd>Enter</kbd> 打开所选项<br>
              侧栏边缘可拖动调整宽度（自动记忆），双击恢复默认；卷目右上角按钮可折叠全部文件夹。
            </span>
          </div>
        </div>
      `;
      showModal('操作说明', content);
    }

    // ===== Modal =====
    const FOCUSABLE_SELECTOR = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

    function restoreFocus(target) {
      if (target && target.isConnected && typeof target.focus === 'function') {
        target.focus({ preventScroll: true });
      }
    }

    function trapFocus(container, event) {
      if (event.key !== 'Tab') return;
      const items = [...container.querySelectorAll(FOCUSABLE_SELECTOR)].filter(el => el.offsetParent !== null);
      if (items.length === 0) {
        event.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === container)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    function showModal(title, content, { wide = false } = {}) {
      const overlay = document.getElementById('modalOverlay');
      const modal = document.getElementById('modal');
      if (!overlay.classList.contains('show')) modalReturnFocus = document.activeElement;
      modal.classList.toggle('modal-wide', wide);
      document.getElementById('modalTitle').textContent = title;
      document.getElementById('modalContent').innerHTML = content;
      overlay.classList.add('show');
      requestAnimationFrame(() => {
        const target = modal.querySelector(FOCUSABLE_SELECTOR) || modal;
        if (target && typeof target.focus === 'function') target.focus({ preventScroll: true });
      });
    }

    function closeModal(e) {
      const overlay = document.getElementById('modalOverlay');
      if (!e || e.target === overlay) {
        if (activeScan) cancelActiveScan(false);
        if (activeRootSettingsController) {
          rootSettingsRequestId++;
          activeRootSettingsController.abort();
          activeRootSettingsController = null;
        }
        overlay.classList.remove('show');
        restoreFocus(modalReturnFocus);
        modalReturnFocus = null;
      }
    }

    function renderConfirmExtra({ items, points, acknowledge, itemLabel, type }) {
      const limit = 200;
      let html = '';
      if (points.length) html += `<ul class="confirm-points">${points.map(point => `<li>${escapeHtml(point)}</li>`).join('')}</ul>`;
      if (items.length) {
        html += `<div class="confirm-files"><div class="confirm-files-head"><span>将处理的${escapeHtml(itemLabel)}</span><span>${items.length} 个</span></div><ol>${items.slice(0, limit).map(item => `<li>${escapeHtml(item)}</li>`).join('')}</ol>${items.length > limit ? `<div class="confirm-files-more">还有 ${items.length - limit} 个未列出</div>` : ''}</div>`;
      }
      if (acknowledge) html += `<label class="confirm-ack ${type === 'danger' ? '' : 'warning'}"><input type="checkbox" id="confirmAck"><span>${escapeHtml(acknowledge)}</span></label>`;
      return html;
    }

    function showConfirm({ title, message, type, okText, items = [], points = [], acknowledge = '', itemLabel = '文件' }) {
      return new Promise(resolve => {
        const palette = {
          danger:  { icon: '慎', tone: 'danger' },
          warning: { icon: '慎', tone: 'warning' },
          info:    { icon: '询', tone: 'info' },
        };
        const c = palette[type] || palette.info;
        const overlay = document.getElementById('confirmOverlay');
        const modalEl = document.getElementById('confirmModal');
        const iconEl = document.getElementById('confirmIcon');
        const titleEl = document.getElementById('confirmTitle');
        const msgEl = document.getElementById('confirmMessage');
        const okBtn = document.getElementById('confirmOk');
        const cancelBtn = document.getElementById('confirmCancel');

        iconEl.textContent = c.icon;
        iconEl.className = `confirm-seal type-${c.tone}`;
        titleEl.textContent = title || '确认操作';
        msgEl.textContent = message || '';
        okBtn.textContent = okText || '确认';
        okBtn.className = `btn confirm-ok type-${c.tone}`;
        const extraEl = document.getElementById('confirmExtra');
        const hasExtra = items.length > 0 || points.length > 0 || Boolean(acknowledge);
        modalEl.classList.toggle('modal-confirm-wide', hasExtra);
        extraEl.innerHTML = renderConfirmExtra({ items, points, acknowledge, itemLabel, type });
        confirmReturnFocus = document.activeElement;
        const ackInput = document.getElementById('confirmAck');
        okBtn.disabled = Boolean(ackInput);
        const onAck = () => { okBtn.disabled = !ackInput.checked; };
        if (ackInput) ackInput.addEventListener('change', onAck);

        overlay.classList.add('show');
        requestAnimationFrame(() => cancelBtn.focus());

        function cleanup() {
          overlay.classList.remove('show');
          restoreFocus(confirmReturnFocus);
          confirmReturnFocus = null;
          okBtn.disabled = false;
          if (ackInput) ackInput.removeEventListener('change', onAck);
          okBtn.removeEventListener('click', onOk);
          cancelBtn.removeEventListener('click', onCancel);
          overlay.removeEventListener('click', onOverlay);
        }
        function onOk() { cleanup(); resolve(true); }
        function onCancel() { cleanup(); resolve(false); }
        function onOverlay(e) { if (e.target === overlay) { cleanup(); resolve(false); } }

        okBtn.addEventListener('click', onOk);
        cancelBtn.addEventListener('click', onCancel);
        overlay.addEventListener('click', onOverlay);
      });
    }

    // ===== Tree =====
    const ICONS = {
      play: '<svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor" aria-hidden="true"><path d="M8 5l8 7-8 7z"/></svg>',
      folderDefault: '<svg viewBox="0 0 24 24" fill="var(--folder-icon)" stroke="var(--folder-open)" stroke-width="0.5"><path d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z"/></svg>',
      folderOpenDefault: '<svg viewBox="0 0 24 24" fill="var(--folder-open)" stroke="var(--folder-icon)" stroke-width="0.5"><path d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z"/></svg>',
      textFile: '<svg viewBox="0 0 24 24" fill="none" stroke="var(--text-badge)" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="16" y2="17"/></svg>',
      imageFile: '<svg viewBox="0 0 24 24" fill="none" stroke="var(--image-badge)" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>',
      defaultFile: '<svg viewBox="0 0 24 24" fill="none" stroke="var(--ink-tertiary)" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>'
    };
    const FILE_BADGES = {
      '.docx': ['W', 'var(--word-badge)'],
      '.doc': ['W', 'var(--word-badge)'],
      '.pdf': ['PDF', 'var(--danger)'],
      '.xlsx': ['X', 'var(--excel-badge)'],
      '.xls': ['X', 'var(--excel-badge)']
    };
    const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg']);

    function getFileIcon(ext) {
      const badge = FILE_BADGES[ext];
      if (badge) {
        const [label, color] = badge;
        const fontSize = label.length > 1 ? 7 : 8;
        return `<svg viewBox="0 0 24 24" fill="${color}" stroke="none"><rect x="3" y="3" width="18" height="18" rx="3"/><text x="12" y="15" font-size="${fontSize}" fill="white" text-anchor="middle" font-weight="bold">${label}</text></svg>`;
      }
      if (IMAGE_EXTENSIONS.has(ext)) return ICONS.imageFile;
      if (ext === '.txt') return ICONS.textFile;
      return ICONS.defaultFile;
    }

    const SPECIAL_FOLDERS = {
      '撤回文件夹': { className: 'tree-special-revoked', badge: '撤回' },
      '备份文件夹': { className: 'tree-special-backup', badge: '备份' },
      '操作日志': { className: 'tree-special-log', badge: '日志' }
    };

    function folderSvg(fill, stroke) {
      return `<svg viewBox="0 0 24 24" fill="${fill}" stroke="${stroke}" stroke-width="0.5"><path d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z"/></svg>`;
    }

    function getFolderIcons(special) {
      if (special) return { closed: folderSvg('var(--tree-fill)', 'var(--tree-stroke)'), open: folderSvg('var(--tree-stroke)', 'var(--tree-fill)') };
      return { closed: ICONS.folderDefault, open: ICONS.folderOpenDefault };
    }

    // ===== 通用小工具 =====
    function iconMarkup(name, extraClass = '') {
      return `<svg class="icon${extraClass ? ' ' + extraClass : ''}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
    }

    function loadingPlaceholder(text) {
      return `<div class="preview-placeholder"><div class="loading loading-lg"></div><span class="placeholder-text">${escapeHtml(text)}</span></div>`;
    }

    function previewSkeleton(text) {
      return `<div class="preview-placeholder preview-loading"><div class="skeleton-page" aria-hidden="true"><span></span><span></span><span></span><span></span><span></span></div><span class="placeholder-text">${escapeHtml(text)}</span></div>`;
    }

    function errorPlaceholder(text, options = {}) {
      const retry = options.retry ? '<button type="button" class="btn btn-outline btn-retry" data-action="retry-preview">重新加载</button>' : '';
      return `<div class="preview-placeholder"><span class="placeholder-icon" aria-hidden="true">${iconMarkup('alert')}</span><span class="placeholder-text placeholder-error">${escapeHtml(text)}</span>${retry}</div>`;
    }

    const TOOLBAR_BUTTONS = {
      moveRevoked: { icon: 'arrow-right', label: '整理撤回音频' },
      processDocuments: { icon: 'search', label: '处理撤回文档' }
    };

    function setToolbarButton(btn, key) {
      const config = TOOLBAR_BUTTONS[key];
      if (!btn || !config) return;
      btn.disabled = false;
      btn.innerHTML = `${iconMarkup(config.icon)} ${config.label}`;
    }

    function setToolbarBusy(btn, label) {
      if (!btn) return;
      btn.disabled = true;
      btn.innerHTML = `<span class="loading loading-sm"></span> ${label}`;
    }

    function updateLoadedFileCount() {
      document.getElementById('fileCount').textContent = `已加载 ${totalFiles} 册`;
    }

    function sortTreeLevel(container) {
      if (!container) return;
      const items = [...container.children].filter(child => child.classList.contains('tree-item'));
      if (items.length < 2) return;
      const marker = [...container.children].find(child => !child.classList.contains('tree-item')) || null;
      items.sort((left, right) => {
        if (treeSortMode === 'recent') {
          const leftTime = Number(left.querySelector(':scope > .tree-label')?.dataset.mtime) || 0;
          const rightTime = Number(right.querySelector(':scope > .tree-label')?.dataset.mtime) || 0;
          if (rightTime !== leftTime) return rightTime - leftTime;
        }
        return (Number(left.dataset.treeOrder) || 0) - (Number(right.dataset.treeOrder) || 0);
      });
      items.forEach(item => container.insertBefore(item, marker));
    }

    function toggleTreeSort() {
      treeSortMode = treeSortMode === 'recent' ? 'default' : 'recent';
      const button = document.getElementById('treeSortRecent');
      if (button) {
        button.classList.toggle('active', treeSortMode === 'recent');
        button.setAttribute('aria-pressed', treeSortMode === 'recent' ? 'true' : 'false');
      }
      const container = document.getElementById('treeContainer');
      [...container.querySelectorAll('.tree-children')].forEach(sortTreeLevel);
      sortTreeLevel(container);
      showToast(treeSortMode === 'recent' ? '已按最近修改时间排序' : '已恢复目录默认排序', 'info');
    }

    function jumpToTreeItem(query) {
      const q = String(query == null ? '' : query).trim();
      if (!q) return false;
      const filterInput = document.getElementById('treeFilterInput');
      if (treeFilterQuery) {
        treeFilterQuery = '';
        filterInput.value = '';
        applyTreeFilter();
      }
      const container = document.getElementById('treeContainer');
      const labels = [...container.querySelectorAll('.tree-label')];
      const episodeMatch = q.match(/^第?\s*(\d+)\s*集?$/);
      let target = null;
      if (episodeMatch) {
        const pattern = new RegExp(`第\\s*${episodeMatch[1]}\\s*集`);
        target = labels.find(label => pattern.test(label.dataset.name || ''));
      }
      if (!target) {
        const lower = q.toLowerCase();
        target = labels.find(label => (label.dataset.name || '').toLowerCase().includes(lower));
      }
      if (!target) {
        showToast(`未找到“${q}”，可先展开对应文件夹后重试`, 'info');
        return false;
      }
      const closedAncestors = [];
      let ancestor = target.closest('.tree-children');
      while (ancestor) {
        if (!ancestor.classList.contains('open')) closedAncestors.unshift(ancestor);
        const parentItem = ancestor.parentElement;
        ancestor = parentItem ? parentItem.closest('.tree-children') : null;
      }
      closedAncestors.forEach(children => {
        const label = children.previousElementSibling;
        if (label && label.dataset.type === 'directory' && !children.classList.contains('open')) label.click();
      });
      target.scrollIntoView({ block: 'center' });
      target.classList.remove('tree-jump-hit');
      void target.offsetWidth;
      target.classList.add('tree-jump-hit');
      setTimeout(() => target.classList.remove('tree-jump-hit'), 1700);
      focusTreeLabel(target);
      return true;
    }

    function renderTree(node, depth = 0) {
      const item = document.createElement('div');
      item.className = 'tree-item';

      const label = document.createElement('div');
      label.className = 'tree-label';
      label.style.setProperty('--depth', String(depth));
      label.tabIndex = depth === 0 ? 0 : -1;
      label.setAttribute('role', 'treeitem');
      label.dataset.type = node.type;
      label.dataset.name = node.name;
      label.dataset.fullPath = node.fullPath || '';
      label.dataset.mtime = String(Number(node.mtimeMs) || 0);
      label.title = node.name;

      if (node.type === 'directory') {
        const toggle = document.createElement('span');
        toggle.className = 'tree-toggle';
        toggle.innerHTML = ICONS.play;

        const special = SPECIAL_FOLDERS[node.name];
        if (special) label.classList.add(special.className);
        const folderIcons = getFolderIcons(special);
        const fIcon = folderIcons.closed;
        const fOpenIcon = folderIcons.open;

        const icon = document.createElement('span');
        icon.className = 'tree-icon';
        icon.innerHTML = fIcon;

        const name = document.createElement('span');
        name.className = special ? 'tree-name tree-name-special' : 'tree-name';
        name.textContent = node.name;
        name.dataset.name = node.name;

        label.appendChild(toggle);
        label.appendChild(icon);
        label.appendChild(name);

        if (special) {
          const badge = document.createElement('span');
          badge.className = 'tree-badge';
          badge.textContent = special.badge;
          label.appendChild(badge);
        }

        const children = document.createElement('div');
        children.className = 'tree-children';
        children.setAttribute('role', 'group');
        children.style.setProperty('--guide', `${26 + depth * 16}px`);
        node._loaded = Array.isArray(node.children);
        node._loading = false;
        node._pagination = node.pagination || null;
        let loadingMore = false;

        function removeStatusRows() {
          [...children.children].forEach(child => {
            if (child.classList.contains('tree-empty') || child.classList.contains('tree-loading') || child.classList.contains('tree-more')) {
              child.remove();
            }
          });
        }

        function appendChildNodes(items) {
          removeStatusRows();
          const existing = [...children.children].filter(child => child.classList.contains('tree-item'));
          let nextOrder = existing.length ? Math.max(...existing.map(child => Number(child.dataset.treeOrder) || 0)) + 1 : 0;
          items.forEach(child => {
            const childItem = renderTree(child, depth + 1);
            childItem.dataset.treeOrder = String(nextOrder++);
            children.appendChild(childItem);
          });
          sortTreeLevel(children);
          if (treeFilterQuery) scheduleTreeFilter();
        }

        function renderPagination() {
          const existing = [...children.children].find(child => child.classList.contains('tree-more'));
          if (existing) existing.remove();
          if (!node._pagination || !node._pagination.hasMore) {
            if (node._loaded && node.children.length === 0) children.innerHTML = '<div class="tree-empty">空文件夹</div>';
            return;
          }

          const remaining = Math.max(0, Number(node._pagination.total || 0) - Number(node._pagination.nextOffset || 0));
          const moreButton = document.createElement('button');
          moreButton.type = 'button';
          moreButton.className = 'tree-more';
          moreButton.textContent = remaining > 0 ? `继续加载（剩余 ${remaining} 项）` : '继续加载';
          moreButton.addEventListener('click', async (event) => {
            event.stopPropagation();
            if (loadingMore) return;
            loadingMore = true;
            moreButton.disabled = true;
            moreButton.textContent = '正在加载...';
            const requestLoadId = treeLoadId;
            const requestRoot = currentRoot;
            try {
              const offset = Number(node._pagination.nextOffset || 0);
              const version = Number(node._pagination.directoryMtimeMs || 0);
              const url = `/api/tree?root=${encodeURIComponent(requestRoot)}&path=${encodeURIComponent(node.fullPath)}&offset=${offset}&version=${version}`;
              const resp = await fetch(url);
              const data = await resp.json();
              if (requestLoadId !== treeLoadId || requestRoot !== currentRoot || !item.isConnected) return;
              if (!data.success) {
                if (data.code === 'DIRECTORY_CHANGED') {
                  moreButton.textContent = '目录已变化，正在刷新...';
                  showToast('目录内容已变化，正在重新加载', 'info');
                  await loadTree();
                  return;
                }
                throw new Error(data.error);
              }
              const page = Array.isArray(data.data.children) ? data.data.children : [];
              node.children.push(...page);
              node._pagination = data.data.pagination || null;
              appendChildNodes(page);
              renderPagination();
              if (Array.isArray(data.skipped) && data.skipped.length > 0) {
                showToast(`有 ${data.skipped.length} 个项目无法读取`, 'info');
              }
            } catch (e) {
              if (requestLoadId === treeLoadId && requestRoot === currentRoot && item.isConnected) {
                moreButton.disabled = false;
                moreButton.textContent = '加载失败，点击重试';
                showToast(`继续加载失败：${e.message}`, 'error');
              }
            } finally {
              loadingMore = false;
            }
          });
          children.appendChild(moreButton);
        }

        if (node._loaded) {
          appendChildNodes(node.children);
          renderPagination();
        }

        function setOpen(isOpen) {
          children.classList.toggle('open', isOpen);
          toggle.classList.toggle('expanded', isOpen);
          icon.innerHTML = isOpen ? fOpenIcon : fIcon;
          label.setAttribute('aria-expanded', String(isOpen));
        }

        label.addEventListener('click', async () => {
          if (children.classList.contains('open')) {
            setOpen(false);
            return;
          }

          if (!node._loaded && !node._loading) {
            node._loading = true;
            children.innerHTML = '<div class="tree-loading">正在读取...</div>';
            setOpen(true);
            const requestLoadId = treeLoadId;
            const requestRoot = currentRoot;
            try {
              const url = `/api/tree?root=${encodeURIComponent(requestRoot)}&path=${encodeURIComponent(node.fullPath)}`;
              const resp = await fetch(url);
              const data = await resp.json();
              if (requestLoadId !== treeLoadId || requestRoot !== currentRoot || !item.isConnected) return;
              if (!data.success) throw new Error(data.error);
              node.children = Array.isArray(data.data.children) ? data.data.children : [];
              node._pagination = data.data.pagination || null;
              children.innerHTML = '';
              appendChildNodes(node.children);
              node._loaded = true;
              renderPagination();
              if (Array.isArray(data.skipped) && data.skipped.length > 0) {
                showToast(`有 ${data.skipped.length} 个项目无法读取`, 'info');
              }
            } catch (e) {
              if (requestLoadId === treeLoadId && requestRoot === currentRoot && item.isConnected) {
                children.innerHTML = `<div class="tree-empty tree-empty-error">读取失败：${escapeHtml(e.message)}</div>`;
              }
            } finally {
              node._loading = false;
            }
          }
          setOpen(true);
        });

        // 默认展开第一层
        if (depth === 0) {
          setOpen(true);
        }

        item.appendChild(label);
        item.appendChild(children);
      } else {
        const toggle = document.createElement('span');
        toggle.className = 'tree-toggle hidden';
        toggle.innerHTML = '&nbsp;';

        const icon = document.createElement('span');
        icon.className = 'tree-icon';
        icon.innerHTML = getFileIcon(node.ext);

        const name = document.createElement('span');
        name.className = 'tree-name';
        name.textContent = node.name;
        name.dataset.name = node.name;

        label.appendChild(toggle);
        label.appendChild(icon);
        label.appendChild(name);

        label.addEventListener('click', () => {
          if (activeLabel) {
            activeLabel.classList.remove('active');
            activeLabel.removeAttribute('aria-selected');
          }
          label.classList.add('active');
          label.setAttribute('aria-selected', 'true');
          activeLabel = label;
          previewFile(node.fullPath, node.name);
        });

        item.appendChild(label);
        totalFiles++;
        updateLoadedFileCount();
      }

      return item;
    }

    function pathKey(value) {
      return String(value || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
    }

    function captureTreeState() {
      const container = document.getElementById('treeContainer');
      if (!container || !container.querySelector('.tree-item')) return null;
      const rootItem = container.querySelector(':scope > .tree-item');
      const rootLabel = rootItem ? rootItem.querySelector(':scope > .tree-label') : null;
      const expandedPaths = [...container.querySelectorAll('.tree-children.open')]
        .map(children => children.previousElementSibling)
        .filter(label => label && label !== rootLabel && label.dataset.type === 'directory' && label.dataset.fullPath)
        .map(label => label.dataset.fullPath);
      return { expandedPaths, scrollTop: container.scrollTop };
    }

    function waitForTreeChildren(children, timeoutMs = 3000) {
      return new Promise(resolve => {
        const started = Date.now();
        const timer = setInterval(() => {
          const stillLoading = children && children.isConnected && children.querySelector(':scope > .tree-loading');
          if (!stillLoading || Date.now() - started > timeoutMs) {
            clearInterval(timer);
            resolve();
          }
        }, 40);
      });
    }

    async function restoreTreeState(options) {
      if (!options || (!(options.expandedPaths && options.expandedPaths.length) && !Number.isFinite(options.scrollTop))) return;
      const container = document.getElementById('treeContainer');
      const isStale = () => options.loadId !== undefined && options.loadId !== treeLoadId;
      const depthOf = value => String(value || '').split('/').filter(Boolean).length;
      const paths = [...new Set(options.expandedPaths || [])].sort((a, b) => depthOf(a) - depthOf(b));
      suppressTreeFocus = true;
      try {
        for (const path of paths) {
          if (isStale()) return;
          const label = [...container.querySelectorAll('.tree-label[data-type="directory"]')].find(el => el.dataset.fullPath === path);
          if (!label) continue;
          const children = label.nextElementSibling;
          if (children && children.classList.contains('open')) continue;
          label.click();
          if (children) await waitForTreeChildren(children);
        }
        if (isStale()) return;
        if (Number.isFinite(options.scrollTop)) container.scrollTop = options.scrollTop;
      } finally {
        suppressTreeFocus = false;
      }
    }

    function applyLoadedTree(data, options = {}) {
      const rootChanged = currentRoot && pathKey(currentRoot) !== pathKey(data.root);
      if (rootChanged) {
        rootContextId++;
        previewRequestId++;
        stopDashboardRequest();
        if (activePreviewController) activePreviewController.abort();
        activePreviewController = null;
        clearWordPreviewListeners();
        stopAudioPreview();
        currentContentView = 'placeholder';
        setDashboardButtonActive(false);
        setChronologyButtonActive(false);
        closeChronologyDrawer({ restoreFocus: false });
        resetChronologyEpisodes();
        lastPreviewRequest = null;
        currentPreviewNeighbors = null;
        documentListReturn = null;
        document.getElementById('previewArea').innerHTML = '<div class="preview-placeholder"><div class="preview-seal">阅</div><div>管理目录已切换，请重新选择文件</div></div>';
      }

      currentRoot = data.root;
      localStorage.setItem('fileManager_root', currentRoot);
      const rootLabel = currentRoot.split(/[\\/]/).filter(Boolean).pop() || currentRoot;
      const rootLabelEl = document.getElementById('currentRootLabel');
      rootLabelEl.textContent = rootLabel;
      rootLabelEl.title = currentRoot;
      totalFiles = 0;
      activeLabel = null;
      const container = document.getElementById('treeContainer');
      container.innerHTML = '';
      const rootItem = renderTree(data.data);
      rootItem.dataset.treeOrder = '0';
      container.appendChild(rootItem);
      sortTreeLevel(container);
      updateLoadedFileCount();
      if (treeFilterQuery) applyTreeFilter();
      if (Array.isArray(data.skipped) && data.skipped.length > 0) {
        showToast(`目录已加载，但有 ${data.skipped.length} 个项目无法读取`, 'info');
      }
      if (options.expandedPaths || Number.isFinite(options.scrollTop)) {
        restoreTreeState(options);
      }
      if (!rootChanged && currentContentView === 'chronology') {
        resetChronologyEpisodes();
        loadChronologyEpisodes();
      }
    }

    async function loadTree(options = {}) {
      const fallbackOnInvalid = Boolean(options && options.fallbackOnInvalid);
      const previousTreeState = captureTreeState();
      const loadId = ++treeLoadId;
      const root = document.getElementById('rootPath').value.trim();
      const container = document.getElementById('treeContainer');
      container.innerHTML = loadingPlaceholder('正在翻阅目录...');

      try {
        const url = root ? `/api/tree?root=${encodeURIComponent(root)}` : '/api/tree';
        const resp = await fetch(url);
        const data = await resp.json();
        if (loadId !== treeLoadId) return;

        if (!data.success) {
          if (root && fallbackOnInvalid) {
            localStorage.removeItem('fileManager_root');
            document.getElementById('rootPath').value = '';
            showToast('保存的路径已失效，已切换到默认目录', 'info');
            return loadTree({ fallbackOnInvalid: false });
          }
          container.innerHTML = errorPlaceholder(`错误: ${data.error || '目录不可用'}`);
          return false;
        }

        applyLoadedTree(data, { ...(previousTreeState || {}), loadId });
        showToast(`已加载目录: ${data.root}`, 'success');
        return true;
      } catch (e) {
        if (loadId !== treeLoadId) return;
        container.innerHTML = errorPlaceholder('连接失败，请确保服务已启动');
        return false;
      }
    }

    async function refreshCurrentView() {
      const dashboardWasVisible = currentContentView === 'dashboard';
      const button = document.getElementById('refreshButton');
      button.classList.add('is-busy');
      try {
        const loaded = await loadTree();
        if (loaded && dashboardWasVisible) showDashboard();
      } finally {
        button.classList.remove('is-busy');
      }
    }

    // ===== Tree filter & keyboard =====
    let treeFilterQuery = '';
    let treeFilterTimer = null;

    function scheduleTreeFilter() {
      clearTimeout(treeFilterTimer);
      treeFilterTimer = setTimeout(applyTreeFilter, 120);
    }

    function renderTreeName(nameEl, query) {
      const name = nameEl.dataset.name || '';
      const index = query ? name.toLowerCase().indexOf(query) : -1;
      if (index < 0) {
        if (nameEl.firstElementChild) nameEl.textContent = name;
        return false;
      }
      nameEl.innerHTML = `${escapeHtml(name.slice(0, index))}<mark>${escapeHtml(name.slice(index, index + query.length))}</mark>${escapeHtml(name.slice(index + query.length))}`;
      return true;
    }

    function applyTreeFilter() {
      clearTimeout(treeFilterTimer);
      const container = document.getElementById('treeContainer');
      const meta = document.getElementById('treeFilterMeta');
      const query = treeFilterQuery;
      const rootItem = container.querySelector(':scope > .tree-item');
      container.querySelector(':scope > .tree-filter-empty')?.remove();
      container.classList.toggle('is-filtering', Boolean(query));
      let hits = 0;

      const visit = (item, ancestorHit) => {
        const nameEl = item.querySelector(':scope > .tree-label .tree-name');
        const selfHit = nameEl ? renderTreeName(nameEl, query) : false;
        if (selfHit) hits++;
        let childHit = false;
        const children = item.querySelector(':scope > .tree-children');
        if (children) {
          for (const child of children.querySelectorAll(':scope > .tree-item')) {
            if (visit(child, ancestorHit || selfHit)) childHit = true;
          }
          children.classList.toggle('filter-open', Boolean(query) && childHit);
        }
        item.classList.toggle('filter-miss', Boolean(query) && !(selfHit || childHit || ancestorHit));
        return selfHit || childHit;
      };

      if (rootItem) {
        const rootChildren = rootItem.querySelector(':scope > .tree-children');
        rootChildren?.querySelectorAll(':scope > .tree-item').forEach(child => visit(child, false));
        rootChildren?.classList.toggle('filter-open', Boolean(query));
      }

      meta.textContent = query ? (hits ? `${hits} 项` : '无匹配') : 'Ctrl K';
      meta.classList.toggle('has-result', Boolean(query && hits));
      if (query && hits === 0) {
        const empty = document.createElement('div');
        empty.className = 'tree-filter-empty';
        empty.textContent = `已加载的目录中没有“${query}”。展开更多文件夹后会继续匹配。`;
        container.appendChild(empty);
      }
    }

    function visibleTreeLabels() {
      return [...document.querySelectorAll('#treeContainer .tree-label')].filter(label => label.offsetParent !== null);
    }

    function focusTreeLabel(label) {
      if (!label) return;
      document.querySelectorAll('#treeContainer .tree-label[tabindex="0"]').forEach(el => { el.tabIndex = -1; });
      label.tabIndex = 0;
      label.focus();
      label.scrollIntoView({ block: 'nearest' });
    }

    function collapseTree() {
      const rootLabel = document.querySelector('#treeContainer .tree-label');
      [...document.querySelectorAll('#treeContainer .tree-children.open')].reverse().forEach(children => {
        const label = children.previousElementSibling;
        if (label && label !== rootLabel) label.click();
      });
      if (rootLabel) focusTreeLabel(rootLabel);
    }

    (function() {
      const input = document.getElementById('treeFilterInput');
      const container = document.getElementById('treeContainer');

      input.addEventListener('input', () => {
        treeFilterQuery = input.value.trim().toLowerCase();
        scheduleTreeFilter();
      });

      input.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          if (input.value) {
            input.value = '';
            treeFilterQuery = '';
            applyTreeFilter();
          } else {
            input.blur();
          }
        } else if (e.key === 'ArrowDown' || e.key === 'Enter') {
          e.preventDefault();
          const labels = visibleTreeLabels();
          focusTreeLabel(labels.find(label => label.querySelector('mark')) || labels[1] || labels[0]);
        }
      });

      container.addEventListener('click', (e) => {
        const label = e.target.closest && e.target.closest('.tree-label');
        if (label && !suppressTreeFocus) focusTreeLabel(label);
      });

      container.addEventListener('keydown', (e) => {
        const label = e.target.closest && e.target.closest('.tree-label');
        if (!label) return;
        const labels = visibleTreeLabels();
        const index = labels.indexOf(label);
        const isDirectory = label.dataset.type === 'directory';
        const isOpen = isDirectory && label.nextElementSibling && label.nextElementSibling.offsetParent !== null;
        const userOpen = isDirectory && label.nextElementSibling && label.nextElementSibling.classList.contains('open');
        let handled = true;
        switch (e.key) {
          case 'ArrowDown': focusTreeLabel(labels[index + 1]); break;
          case 'ArrowUp': focusTreeLabel(labels[index - 1]); break;
          case 'Home': focusTreeLabel(labels[0]); break;
          case 'End': focusTreeLabel(labels[labels.length - 1]); break;
          case 'ArrowRight':
            if (isDirectory && !isOpen) label.click();
            else if (isOpen) focusTreeLabel(labels[index + 1]);
            break;
          case 'ArrowLeft':
            if (userOpen) label.click();
            else focusTreeLabel(label.parentElement.parentElement.closest('.tree-item')?.querySelector(':scope > .tree-label'));
            break;
          case 'Enter':
          case ' ':
            label.click();
            break;
          default: handled = false;
        }
        if (handled) e.preventDefault();
      });
    })();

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
      _tocOriginalHtml = '';
      _tocReadingHtml = '';
      _tocReadingBuilt = false;

      try {
        const resp = await fetch(`/api/preview?root=${encodeURIComponent(requestRoot)}&path=${encodeURIComponent(fullPath)}`, { signal: controller.signal });
        const data = await resp.json();
        if (requestId !== previewRequestId || requestRootContextId !== rootContextId || requestRoot !== currentRoot) return;

        if (!data.success) {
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
          if (data.fileName && data.fileName.endsWith('.log')) {
            html += `<div class="log-search-bar">
              <input type="text" id="previewLogSearchInput" class="log-search-input" placeholder="搜索日志内容..." autocomplete="off">
              <span id="previewLogSearchCount" class="log-search-count"></span>
              <button type="button" class="log-nav-btn" data-action="log-nav" data-dir="-1" aria-label="上一个匹配">▲</button>
              <button type="button" class="log-nav-btn" data-action="log-nav" data-dir="1" aria-label="下一个匹配">▼</button>
            </div>`;
            html += `<div class="text-preview log-preview" id="logPreviewContent">${formatLogContent(data.data)}</div>`;
          } else {
            html += `<div class="text-preview">${escapeHtml(data.data)}</div>`;
          }
        } else if (data.type === 'audio') {
          const mediaUrl = `/api/media?root=${encodeURIComponent(requestRoot)}&path=${encodeURIComponent(fullPath)}`;
          audioPlaylistState = getAudioPlaylist(fullPath);
          const prefs = getAudioPrefs();
          const playlistPanel = audioPlaylistState.items.length > 1
            ? `<div class="audio-playlist" id="audioPlaylist">
                <div class="audio-playlist-head">
                  <span>播放列表 <em>${audioPlaylistState.items.length} 首 · 当前第 ${audioPlaylistState.index + 1} 首</em></span>
                  <label class="audio-continuous-toggle"><input type="checkbox" id="audioContinuousToggle"${prefs.continuous ? ' checked' : ''}><span>连续播放</span></label>
                </div>
                <ol class="audio-playlist-items">${audioPlaylistState.items.map((item, index) => `<li class="audio-playlist-item${index === audioPlaylistState.index ? ' active' : ''}"><button type="button" class="audio-playlist-btn" data-action="audio-play-track" data-index="${index}" aria-current="${index === audioPlaylistState.index ? 'true' : 'false'}"><span class="audio-playlist-index">${index + 1}</span><span class="audio-playlist-name">${escapeHtml(item.name)}</span></button></li>`).join('')}</ol>
              </div>`
            : '';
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
            </div>
            ${playlistPanel}
            <div class="audio-preview-status" id="audioPreviewStatus" hidden></div>
          </div>`;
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

    function isAudioFileName(name) {
      return /\.(mp3|wav|m4a|aac|flac|ogg|wma)$/i.test(String(name || ''));
    }

    function getAudioPrefs() {
      if (!audioPrefsStore || typeof audioPrefsStore !== 'object') audioPrefsStore = {};
      if (!audioPrefsStore.positions || typeof audioPrefsStore.positions !== 'object') audioPrefsStore.positions = {};
      const speed = Number(audioPrefsStore.speed);
      audioPrefsStore.speed = Number.isFinite(speed) && speed > 0 ? speed : 1;
      if (typeof audioPrefsStore.continuous !== 'boolean') audioPrefsStore.continuous = true;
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

    function getAudioPlaylist(fullPath) {
      const fallbackName = fileNameFromPath(fullPath);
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
      const supportedRates = new Set([0.5, 0.75, 1, 1.25, 1.5, 2]);
      const applyPlaybackRate = (value, persist = false) => {
        const requestedRate = Number(value);
        const rate = supportedRates.has(requestedRate) ? requestedRate : 1;
        player.defaultPlaybackRate = rate;
        player.playbackRate = rate;
        playbackRate.value = String(rate);
        if (persist) {
          prefs.speed = rate;
          saveAudioPrefs();
        }
      };
      applyPlaybackRate(prefs.speed || 1);
      playbackRate.addEventListener('change', () => applyPlaybackRate(playbackRate.value, true));

      const continuousToggle = document.getElementById('audioContinuousToggle');
      if (continuousToggle) {
        continuousToggle.addEventListener('change', () => {
          prefs.continuous = continuousToggle.checked;
          saveAudioPrefs();
        });
      }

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
        updateDuration();
        restorePosition();
      });
      player.addEventListener('durationchange', updateDuration);
      player.addEventListener('canplay', () => {
        if (!player.isConnected) return;
        playbackRate.disabled = false;
        status.hidden = true;
        if (options.autoplay) {
          player.play().catch(() => {
            if (!player.isConnected) return;
            status.textContent = '浏览器阻止了自动播放，请点击播放按钮继续。';
            status.hidden = false;
          });
        }
      });
      player.addEventListener('timeupdate', () => persistPosition(false));
      player.addEventListener('pause', () => {
        const finished = player.ended || (Number.isFinite(player.duration) && player.currentTime >= player.duration - 0.25);
        if (finished) setAudioPosition(fullPath, 0);
        else persistPosition(true);
      });
      player.addEventListener('ended', () => {
        setAudioPosition(fullPath, 0);
        if (!getAudioPrefs().continuous) return;
        const nextItem = audioPlaylistState.items[audioPlaylistState.index + 1];
        if (!nextItem) return;
        previewFile(nextItem.fullPath, nextItem.name, { autoplay: true });
      });
      player.addEventListener('error', () => {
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
        kwInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') doKwFilter(); });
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

    function setFilterRow(container, table, rowIdx) {
      const rows = table.querySelectorAll('tbody tr');

      // Clear previous filter state
      rows.forEach(tr => {
        tr.classList.remove('filter-row', 'filter-hidden');
        tr.querySelectorAll('.col-filter-wrap').forEach(w => w.remove());
      });

      if (rowIdx < 0 || rowIdx >= rows.length) return;

      const filterRow = rows[rowIdx];
      filterRow.classList.add('filter-row');

      const filterCells = filterRow.querySelectorAll('td');
      const dataRows = [...rows].filter((_, i) => i !== rowIdx);

      filterCells.forEach((td, colIdx) => {
        // Collect unique values from data rows at this column
        const values = new Set();
        dataRows.forEach(tr => {
          const cells = tr.querySelectorAll('td');
          if (cells[colIdx]) {
            const txt = (cells[colIdx].textContent || '').trim();
            if (txt) values.add(txt);
          }
        });

        if (values.size === 0) return;

        const wrap = document.createElement('span');
        wrap.className = 'col-filter-wrap';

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
        clrBtn.textContent = '清除';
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
        clrBtn.addEventListener('click', () => { checkboxes.forEach(cb => cb.checked = false); doFilter(); });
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

      const filterCells = filterRow.querySelectorAll('td');
      const filters = {};
      filterCells.forEach((td, ci) => {
        const wrap = td.querySelector('.col-filter-wrap');
        if (!wrap) return;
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
        filters[ci] = allowed;
      });

      rows.forEach((tr, i) => {
        if (i === filterRowIdx) return;
        const cells = tr.querySelectorAll('td');
        let visible = true;
        for (const [ci, allowed] of Object.entries(filters)) {
          const cell = cells[parseInt(ci)];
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
            if (elText === sh.text || elText.startsWith(sh.text) || sh.text.startsWith(elText.slice(0, 10))) {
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
      fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal }).then(resp => {
        if (!resp.ok || !resp.body) throw new Error(`服务器返回 ${resp.status}`);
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
                  if (onDone) onDone(msg);
                  settled = true;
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
      renderDashboard(dashboardData);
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
        { key: 'normalEncore', label: '正常返场', description: '不含“第N集”，且文件名不含“撤回”', series: 'normal-encore', color: 'var(--success)' },
        { key: 'revokedEncore', label: '撤回返场', description: '不含“第N集”，且文件名含“撤回”', series: 'revoked-encore', color: '#2563a8' }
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

    function renderDashboard(data) {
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
      area.innerHTML = `<div class="dashboard">
        ${renderDashboardHeader(currentRoot, actions, `更新于 ${generatedAt}`)}
        ${renderDashboardModuleCards(activeDefinition.key, data)}
        <section class="dashboard-panel module-${activeDefinition.key}" id="dashboardViewPanel" role="tabpanel" aria-labelledby="dashboardTab-${activeDefinition.key}">
          <div class="dashboard-panel-title"><i aria-hidden="true"></i>${activeDefinition.label} · 明细</div>
          ${panelBody}
        </section>

        <div class="dashboard-scan-meta">${escapeHtml(scanMeta)}。统计仅按文件名和路径进行只读扫描，不会修改文件。</div>
        ${skipped.length > 0 ? `<div class="dashboard-warning">有 ${skipped.length} 个路径无法读取，以上结果不包含这些项目。</div>${renderIssueDetails([], skipped)}` : ''}
      </div>`;
      area.scrollTop = 0;
    }

    // ===== 时间轴纪年 =====
    let MING_ERAS = [];
    let MING_EVENTS = {};
    let MING_COMPARE = {};
    let episodeMapDefaults = {};
    let chronologyDataPromise = null;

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
          MING_ERAS = data.eras;
          MING_EVENTS = data.events;
          MING_COMPARE = data.compare && typeof data.compare === 'object' ? data.compare : {};
          episodeMapDefaults = map && typeof map === 'object' && !Array.isArray(map) ? map : {};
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
      map[folderName] = { eraIndex, year };
      writeJsonStorage(CHRONOLOGY_EPISODE_MAP_KEY, chronologyEpisodeMapStore);
    }

    function clearEpisodeMapOverride(folderName) {
      const map = getChronologyEpisodeMapRoot();
      if (!(folderName in map)) return;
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

    function highlightChronologyText(text, terms) {
      const raw = String(text == null ? '' : text);
      if (!terms || !terms.length) return escapeHtml(raw);
      const patternSource = terms
        .filter(Boolean)
        .map(term => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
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
      const afterEra = name.match(new RegExp(`${era.name}\\s*(元|[一二三四五六七八九十百\\d]+)年`));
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
        if (!association) continue;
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

    async function loadChronologyEpisodes() {
      const root = currentRoot;
      if (!root) return;
      if (chronologyEpisodeState.root === root && (chronologyEpisodeState.loaded || chronologyEpisodeState.loading)) return;
      const requestId = chronologyEpisodeState.requestId + 1;
      chronologyEpisodeState = { root, episodes: [], byEra: new Map(), byYear: new Map(), loaded: false, loading: true, requestId };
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
      const current = getChronologyProgress(era, drawer.year).status;
      const next = current === status ? '' : status;
      setChronologyProgressStatus(era, drawer.year, next);
      updateChronologyDrawerProgressControls(next);
      renderChronologyTimeline();
      const saveHint = document.getElementById('chronologyProgressSave');
      if (saveHint) saveHint.textContent = '已保存';
    }

    function scheduleChronologyNoteSave(value) {
      const drawer = chronologyState.drawer;
      if (!drawer) return;
      const era = MING_ERAS[drawer.eraIndex];
      const targetYear = drawer.year;
      clearTimeout(chronologyNoteSaveTimer);
      chronologyNoteSaveTimer = setTimeout(() => {
        setChronologyProgressNote(era, targetYear, value);
        if (currentContentView === 'chronology') renderChronologyTimeline();
        const saveHint = document.getElementById('chronologyProgressSave');
        if (saveHint) saveHint.textContent = '已保存';
      }, 250);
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
      const found = jumpToTreeItem(folderName);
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
        <ol class="chronology-years" id="chronology-years-${eraIndex}">${years.join('')}</ol>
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
      openChronologyDrawer(eraIndex, year, trigger);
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
      const drawer = document.getElementById('chronologyDrawer');
      if (!drawer) return;
      drawer.innerHTML = renderChronologyDrawerHtml();
    }

    function openChronologyDrawer(eraIndex, year, trigger) {
      const era = MING_ERAS[eraIndex];
      if (!era || !Number.isInteger(year) || year < 1 || year > era.years) return;
      const overlay = document.getElementById('chronologyDrawerOverlay');
      if (!overlay) return;
      chronologyState.drawer = { eraIndex, year };
      chronologyDrawerReturnFocus = trigger || document.activeElement;
      renderChronologyDrawer();
      overlay.classList.add('show');
      overlay.setAttribute('aria-hidden', 'false');
      requestAnimationFrame(() => document.getElementById('chronologyDrawer')?.focus({ preventScroll: true }));
    }

    function closeChronologyDrawer(options = {}) {
      const overlay = document.getElementById('chronologyDrawerOverlay');
      chronologyState.drawer = null;
      const target = chronologyDrawerReturnFocus;
      chronologyDrawerReturnFocus = null;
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

    function runChronologyPrint(mode) {
      document.body.classList.add('is-printing-chronology');
      document.body.classList.toggle('is-printing-year', mode === 'year');
      let cleaned = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        document.body.classList.remove('is-printing-chronology', 'is-printing-year');
        window.removeEventListener('afterprint', cleanup);
      };
      window.addEventListener('afterprint', cleanup);
      window.print();
      setTimeout(cleanup, 1500);
    }

    function printChronology() {
      if (currentContentView !== 'chronology') return;
      runChronologyPrint('view');
    }

    function printChronologyYear() {
      if (currentContentView !== 'chronology' || !chronologyState.drawer) return;
      runChronologyPrint('year');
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

    function showWelcomePlaceholder() {
      currentContentView = 'placeholder';
      setChronologyButtonActive(false);
      const area = document.getElementById('previewArea');
      area.innerHTML = `<div class="preview-placeholder welcome-placeholder"><div class="welcome-motto-slot" id="welcomeMottoMount"></div><div class="welcome-copy"><svg class="icon" aria-hidden="true"><use href="#i-book"></use></svg><span class="welcome-copy-title">点击左侧卷目，翻阅典籍</span><span class="welcome-copy-sub">支持 Word · Excel · 音频 · 文本 · 图片；<kbd>Ctrl</kbd> + <kbd>K</kbd> 筛选文件</span></div></div>`;
      const mount = document.getElementById('welcomeMottoMount');
      if (mount) mount.replaceChildren(createMottoPlaque('compact'));
      area.scrollTop = 0;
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
      const typeLabels = { excel: 'Excel', word: 'Word', audio: '音频', text: '文本', image: '图片' };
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

    // ===== Button 1: Organize revoked audio =====
    function moveRevokedFiles() {
      const btn = document.getElementById('btnMoveRevoked');
      const resetButton = () => {
        btn.disabled = false;
        setToolbarButton(btn, 'moveRevoked');
      };
      btn.disabled = true;
      setToolbarBusy(btn, '扫描中...');
      const scan = beginCancellableScan('扫描撤回音频', '正在查找文件名包含“撤回”的音频', resetButton);
      ssePost('/api/scan-revoked-audio', { root: currentRoot }, {
        signal: scan.controller.signal,
        onProgress(msg) { updateTaskProgress(msg.current, msg.total, msg.file, msg.phase === 'fingerprint' ? '校验文件' : '已扫描'); },
        onDone(data) {
          if (!finishScan(scan)) return;
          resetButton();
          if (!data.success) return showTaskError('扫描撤回音频失败', data.error || '服务器未能完成扫描');
          const skipped = Array.isArray(data.skipped) ? data.skipped : [];
          const errors = Array.isArray(data.errors) ? data.errors : [];
          audioCandidates = Array.isArray(data.data) ? data.data : [];
          const scanSummary = renderScanSummary({ totalScanned: data.totalScanned, found: audioCandidates.length, skipped, errors, unit: '个文件' });
          if (audioCandidates.length === 0) {
            showModal('整理撤回音频', scanSummary + '<div class="result-item info"><div class="result-file">没有找到文件名包含“撤回”的音频文件</div><div class="result-detail">当前没有可选项，无需进行整理。</div></div>');
            return;
          }
          let content = scanSummary + `<div class="selection-toolbar"><span class="selection-summary" id="audioSelectionSummary">已选择 ${audioCandidates.length} / ${audioCandidates.length} 个音频</span><div class="selection-toolbar-actions"><button id="audioSelectAllButton" class="btn" type="button" data-action="select-all-audio" disabled>全选</button><button id="audioClearAllButton" class="btn" type="button" data-action="clear-all-audio">取消全选</button></div></div><div class="selection-list">`;
          audioCandidates.forEach((item, index) => {
            content += `<label class="selection-row"><input class="audio-select" type="checkbox" value="${index}" checked><span><span class="selection-file">${escapeHtml(item.relativePath)}</span><span class="selection-detail">${formatFileSize(item.size)} · 修改于 ${escapeHtml(formatFileTime(item.mtime))}</span></span></label>`;
          });
          content += `</div><div class="selection-actions"><button id="audioActionButton" class="btn btn-primary" data-action="execute-audio">移动选中的 ${audioCandidates.length} 个音频</button></div>`;
          showModal('选择要整理的撤回音频', content);
          updateAudioSelection();
        },
        onError(e) {
          if (scan.cancelled || e.name === 'AbortError') return;
          finishScan(scan);
          resetButton();
          showTaskError('扫描撤回音频失败', e.message);
        }
      });
    }

    async function executeSelectedAudio() {
      const selected = selectedIndexes('.audio-select').map(index => audioCandidates[index]).filter(Boolean);
      const items = selected.map(item => ({ file: item.file, size: item.size, mtimeMs: item.mtimeMs, sha256: item.sha256 }));
      if (items.length === 0) return showToast('请至少选择一个音频文件', 'info');
      const ok = await showConfirm({
        title: '确认移动撤回音频',
        message: `即将把 ${items.length} 个音频移动到“撤回文件夹”，请核对清单。`,
        type: 'warning',
        okText: `确认移动 ${items.length} 个音频`,
        itemLabel: '音频',
        items: selected.map(item => item.relativePath || item.file),
        points: [
          '音频会离开原位置，移动到当前目录下的“撤回文件夹”',
          '目标位置有同名文件时自动编号，不会覆盖',
          '完成后可在结果页或操作日志中一键撤回'
        ],
        acknowledge: '我已核对上面的音频清单，确认移动'
      });
      if (!ok) return;
      closeModal();
      const btn = document.getElementById('btnMoveRevoked');
      btn.disabled = true;
      setToolbarBusy(btn, '整理中...');
      showTaskProgress('整理撤回音频');
      ssePost('/api/move-revoked', { root: currentRoot, items }, {
        onProgress(msg) { updateTaskProgress(msg.current, msg.total, msg.file, '移动中'); },
        onDone(data) {
          btn.disabled = false;
          setToolbarButton(btn, 'moveRevoked');
          if (!data.success) return showTaskError('整理撤回音频失败', data.error || '服务器未能完成操作');
          const skipped = Array.isArray(data.skipped) ? data.skipped : [];
          const errors = Array.isArray(data.errors) ? data.errors : [];
          const warnings = Array.isArray(data.warnings) ? data.warnings : [];
          let content = renderResultSummary(data.summary);
          if (data.restorable) content += `<div class="result-actions"><button class="btn btn-primary" data-action="restore-task" data-task-id="${escapeHtml(data.taskId)}" data-task-type="move-audio">撤回本次整理</button></div>`;
          content += `<p>音频目标位置：<code>${escapeHtml(data.targetDir)}</code></p>`;
          data.moved.forEach(item => { content += `<div class="result-item success"><div class="result-file">${escapeHtml(item.from.split('/').pop())}</div><div class="result-detail">已移动到：${escapeHtml(item.to)}</div></div>`; });
          skipped.forEach(item => { content += `<div class="result-item info"><div class="result-file">${escapeHtml(item.file)}</div><div class="result-detail">已跳过：${escapeHtml(item.reason)}</div></div>`; });
          warnings.forEach(item => { content += `<div class="result-item info"><div class="result-file">${escapeHtml(item.file)}</div><div class="result-detail">提示：${escapeHtml(item.reason)}</div></div>`; });
          errors.forEach(item => { content += `<div class="result-item error"><div class="result-file">${escapeHtml(item.file)}</div><div class="result-detail">错误：${escapeHtml(item.error)}</div></div>`; });
          showModal('整理撤回音频结果', content);
          loadTree();
        },
        onError(e) {
          btn.disabled = false;
          setToolbarButton(btn, 'moveRevoked');
          showTaskError('整理撤回音频失败', e.message);
        }
      });
    }

    // ===== Button 2: Scan and process revoked documents =====
    function processRevokedDocuments() {
      clearDocumentListReturn();
      const btn = document.getElementById('btnProcessDocuments');
      const resetButton = () => {
        btn.disabled = false;
        setToolbarButton(btn, 'processDocuments');
      };
      btn.disabled = true;
      setToolbarBusy(btn, '扫描中...');
      const scan = beginCancellableScan('扫描撤回文档', '正在查找同时包含“返场故事”和“撤回”的 Word 段落', resetButton);
      ssePost('/api/find-keywords', { root: currentRoot }, {
        signal: scan.controller.signal,
        onProgress(msg) { updateTaskProgress(msg.current, msg.total, msg.file, msg.phase === 'inspect' ? '检查文档' : '已扫描'); },
        onDone(data) {
          if (!finishScan(scan)) return;
          resetButton();
          if (!data.success) return showTaskError('扫描撤回文档失败', data.error || '服务器未能完成扫描');
          const skipped = Array.isArray(data.skipped) ? data.skipped : [];
          const errors = Array.isArray(data.errors) ? data.errors : [];
          documentCandidates = Array.isArray(data.data) ? data.data : [];
          documentScanMeta = { totalScanned: data.totalScanned, skipped, errors };
          if (documentCandidates.length === 0) {
            const scanSummary = renderScanSummary({ totalScanned: data.totalScanned, found: 0, skipped, errors, unit: '个 Word 文档' });
            showModal('处理撤回文档', scanSummary + '<div class="result-item info"><div class="result-file">没有找到匹配段落</div><div class="result-detail">当前没有可选项，无需进行处理。</div></div>');
            return;
          }
          renderDocumentSelectionModal();
        },
        onError(e) {
          if (scan.cancelled || e.name === 'AbortError') return;
          finishScan(scan);
          resetButton();
          showTaskError('扫描撤回文档失败', e.message);
        }
      });
    }

    function renderDocumentSelectionModal(checkedIndexes) {
      if (!documentCandidates.length || !documentScanMeta) return;
      const checkedSet = checkedIndexes instanceof Set
        ? checkedIndexes
        : new Set(documentCandidates.map((_, index) => index));
      const scanSummary = renderScanSummary({
        totalScanned: documentScanMeta.totalScanned,
        found: documentCandidates.length,
        skipped: documentScanMeta.skipped,
        errors: documentScanMeta.errors,
        unit: '个 Word 文档'
      });
      const selectedCount = [...checkedSet].filter(index => documentCandidates[index]).length;
      let content = scanSummary + `<div class="danger-note">删除范围：从命中“返场故事 + 撤回”的段落开始，删除该段及其后的全部内容。原文件会先备份。</div><div class="selection-toolbar"><span class="selection-summary" id="documentSelectionSummary">已选择 ${selectedCount} / ${documentCandidates.length} 个文档</span><div class="selection-toolbar-actions"><button id="documentSelectAllButton" class="btn" type="button" data-action="select-all-doc" disabled>全选</button><button id="documentClearAllButton" class="btn" type="button" data-action="clear-all-doc">取消全选</button></div></div><div class="selection-list">`;
      documentCandidates.forEach((item, index) => {
        const checked = checkedSet.has(index) ? ' checked' : '';
        content += `<label class="selection-row"><input class="document-select" type="checkbox" value="${index}"${checked}><span><button class="selection-file doc-preview-link" type="button" data-action="preview-doc" data-index="${index}">${escapeHtml(item.relativePath || item.file)}</button>`;
        item.matchedLines.forEach(line => { content += `<span class="selection-detail">第 ${line.lineNumber} 行：${escapeHtml(line.content)}</span>`; });
        content += `<span class="selection-detail">${formatFileSize(item.size)} · 修改于 ${escapeHtml(formatFileTime(item.mtime))}</span>`;
        content += '</span></label>';
      });
      content += `</div><div class="selection-actions"><button id="documentActionButton" class="btn btn-danger" data-action="execute-documents">处理选中的 ${selectedCount} 个文档</button></div>`;
      showModal('选择要处理的撤回文档', content);
      updateDocumentSelection();
    }

    function previewDocumentCandidate(index) {
      const item = documentCandidates[index];
      if (!item) return;
      const checked = new Set(selectedIndexes('.document-select'));
      documentListReturn = { checkedIndexes: checked };
      closeModal();
      previewFile(item.file, fileNameFromPath(item.relativePath || item.file), { fromDocumentList: true });
    }

    async function executeSelectedDocuments() {
      const selected = selectedIndexes('.document-select').map(index => documentCandidates[index]).filter(Boolean);
      const items = selected.map(item => ({ file: item.file, size: item.size, mtimeMs: item.mtimeMs, sha256: item.sha256 }));
      if (items.length === 0) return showToast('请至少选择一个 Word 文档', 'info');
      const ok = await showConfirm({
        title: '确认删除撤回段落',
        message: `即将修改 ${items.length} 个 Word 文档，删除后正文内容会减少，请核对清单。`,
        type: 'danger',
        okText: `确认删除 ${items.length} 个文档的段落`,
        itemLabel: 'Word 文档',
        items: selected.map(item => item.relativePath || item.file),
        points: [
          '从命中“返场故事 + 撤回”的段落开始，删除该段及其后的全部内容',
          '修改前原文件会先备份到“备份文件夹”，可在结果页或操作日志中一键恢复',
          '扫描后内容发生变化的文件会自动跳过'
        ],
        acknowledge: '我已了解删除范围，确认删除这些文档中的段落'
      });
      if (!ok) return;
      closeModal();
      clearDocumentListReturn();
      const btn = document.getElementById('btnProcessDocuments');
      btn.disabled = true;
      setToolbarBusy(btn, '处理中...');
      showTaskProgress('处理撤回文档');
      ssePost('/api/remove-content', { root: currentRoot, items }, {
        onProgress(msg) { updateTaskProgress(msg.current, msg.total, msg.file, '处理第'); },
        onDone(data) {
          btn.disabled = false;
          setToolbarButton(btn, 'processDocuments');
          if (!data.success) return showTaskError('处理撤回文档失败', data.error || '服务器未能完成操作');
          let content = renderResultSummary(data.summary);
          const warnings = Array.isArray(data.warnings) ? data.warnings : [];
          warnings.forEach(warning => {
            content += `<div class="result-item info"><div class="result-file">操作日志提示</div><div class="result-detail">${escapeHtml(warning)}</div></div>`;
          });
          data.data.forEach(item => {
            if (item.modified) content += `<div class="result-item success"><div class="result-file">${escapeHtml(item.file)}</div><div class="result-detail">已删除 ${item.removedParagraphs} 个段落<br>备份：${escapeHtml(item.backupPath)}${item.warning ? `<br>提示：${escapeHtml(item.warning)}` : ''}</div></div>`;
            else if (item.skipped || (item.reason && !item.error)) content += `<div class="result-item info"><div class="result-file">${escapeHtml(item.file)}</div><div class="result-detail">已跳过：${escapeHtml(item.reason || '未修改')}</div></div>`;
            else content += `<div class="result-item error"><div class="result-file">${escapeHtml(item.file)}</div><div class="result-detail">${escapeHtml(item.error || '处理失败')}</div></div>`;
          });
          if (data.restorable) content = `<div class="result-actions"><button class="btn btn-primary" data-action="restore-task" data-task-id="${escapeHtml(data.taskId)}" data-task-type="remove-content">恢复本次修改</button></div>` + content;
          showModal('处理撤回文档结果', content || '<div class="result-item info"><div class="result-file">没有完成修改</div></div>');
          const count = data.data.filter(item => item.modified).length;
          showToast(`处理完成：${count} 个文件已修改`, count > 0 ? 'success' : 'info');
          loadTree();
        },
        onError(e) {
          btn.disabled = false;
          setToolbarButton(btn, 'processDocuments');
          showTaskError('处理撤回文档失败', e.message);
        }
      });
    }

    async function restoreTask(taskId, taskType = 'remove-content') {
      const isAudio = taskType === 'move-audio';
      const ok = await showConfirm({
        title: isAudio ? '撤回本次音频整理' : '恢复本次文档修改',
        message: isAudio
          ? '将把音频移回整理前的位置。原位置已有同名文件时不会覆盖，而会安全跳过。'
          : '将使用备份覆盖当前文档。当前版本会先另行备份，确认恢复？',
        type: 'warning',
        okText: isAudio ? '确认撤回' : '确认恢复'
      });
      if (!ok) return;
      closeModal();
      showTaskProgress(isAudio ? '撤回音频整理' : '恢复文档备份', '正在恢复文件');
      try {
        const resp = await fetch('/api/restore-task', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ root: currentRoot, taskId }) });
        const data = await resp.json();
        if (!data.success) throw new Error(data.error);
        let content = renderResultSummary(data.summary);
        if (data.warning) content += `<div class="result-item info"><div class="result-file">任务记录提示</div><div class="result-detail">${escapeHtml(data.warning)}</div></div>`;
        data.data.forEach(item => {
          const className = item.restored ? 'success' : item.skipped ? 'info' : 'error';
          const detail = item.restored ? `恢复成功${item.warning ? `；${item.warning}` : ''}` : item.skipped ? `已跳过：${item.reason}` : `恢复失败：${item.error}`;
          content += `<div class="result-item ${className}"><div class="result-file">${escapeHtml(item.file)}</div><div class="result-detail">${escapeHtml(detail)}</div></div>`;
        });
        showModal(isAudio ? '撤回音频整理结果' : '恢复文档结果', content);
        loadTree();
      } catch (e) {
        showTaskError(isAudio ? '撤回音频整理失败' : '恢复文档失败', e.message);
      }
    }

    // ===== 查看操作日志 =====
    async function viewLogs(options = {}) {
      try {
        const root = currentRoot || document.getElementById('rootPath').value.trim();
        const [resp, backupsResp] = await Promise.all([
          fetch(`/api/logs?root=${encodeURIComponent(root)}`),
          fetch(`/api/backups?root=${encodeURIComponent(root)}`)
        ]);
        const data = await resp.json();
        const backupsData = await backupsResp.json();
        const backups = backupsData.success ? backupsData.data : [];
        if (!data.success) { showToast('获取日志列表失败: ' + data.error, 'error'); return; }
        let content = '<div class="log-shell">';
        if (backups.length > 0) {
          const tasks = [...backups].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
          content += `<section><div class="log-section-head"><h4>可恢复的任务</h4><span>${tasks.length} 个任务 · 恢复前会再次确认</span></div><div class="log-tasks">`;
          tasks.forEach(task => {
            const meta = LOG_TASK_TYPES[task.type] || LOG_TASK_TYPES['remove-content'];
            content += `<div class="log-task" style="--task-color:${meta.color}">
              <span class="log-task-seal" aria-hidden="true">${meta.seal}</span>
              <span class="log-task-info"><b>${meta.label} · ${task.count} 个文件</b><small>${escapeHtml(formatFileTime(task.createdAt))}</small></span>
              <button class="btn btn-outline btn-xs" type="button" data-action="restore-task" data-task-id="${escapeHtml(task.taskId)}" data-task-type="${escapeHtml(task.type)}">${meta.action}</button>
            </div>`;
          });
          content += '</div></section>';
        }
        if (data.files.length === 0) {
          content += '<div class="log-empty"><strong>暂无操作日志</strong>执行“整理撤回音频”或“处理撤回文档”后，记录会按日期出现在这里。</div></div>';
          showModal('操作日志', content, { wide: true });
          return;
        }
        const todayKey = new Date().toLocaleDateString('sv-SE');
        const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
        content += `<section class="log-body">
          <nav class="log-dates" aria-label="日志日期">
            ${data.files.map((file, index) => {
              const label = file.replace('.log', '');
              const date = new Date(`${label}T00:00:00`);
              const weekday = Number.isNaN(date.getTime()) ? '' : weekdays[date.getDay()];
              return `<button type="button" class="log-date-item${index === 0 ? ' active' : ''}" data-action="view-log-file" data-file="${escapeHtml(file)}"><span>${escapeHtml(label)}<small> ${weekday}</small></span>${label === todayKey ? '<span class="log-today">今天</span>' : ''}</button>`;
            }).join('')}
          </nav>
          <div class="log-main">
            <div class="log-toolbar">
              <div class="log-search">
                ${iconMarkup('search')}
                <input type="search" id="operationLogSearchInput" placeholder="搜索文件名或操作...">
              </div>
              <span class="log-search-count" id="operationLogSearchCount"></span>
              <button class="icon-btn" type="button" data-action="log-nav" data-dir="-1" title="上一个" aria-label="上一个匹配">${iconMarkup('chevron-up')}</button>
              <button class="icon-btn" type="button" data-action="log-nav" data-dir="1" title="下一个" aria-label="下一个匹配">${iconMarkup('chevron-down')}</button>
            </div>
            <div class="log-filters" id="logFilters" role="group" aria-label="按操作类型筛选">
              ${LOG_FILTERS.map(filter => `<button type="button" class="log-filter${filter.key === 'all' ? ' active' : ''}" data-action="set-log-filter" data-filter="${filter.key}">${filter.label}<em data-count="${filter.key}"></em></button>`).join('')}
            </div>
            <div class="log-content" id="logContent">加载中...</div>
          </div>
        </section></div>`;
        logActiveFilter = 'all';
        showModal('操作日志', content, { wide: true });
        const targetFile = options.dateFile && data.files.includes(options.dateFile) ? options.dateFile : data.files[0];
        const targetButton = [...document.querySelectorAll('.log-date-item')].find(button => button.dataset.file === targetFile);
        await viewLogFile(targetFile, targetButton);
        if (options.query) {
          const searchInput = document.getElementById('operationLogSearchInput');
          if (searchInput) {
            searchInput.value = options.query;
            searchLog(options.query, 'logContent', 'operationLogSearchCount');
          }
        }
      } catch (e) {
        showToast('请求失败: ' + e.message, 'error');
      }
    }

    const LOG_TASK_TYPES = {
      'move-audio': { label: '音频整理', seal: '移', color: '#2563a8', action: '撤回整理' },
      'remove-content': { label: '文档修改', seal: '删', color: '#6b4c8a', action: '恢复文档' },
      'before-restore': { label: '恢复前版本', seal: '存', color: '#8b7355', action: '恢复此版本' }
    };

    const LOG_FILTERS = [
      { key: 'all', label: '全部' },
      { key: 'move', label: '移动音频' },
      { key: 'delete', label: '删除段落' },
      { key: 'restore', label: '撤回/恢复' },
      { key: 'issue', label: '跳过/失败' }
    ];

    const LOG_STYLES = {
      '移动撤回音频':          { color: '#2563a8', soft: 'rgba(37,99,168,0.1)', seal: '移', kind: 'move' },
      '移动撤回音频-跳过':     { color: '#9a7209', soft: 'rgba(154,114,9,0.12)', seal: '跳', kind: 'move', issue: true },
      '移动撤回音频-失败':     { color: '#c0392b', soft: 'rgba(192,57,43,0.1)', seal: '败', kind: 'move', issue: true },
      '撤回音频整理':          { color: '#27713a', soft: 'rgba(39,113,58,0.1)', seal: '撤', kind: 'restore' },
      '删除返场故事内容':      { color: '#6b4c8a', soft: 'rgba(107,76,138,0.1)', seal: '删', kind: 'delete' },
      '删除返场故事内容-跳过': { color: '#9a7209', soft: 'rgba(154,114,9,0.12)', seal: '跳', kind: 'delete', issue: true },
      '删除返场故事内容-失败': { color: '#c0392b', soft: 'rgba(192,57,43,0.1)', seal: '败', kind: 'delete', issue: true },
      '恢复文档备份':          { color: '#27713a', soft: 'rgba(39,113,58,0.1)', seal: '恢', kind: 'restore' },
    };
    const LOG_DEFAULT_STYLE = { color: '#8b7355', soft: 'rgba(139,115,85,0.12)', seal: '记', kind: 'other' };
    let logActiveFilter = 'all';

    function setLogFilter(filter) {
      logActiveFilter = filter;
      document.querySelectorAll('#logFilters .log-filter').forEach(button => button.classList.toggle('active', button.dataset.filter === filter));
      const timeline = document.querySelector('#logContent .log-timeline');
      if (!timeline) return;
      timeline.dataset.filter = filter;
      const visible = [...timeline.querySelectorAll('.log-entry')].some(entry => entry.offsetParent !== null);
      timeline.querySelector('.log-filter-empty').hidden = visible;
      const keyword = document.getElementById('operationLogSearchInput')?.value || '';
      if (keyword.trim()) searchLog(keyword, 'logContent', 'operationLogSearchCount');
    }

    function updateLogFilterCounts() {
      const timeline = document.querySelector('#logContent .log-timeline');
      const entries = timeline ? [...timeline.querySelectorAll('.log-entry')] : [];
      const counts = {
        all: entries.length,
        move: entries.filter(entry => entry.dataset.kind === 'move').length,
        delete: entries.filter(entry => entry.dataset.kind === 'delete').length,
        restore: entries.filter(entry => entry.dataset.kind === 'restore').length,
        issue: entries.filter(entry => entry.hasAttribute('data-issue')).length
      };
      document.querySelectorAll('#logFilters [data-count]').forEach(el => { el.textContent = counts[el.dataset.count] ?? 0; });
    }

    function formatLogContent(raw) {
      const lines = raw.split('\n');
      const entries = [];
      for (const line of lines) {
        if (!line.trim()) continue;
        const m = line.match(/^\[(\d{2}:\d{2}:\d{2})\]\s*\[([^\]]+)\]\s*([\s\S]*)$/);
        if (m) {
          entries.push({ time: m[1], action: m[2], details: [m[3]] });
        } else if (entries.length > 0) {
          entries[entries.length - 1].details.push(line);
        } else {
          entries.push({ time: '', action: '', details: [line] });
        }
      }
      const renderFile = (line) => {
        const trimmed = line.replace(/^\s+/, '');
        if (!trimmed.includes('→')) return `<div class="log-file">${escapeHtml(trimmed)}</div>`;
        const parts = trimmed.split('→');
        return `<div class="log-file"><span>${escapeHtml(parts[0].trim())} <span class="log-file-arrow">→</span> ${escapeHtml(parts.slice(1).join('→').trim())}</span></div>`;
      };
      const html = entries.slice().reverse().map(e => {
        if (!e.time) return `<div class="log-plain">${escapeHtml(e.details.join('\n'))}</div>`;
        const s = LOG_STYLES[e.action] || LOG_DEFAULT_STYLE;
        const files = e.details.slice(1).filter(d => d.trim());
        const fileHtml = files.map(line => renderFile(line)).join('');
        const fileBlock = files.length === 0 ? ''
          : files.length <= 4 ? `<div class="log-file-list">${fileHtml}</div>`
          : `<details class="log-files"><summary>查看 ${files.length} 条明细</summary><div class="log-file-list">${fileHtml}</div></details>`;
        return `<div class="log-entry" data-kind="${s.kind}"${s.issue ? ' data-issue' : ''} style="--log-color:${s.color};--log-soft:${s.soft}">
          <span class="log-entry-time">${escapeHtml(e.time)}</span>
          <div class="log-entry-card">
            <div class="log-entry-head"><span class="log-entry-tag"><i aria-hidden="true">${s.seal}</i>${escapeHtml(e.action)}</span></div>
            ${e.details[0] && e.details[0].trim() ? `<div class="log-entry-summary">${escapeHtml(e.details[0])}</div>` : ''}
            ${fileBlock}
          </div>
        </div>`;
      }).join('');
      return `<div class="log-timeline" data-filter="all">${html}<p class="log-filter-empty log-empty" hidden><strong>没有符合条件的记录</strong>换一个类型或日期试试。</p></div>`;
    }

    let logLoadId = 0;

    async function viewLogFile(filename, el) {
      const loadId = ++logLoadId;
      if (el) {
        el.parentElement.querySelectorAll('.log-date-item').forEach(d => d.classList.remove('active'));
        el.classList.add('active');
      }
      const logDiv = document.getElementById('logContent');
      if (!logDiv) return;
      _logSearchMatches = [];
      _logSearchIdx = -1;
      _logSearchCountEl = document.getElementById('operationLogSearchCount');
      if (_logSearchCountEl) _logSearchCountEl.textContent = '';
      logDiv.innerHTML = '<div class="log-empty"><div class="loading"></div></div>';
      try {
        const root = currentRoot || document.getElementById('rootPath').value.trim();
        const resp = await fetch(`/api/logs/${encodeURIComponent(filename)}?root=${encodeURIComponent(root)}`);
        const data = await resp.json();
        if (loadId !== logLoadId) return;
        if (data.success) {
          if (!data.content) { logDiv.innerHTML = '<div class="log-empty"><strong>当天没有记录</strong>这份日志文件是空的。</div>'; updateLogFilterCounts(); return; }
          const truncatedNotice = data.truncated
            ? `<div class="result-item info result-notice"><div class="result-file">日志较大，仅显示最近 ${formatFileSize(data.loadedSize || data.limit)}</div><div class="result-detail">最多显示最近 ${data.lineLimit || 10000} 行；日志总大小 ${formatFileSize(data.totalSize)}，较早内容仍保留在原日志文件中。</div></div>`
            : '';
          logDiv.innerHTML = truncatedNotice + formatLogContent(data.content);
          logDiv.scrollTop = 0;
          updateLogFilterCounts();
          setLogFilter(logActiveFilter);
        } else {
          logDiv.innerHTML = '<span class="placeholder-error">读取失败: ' + escapeHtml(data.error) + '</span>';
        }
      } catch (e) {
        if (loadId !== logLoadId) return;
        logDiv.innerHTML = '<span class="placeholder-error">请求失败: ' + escapeHtml(e.message) + '</span>';
      }
    }

    // ===== 日志搜索 =====
    let _logSearchMatches = [];
    let _logSearchIdx = -1;
    let _logSearchCountEl = null;

    function searchLog(keyword, containerId, countId) {
      const container = containerId ? document.getElementById(containerId) : null;
      const countEl = countId ? document.getElementById(countId) : null;
      if (!container) return;
      _logSearchCountEl = countEl;
      // Clear previous highlights
      container.querySelectorAll('.log-highlight').forEach(el => {
        el.replaceWith(document.createTextNode(el.textContent || ''));
      });
      container.normalize();
      _logSearchMatches = [];
      _logSearchIdx = -1;
      if (countEl) countEl.textContent = '';
      if (!keyword || !keyword.trim()) return;
      // Walk text nodes and highlight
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
          const mark = document.createElement('span');
          mark.className = 'log-highlight';
          mark.textContent = text.substring(idx, idx + keyword.length);
          frag.appendChild(mark);
          lastIdx = idx + keyword.length;
          idx = lower.indexOf(kw, lastIdx);
        }
        if (lastIdx < text.length) frag.appendChild(document.createTextNode(text.substring(lastIdx)));
        node.parentNode.replaceChild(frag, node);
      });
      container.querySelectorAll('.log-highlight').forEach(mark => mark.closest('details')?.setAttribute('open', ''));
      _logSearchMatches = Array.from(container.querySelectorAll('.log-highlight')).filter(mark => mark.offsetParent !== null);
      if (countEl) countEl.textContent = _logSearchMatches.length > 0 ? `共 ${_logSearchMatches.length} 次出现 | 1 / ${_logSearchMatches.length}` : '无匹配';
      if (_logSearchMatches.length > 0) { _logSearchIdx = 0; scrollToLogMatch(0); }
    }

    function logSearchNav(dir) {
      if (_logSearchMatches.length === 0) return;
      _logSearchIdx = (_logSearchIdx + dir + _logSearchMatches.length) % _logSearchMatches.length;
      scrollToLogMatch(_logSearchIdx);
    }

    function scrollToLogMatch(idx) {
      if (!_logSearchMatches[idx] || !_logSearchMatches[idx].isConnected) return;
      _logSearchMatches.forEach((el, i) => {
        el.classList.toggle('active', i === idx);
      });
      _logSearchMatches[idx].scrollIntoView({ behavior: 'smooth', block: 'center' });
      if (_logSearchCountEl && _logSearchCountEl.isConnected) {
        _logSearchCountEl.textContent = `共 ${_logSearchMatches.length} 次出现 | ${idx + 1} / ${_logSearchMatches.length}`;
      }
    }

    // ===== Resize Handle =====
    (function() {
      const handle = document.getElementById('resizeHandle');
      const sidebar = document.querySelector('.sidebar');
      const widthKey = 'fileManager_sidebarWidth';
      let isResizing = false;
      const savedWidth = Number(localStorage.getItem(widthKey));
      if (savedWidth >= 200 && savedWidth <= 600) sidebar.style.width = savedWidth + 'px';
      handle.title = '拖动调整宽度，双击恢复默认';

      handle.addEventListener('mousedown', (e) => {
        isResizing = true;
        handle.classList.add('dragging');
        document.body.style.cursor = 'col-resize';
        document.body.style.userSelect = 'none';
      });

      handle.addEventListener('dblclick', () => {
        sidebar.style.width = '';
        localStorage.removeItem(widthKey);
      });

      document.addEventListener('mousemove', (e) => {
        if (!isResizing) return;
        const newWidth = Math.max(200, Math.min(600, e.clientX));
        sidebar.style.width = newWidth + 'px';
      });

      document.addEventListener('mouseup', () => {
        if (!isResizing) return;
        isResizing = false;
        handle.classList.remove('dragging');
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        localStorage.setItem(widthKey, String(parseInt(sidebar.style.width, 10) || ''));
      });
    })();

    // ===== Scroll Float Buttons =====
    (function() {
      const area = document.getElementById('previewArea');
      const topBtn = document.getElementById('scrollFloatTop');
      const bottomBtn = document.getElementById('scrollFloatBottom');

      area.addEventListener('scroll', () => {
        const st = area.scrollTop;
        const sh = area.scrollHeight;
        const ch = area.clientHeight;
        const canScroll = sh > ch + 50;

        topBtn.classList.toggle('visible', canScroll && st > 150);
        bottomBtn.classList.toggle('visible', canScroll && (sh - st - ch) > 150);
      });
    })();

    // ===== Keyboard Shortcuts =====
    document.addEventListener('keydown', (e) => {
      // Esc: close motto overlay / modal / confirm dialog
      if (e.key === 'Escape') {
        const globalSearchOverlay = document.getElementById('globalSearchOverlay');
        if (globalSearchOverlay && globalSearchOverlay.classList.contains('show')) {
          closeGlobalSearch();
          return;
        }
        const mottoOverlay = document.getElementById('mottoOverlay');
        if (mottoOverlay && mottoOverlay.classList.contains('show')) {
          closeMottoOverlay();
          return;
        }
        const confirmOverlay = document.getElementById('confirmOverlay');
        if (confirmOverlay && confirmOverlay.classList.contains('show')) {
          document.getElementById('confirmCancel').click();
          return;
        }
        const modalOverlay = document.getElementById('modalOverlay');
        if (modalOverlay && modalOverlay.classList.contains('show')) {
          closeModal();
          return;
        }
        const drawerOverlay = document.getElementById('chronologyDrawerOverlay');
        if (drawerOverlay && drawerOverlay.classList.contains('show')) {
          closeChronologyDrawer();
          return;
        }
      }
      // Ctrl+K: global search; /: focus tree filter
      const typing = e.target && e.target.closest && e.target.closest('input, textarea, select, [contenteditable="true"]');
      const overlayOpen = document.querySelector('.modal-overlay.show, .motto-overlay.show, .chronology-drawer-overlay.show, .global-search-overlay.show');
      if (!overlayOpen && (e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === 'k') {
        e.preventDefault();
        openGlobalSearch();
        return;
      }
      if (!overlayOpen && e.key === '/' && !typing) {
        e.preventDefault();
        const filterInput = document.getElementById('treeFilterInput');
        filterInput.focus();
        filterInput.select();
        return;
      }
      // Ctrl+F: focus Word search input if Word preview is visible
      if ((e.ctrlKey || e.metaKey) && e.key === 'f') {
        const wordSearch = document.getElementById('wordSearchInput');
        if (wordSearch && wordSearch.offsetParent !== null) {
          e.preventDefault();
          wordSearch.focus();
          wordSearch.select();
        }
      }
    });

    // ===== Shared Motto Plaque =====
    const MOTTO_WORDS = ['人心', '格局', '知行', '担当', '远见', '定力', '取舍', '敬畏'];
    const MOTTO_SPARK_COLORS = ['#f1d79e', '#d4a017', '#e6a34a', '#c95a3e', '#f7ead0'];
    let mottoReturnFocus = null;
    let mottoEffectGeneration = 0;

    function createMottoPlaque(variant = 'default') {
      const plaque = document.createElement('button');
      plaque.type = 'button';
      plaque.className = `motto-plaque${variant === 'compact' ? ' compact' : ''}`;
      plaque.title = '知行合一';
      plaque.setAttribute('aria-label', '知行合一，点击显示主题词');

      for (const cornerName of ['top-left', 'top-right', 'bottom-left', 'bottom-right']) {
        const corner = document.createElement('span');
        corner.className = `motto-plaque-corner ${cornerName}`;
        corner.setAttribute('aria-hidden', 'true');
        plaque.appendChild(corner);
      }
      for (const crestPosition of ['top', 'bottom']) {
        const crest = document.createElement('span');
        crest.className = `motto-plaque-crest ${crestPosition}`;
        crest.setAttribute('aria-hidden', 'true');
        plaque.appendChild(crest);
      }

      const text = document.createElement('span');
      text.className = 'motto-plaque-text';
      for (const character of '知行合一') {
        const characterElement = document.createElement('span');
        characterElement.className = 'motto-plaque-character';
        characterElement.textContent = character;
        text.appendChild(characterElement);
      }
      plaque.appendChild(text);
      plaque.addEventListener('click', (event) => {
        event.stopPropagation();
        launchMottoEffect(plaque);
      });
      return plaque;
    }

    function mountMottoPlaques() {
      const welcomeMount = document.getElementById('welcomeMottoMount');
      const overlayMount = document.getElementById('overlayMottoMount');
      if (welcomeMount) welcomeMount.replaceChildren(createMottoPlaque('compact'));
      if (overlayMount) overlayMount.replaceChildren(createMottoPlaque());
    }

    function emitMottoSparks(originX, originY, options = {}) {
      const {
        count = 10,
        minDistance = 14,
        maxDistance = 46,
        delay = 0,
        generation = mottoEffectGeneration,
        reducedMotion = false
      } = options;
      if (reducedMotion) return;

      const createBurst = () => {
        if (generation !== mottoEffectGeneration) return;
        for (let i = 0; i < count; i++) {
          const spark = document.createElement('span');
          const angle = (Math.PI * 2 / count) * i + (Math.random() - 0.5) * 0.58;
          const distance = minDistance + Math.random() * Math.max(0, maxDistance - minDistance);
          const size = 2 + Math.random() * 3;
          const color = MOTTO_SPARK_COLORS[Math.floor(Math.random() * MOTTO_SPARK_COLORS.length)];
          spark.className = 'motto-spark';
          spark.style.left = `${originX}px`;
          spark.style.top = `${originY}px`;
          spark.style.width = `${size}px`;
          spark.style.height = `${size * 3.2}px`;
          spark.style.animationDuration = `${0.62 + Math.random() * 0.34}s`;
          spark.style.setProperty('--spark-angle', `${angle * 180 / Math.PI + 90}deg`);
          spark.style.setProperty('--tx', `${Math.cos(angle) * distance}px`);
          spark.style.setProperty('--ty', `${Math.sin(angle) * distance}px`);
          spark.style.background = color;
          spark.style.boxShadow = `0 0 5px ${color}, 0 0 11px ${color}`;
          document.body.appendChild(spark);
          setTimeout(() => spark.remove(), 1050);
        }
      };

      if (delay > 0) setTimeout(createBurst, delay);
      else createBurst();
    }

    function emitMottoSparkTrail(originX, originY, targetX, targetY, options = {}) {
      const {
        delay = 0,
        duration = 760,
        generation = mottoEffectGeneration,
        reducedMotion = false
      } = options;
      if (reducedMotion) return;

      const steps = 5;
      for (let step = 1; step <= steps; step++) {
        const progress = step / steps;
        const easedProgress = 1 - Math.pow(1 - progress, 2.6);
        const isFinalBurst = step === steps;
        emitMottoSparks(
          originX + (targetX - originX) * easedProgress,
          originY + (targetY - originY) * easedProgress,
          {
            count: isFinalBurst ? 11 : 4,
            minDistance: isFinalBurst ? 18 : 7,
            maxDistance: isFinalBurst ? 56 : 27,
            delay: delay + Math.round(progress * duration),
            generation,
            reducedMotion
          }
        );
      }
    }

    function launchMottoEffect(plaque) {
      const rect = plaque.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const generation = ++mottoEffectGeneration;
      const onCanvas = plaque.classList.contains('compact');

      emitMottoSparks(cx, cy, {
        count: 36,
        minDistance: 66,
        maxDistance: 180,
        generation,
        reducedMotion
      });

      const wordPool = [...MOTTO_WORDS];
      for (let i = wordPool.length - 1; i > 0; i--) {
        const swapIndex = Math.floor(Math.random() * (i + 1));
        [wordPool[i], wordPool[swapIndex]] = [wordPool[swapIndex], wordPool[i]];
      }

      wordPool.slice(0, 4).forEach((word, index) => {
        const angle = -Math.PI * 0.9 + index * (Math.PI * 0.6) + (Math.random() - 0.5) * 0.28;
        const distance = reducedMotion ? 62 : 150 + Math.random() * 72;
        const targetX = Math.max(48, Math.min(window.innerWidth - 48, cx + Math.cos(angle) * distance));
        const targetY = Math.max(30, Math.min(window.innerHeight - 30, cy + Math.sin(angle) * distance));
        const delayMs = reducedMotion ? 0 : index * 100;
        const wordElement = document.createElement('span');
        wordElement.className = `motto-effect-word${onCanvas ? ' on-canvas' : ''}`;
        wordElement.textContent = word;
        wordElement.style.left = `${cx}px`;
        wordElement.style.top = `${cy}px`;
        wordElement.style.setProperty('--tx', `${targetX - cx}px`);
        wordElement.style.setProperty('--ty', `${targetY - cy}px`);
        wordElement.style.setProperty('--rotation', `${-8 + Math.random() * 16}deg`);
        wordElement.style.setProperty('--delay', `${delayMs / 1000}s`);
        document.body.appendChild(wordElement);
        setTimeout(() => wordElement.remove(), reducedMotion ? 1200 : 2850);

        emitMottoSparkTrail(cx, cy, targetX, targetY, {
          delay: delayMs + 220,
          duration: 1400,
          generation,
          reducedMotion
        });
      });
    }

    function openMottoOverlay() {
      const overlay = document.getElementById('mottoOverlay');
      if (!overlay) return;
      mottoReturnFocus = document.activeElement;
      overlay.classList.add('show');
      overlay.setAttribute('aria-hidden', 'false');
      document.getElementById('brandMottoButton')?.setAttribute('aria-expanded', 'true');
      requestAnimationFrame(() => overlay.querySelector('.motto-plaque')?.focus());
    }

    function closeMottoOverlay(event) {
      if (event && event.target.closest('.motto-plaque')) return;
      const overlay = document.getElementById('mottoOverlay');
      if (!overlay || !overlay.classList.contains('show')) return;
      overlay.classList.remove('show');
      mottoEffectGeneration++;
      overlay.setAttribute('aria-hidden', 'true');
      document.getElementById('brandMottoButton')?.setAttribute('aria-expanded', 'false');
      document.querySelectorAll('.motto-spark, .motto-effect-word').forEach((element) => element.remove());
      if (mottoReturnFocus && typeof mottoReturnFocus.focus === 'function') mottoReturnFocus.focus();
      mottoReturnFocus = null;
    }

    // ===== 全局搜索命令面板 =====
    const globalSearchState = {
      open: false,
      query: '',
      results: [],
      activeIndex: -1,
      returnFocus: null,
      timer: 0,
      loading: false,
      requestId: 0
    };

    function globalSearchFlatItems() {
      const flat = [];
      for (const group of globalSearchState.results || []) {
        for (const item of group.items) flat.push(item);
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
      const query = globalSearchState.query.trim();
      if (!query) {
        globalSearchState.loading = false;
        globalSearchState.results = [];
        globalSearchState.activeIndex = -1;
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
        const lower = name.toLowerCase();
        if (!terms.every(term => lower.includes(term))) continue;
        const isDirectory = label.dataset.type === 'directory';
        const parentPath = (label.dataset.fullPath || '').replace(/[\\/][^\\/]*$/, '');
        items.push({
          type: isDirectory ? 'directory' : 'file',
          name,
          fullPath: label.dataset.fullPath || '',
          meta: isDirectory ? '文件夹' : (parentPath.split(/[\\/]/).pop() || '文件')
        });
        if (items.length >= 8) break;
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
        if (items.length >= 8) break;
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
          if (items.length >= 10) break;
        }
        if (items.length >= 10) break;
      }
      return items;
    }

    async function runGlobalSearch() {
      const query = globalSearchState.query.trim();
      if (!query || !globalSearchState.open) return;
      const requestId = ++globalSearchState.requestId;
      const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
      const root = currentRoot || document.getElementById('rootPath').value.trim();
      try { await ensureChronologyData(); } catch (e) {}
      await loadChronologyEpisodes();
      if (requestId !== globalSearchState.requestId || !globalSearchState.open) return;
      const groups = [];
      const treeItems = searchTreeItems(terms);
      if (treeItems.length) groups.push({ key: 'files', label: '文件与文件夹', items: treeItems });
      const episodeItems = searchEpisodeItems(terms);
      if (episodeItems.length) groups.push({ key: 'episodes', label: '本地剧集', items: episodeItems });
      const chronologyItems = searchChronologyItems(terms);
      if (chronologyItems.length) groups.push({ key: 'chronology', label: '纪年与大事', items: chronologyItems });
      if (root) {
        try {
          const response = await fetch(`/api/logs-search?root=${encodeURIComponent(root)}&q=${encodeURIComponent(query)}&limit=8`);
          const payload = await response.json();
          if (requestId !== globalSearchState.requestId || !globalSearchState.open) return;
          if (payload && payload.success && Array.isArray(payload.data) && payload.data.length) {
            groups.push({
              key: 'logs',
              label: '操作日志',
              items: payload.data.map(entry => ({
                type: 'log',
                name: `${entry.date}${entry.time ? ` ${entry.time}` : ''}${entry.action ? ` · ${entry.action}` : ''}`,
                meta: entry.text || '',
                file: entry.file,
                date: entry.date
              }))
            });
          }
        } catch (e) {}
      }
      if (requestId !== globalSearchState.requestId || !globalSearchState.open) return;
      globalSearchState.loading = false;
      globalSearchState.results = groups;
      globalSearchState.activeIndex = groups.length ? 0 : -1;
      renderGlobalSearchResults();
    }

    function renderGlobalSearchResults() {
      const container = document.getElementById('globalSearchResults');
      const summary = document.getElementById('globalSearchSummary');
      if (!container) return;
      const query = globalSearchState.query.trim();
      if (!query) {
        container.innerHTML = `<div class="global-search-empty">${iconMarkup('search')}<span>输入关键词，搜索文件、剧集、纪年大事与操作日志</span></div>`;
        if (summary) summary.textContent = '';
        return;
      }
      if (globalSearchState.loading) {
        container.innerHTML = '<div class="global-search-empty"><div class="loading"></div><span>正在搜索...</span></div>';
        if (summary) summary.textContent = '';
        return;
      }
      const groups = globalSearchState.results || [];
      if (!groups.length) {
        container.innerHTML = `<div class="global-search-empty">${iconMarkup('search')}<span>没有找到与“${escapeHtml(query)}”相关的内容</span></div>`;
        if (summary) summary.textContent = '';
        return;
      }
      const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
      let flatIndex = -1;
      const html = groups.map(group => {
        const items = group.items.map((item, itemIndex) => {
          flatIndex++;
          const active = flatIndex === globalSearchState.activeIndex;
          const icon = item.type === 'year' ? 'calendar' : item.type === 'log' ? 'log' : 'book';
          return `<button type="button" class="global-search-item${active ? ' active' : ''}" role="option" aria-selected="${active ? 'true' : 'false'}" data-action="global-search-pick" data-flat-index="${flatIndex}" data-group="${group.key}" data-item-index="${itemIndex}">
            <span class="global-search-item-icon" aria-hidden="true">${iconMarkup(icon)}</span>
            <span class="global-search-item-body"><span class="global-search-item-name">${highlightChronologyText(item.name, terms)}</span><span class="global-search-item-meta">${highlightChronologyText(item.meta || '', terms)}</span></span>
            <span class="global-search-item-kind">${escapeHtml(group.label)}</span>
          </button>`;
        }).join('');
        return `<div class="global-search-group" role="group" aria-label="${escapeHtml(group.label)}"><div class="global-search-group-title">${escapeHtml(group.label)}<span>${group.items.length}</span></div>${items}</div>`;
      }).join('');
      container.innerHTML = html;
      if (summary) summary.textContent = `共 ${flatIndex + 1} 条结果`;
      const activeItem = container.querySelector('.global-search-item.active');
      if (activeItem) activeItem.scrollIntoView({ block: 'nearest' });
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

    function executeGlobalSearchItem(item) {
      const query = globalSearchState.query.trim();
      closeGlobalSearch({ restoreFocus: false });
      if (item.type === 'file') {
        previewFile(item.fullPath, item.name);
      } else if (item.type === 'directory') {
        jumpToTreeItem(item.name);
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

    // ===== 事件委托 =====
    const ACTIONS = {
      'open-motto': () => openMottoOverlay(),
      'open-global-search': () => openGlobalSearch(),
      'global-search-backdrop': (el, e) => { if (e.target === el) closeGlobalSearch(); },
      'global-search-clear': () => {
        const input = document.getElementById('globalSearchInput');
        if (input) { input.value = ''; input.focus(); }
        handleGlobalSearchInput('');
      },
      'global-search-pick': el => pickGlobalSearchResult(Number(el.dataset.flatIndex)),
      'close-motto': (el, e) => closeMottoOverlay(e),
      'show-dashboard': () => showDashboard(),
      'show-chronology': () => { if (currentContentView === 'chronology') leaveChronology(); else showChronology(); },
      'chronology-back': () => leaveChronology(),
      'chronology-jump': el => jumpToChronologyEra(Number(el.dataset.eraIndex)),
      'chronology-toggle-era': el => toggleChronologyEra(Number(el.dataset.eraIndex)),
      'chronology-set-view': el => setChronologyView(el.dataset.view),
      'chronology-expand-all': () => setAllChronologyEras(true),
      'chronology-collapse-all': () => setAllChronologyEras(false),
      'chronology-search-clear': () => { clearChronologySearch({ render: true }); document.getElementById('chronologySearchInput')?.focus(); },
      'chronology-open-year': el => openChronologyDrawer(Number(el.dataset.eraIndex), Number(el.dataset.year), el),
      'chronology-drawer-backdrop': (el, e) => { if (e.target === el) closeChronologyDrawer(); },
      'chronology-drawer-close': () => closeChronologyDrawer(),
      'chronology-drawer-step': el => chronologyDrawerStep(Number(el.dataset.dir)),
      'chronology-copy-year': () => {
        if (!chronologyState.drawer) return;
        copyText(formatChronologyYearText(chronologyState.drawer.eraIndex, chronologyState.drawer.year), '年份信息已复制');
      },
      'chronology-open-episode': el => openChronologyEpisode(el.dataset),
      'chronology-locate-episode': el => locateChronologyEpisode(el.dataset.folder),
      'chronology-export-md': () => exportChronology('md'),
      'chronology-export-csv': () => exportChronology('csv'),
      'chronology-set-status': el => setChronologyStatusFromDrawer(el.dataset.status),
      'chronology-link-episode': () => linkChronologyEpisodeFromDrawer(),
      'chronology-reset-episode-map': el => resetChronologyEpisodeFromDrawer(el.dataset.folder),
      'chronology-print': () => printChronology(),
      'chronology-print-year': () => printChronologyYear(),
      'refresh-view': () => refreshCurrentView(),
      'root-settings': () => showRootSettings(),
      'view-logs': () => viewLogs(),
      'show-guide': () => showGuide(),
      'collapse-tree': () => collapseTree(),
      'move-revoked': () => moveRevokedFiles(),
      'process-documents': () => processRevokedDocuments(),
      'close-modal': (el, e) => { if (el.id === 'modalOverlay') closeModal(e); else closeModal(); },
      'preview-scroll-top': () => document.getElementById('previewArea').scrollTo({ top: 0, behavior: 'smooth' }),
      'preview-scroll-bottom': () => { const el = document.getElementById('previewArea'); el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' }); },
      'retry-preview': () => { if (lastPreviewRequest) previewFile(lastPreviewRequest.fullPath, lastPreviewRequest.fileName, { fromDocumentList: lastPreviewRequest.fromDocumentList }); },
      'apply-root-settings': () => applyRootSettings(),
      'excel-view': el => switchExcelView(el.dataset.view),
      'switch-sheet': el => switchSheet(el, Number(el.dataset.index), el.dataset.parent),
      'word-view': el => switchWordView(el.dataset.view),
      'word-search': () => searchWord(document.getElementById('wordSearchInput')?.value || ''),
      'word-nav': el => wordSearchNav(Number(el.dataset.dir)),
      'word-clear': () => { clearWordSearch(true); document.getElementById('wordSearchInput')?.focus(); },
      'log-nav': el => logSearchNav(Number(el.dataset.dir)),
      'cancel-dashboard': () => cancelDashboardScan(),
      'switch-module': el => switchDashboardModule(el.dataset.module),
      'copy-path': () => copyText(currentPreviewPath, '文件路径已复制'),
      'copy-issues': el => copyIssueDetails(el),
      'cancel-scan': () => cancelActiveScan(),
      'select-all-audio': () => setSelection('audio-select', true, updateAudioSelection),
      'clear-all-audio': () => setSelection('audio-select', false, updateAudioSelection),
      'select-all-doc': () => setSelection('document-select', true, updateDocumentSelection),
      'clear-all-doc': () => setSelection('document-select', false, updateDocumentSelection),
      'execute-audio': () => executeSelectedAudio(),
      'execute-documents': () => executeSelectedDocuments(),
      'preview-doc': el => previewDocumentCandidate(Number(el.dataset.index)),
      'restore-task': el => restoreTask(el.dataset.taskId, el.dataset.taskType),
      'view-log-file': el => viewLogFile(el.dataset.file, el),
      'set-log-filter': el => setLogFilter(el.dataset.filter),
      'tree-jump': () => jumpToTreeItem(document.getElementById('treeJumpInput')?.value || ''),
      'toggle-tree-sort': () => toggleTreeSort(),
      'back-to-doc-list': () => {
        if (!documentListReturn) return;
        const checked = document.querySelector('.document-select')
          ? new Set(selectedIndexes('.document-select'))
          : documentListReturn.checkedIndexes;
        documentListReturn.checkedIndexes = checked;
        renderDocumentSelectionModal(checked);
      },
      'preview-prev': () => navigatePreview(-1),
      'preview-next': () => navigatePreview(1),
      'audio-play-track': el => playAudioPlaylistTrack(Number(el.dataset.index))
    };

    document.addEventListener('click', (e) => {
      const trigger = e.target.closest ? e.target.closest('[data-action]') : null;
      if (!trigger) return;
      const handler = ACTIONS[trigger.dataset.action];
      if (!handler) return;
      handler(trigger, e);
    });

    document.addEventListener('change', (e) => {
      if (e.target.classList.contains('audio-select')) updateAudioSelection();
      else if (e.target.classList.contains('document-select')) updateDocumentSelection();
    });

    document.addEventListener('input', (e) => {
      if (e.target.id === 'previewLogSearchInput') searchLog(e.target.value, 'logPreviewContent', 'previewLogSearchCount');
      else if (e.target.id === 'operationLogSearchInput') searchLog(e.target.value, 'logContent', 'operationLogSearchCount');
      else if (e.target.id === 'wordSearchInput') updateWordSearchClearButton();
      else if (e.target.id === 'chronologySearchInput') handleChronologySearchInput(e.target.value);
      else if (e.target.id === 'chronologyNoteInput') scheduleChronologyNoteSave(e.target.value);
      else if (e.target.id === 'globalSearchInput') handleGlobalSearchInput(e.target.value);
    });

    document.addEventListener('search', (e) => {
      if (e.target && e.target.id === 'chronologySearchInput') handleChronologySearchInput(e.target.value);
      else if (e.target && e.target.id === 'globalSearchInput') handleGlobalSearchInput(e.target.value);
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') {
        const openConfirm = document.querySelector('#confirmOverlay.show #confirmModal');
        if (openConfirm) { trapFocus(openConfirm, e); return; }
        const openModal = document.querySelector('#modalOverlay.show #modal');
        if (openModal) { trapFocus(openModal, e); return; }
        const openGlobalSearch = document.querySelector('#globalSearchOverlay.show #globalSearchPanel');
        if (openGlobalSearch) { trapFocus(openGlobalSearch, e); return; }
        const openDrawer = document.querySelector('#chronologyDrawerOverlay.show #chronologyDrawer');
        if (openDrawer) { trapFocus(openDrawer, e); return; }
      }
      if (e.target && e.target.id === 'globalSearchInput') {
        if (e.key === 'ArrowDown') { e.preventDefault(); moveGlobalSearchActive(1); return; }
        if (e.key === 'ArrowUp') { e.preventDefault(); moveGlobalSearchActive(-1); return; }
        if (e.key === 'Enter') { e.preventDefault(); pickGlobalSearchActive(); return; }
      }
      if (e.key === 'Enter' && e.target.id === 'treeJumpInput') {
        e.preventDefault();
        jumpToTreeItem(e.target.value);
        return;
      }
      if (e.key === 'Enter' && e.target.id === 'wordSearchInput') {
        e.preventDefault();
        searchWord(e.target.value);
        return;
      }
      if (e.key === 'Enter' && e.target.id === 'chronologySearchInput') {
        e.preventDefault();
        clearTimeout(chronologySearchTimer);
        renderChronologyTimeline();
        openFirstChronologyMatch();
        return;
      }
      if (e.key === 'Escape' && e.target && e.target.id === 'chronologySearchInput') {
        if (chronologyState.query || e.target.value) {
          e.preventDefault();
          clearChronologySearch({ render: true });
        }
        return;
      }
      if (e.key === 'Enter' && e.target.id === 'operationLogSearchInput') {
        e.preventDefault();
        logSearchNav(e.shiftKey ? -1 : 1);
        return;
      }
      if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && e.target.closest && e.target.closest('.dashboard-modules')) {
        dashboardTabKey(e);
      }
    });

    // ===== Init =====
    (function() {
      mountMottoPlaques();
      const savedRoot = localStorage.getItem('fileManager_root');
      if (savedRoot) document.getElementById('rootPath').value = savedRoot;
      loadTree({ fallbackOnInvalid: Boolean(savedRoot) });
    })();
