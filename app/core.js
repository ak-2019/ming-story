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
    let modalFocusFrame = 0;
    let wordScrollListeners = [];

    function clearWordPreviewListeners() {
      wordScrollListeners.forEach(({ element, handler }) => element.removeEventListener('scroll', handler));
      wordScrollListeners = [];
    }

    function stopAudioPreview() {
      const player = document.getElementById('audioPlayer');
      const audioPath = audioPreviewPath || currentPreviewPath;
      if (player && audioPath && Number.isFinite(player.currentTime) && player.currentTime > 0 && !player.ended) {
        setAudioPosition(audioPath, player.currentTime);
      }
      if (typeof audioStopCurrentAudio === 'function') {
        audioStopCurrentAudio();
        audioStopCurrentAudio = null;
      }
      audioApplyRate = null;
      audioPreviewPath = '';
      if (!player) return;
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
            <span>所有批量操作（移动、查找、删除）的执行结果会自动记录到“操作日志”文件夹中，按日期分文件存储。点击右上角“更多”中的“操作日志”可查看历史操作记录。</span>
          </div>

          <div class="guide-card guide-card-info">
            <strong>统计概览</strong><br>
            <span>只读扫描当前管理目录；顶部三张卡片同时对比正常、备份、撤回三个模块，点击卡片查看该模块的剧集记录和音频构成。扫描过程中可以取消；无法读取的路径会单独提示，不会修改任何文件。</span>
          </div>

          <div class="guide-card guide-card-muted">
            <strong>文件预览</strong><br>
            <span>支持 Word（.docx，原样+阅读双视图）、Excel（原样+阅读双视图，可筛选）、PDF、ZIP（条目列表与文本预览）、音频（可倍速、播放列表、书签）、文本/日志和图片预览；预览标题右侧可复制文件完整路径，并可在同目录或待处理清单内切换上一个/下一个。Word 预览支持目录导航和 <kbd>Ctrl+F</kbd> 内容搜索定位。</span>
          </div>

          <div class="guide-card guide-card-info">
            <strong>搜索与纪年</strong><br>
            <span>顶部“搜索”或 <kbd>Ctrl+K</kbd> 打开全局搜索：支持文件与全文检索、类型筛选、搜索历史、最近打开和快捷命令。顶部“纪年”打开时间轴纪年：洪武元年至崇祯十六年，支持三档视图、年份详情抽屉、创作进度与备注、剧集关联、数据维护、创作素材包、导出与打印模板。</span>
          </div>

          <div class="guide-card guide-card-accent">
            <strong>整理工具与维护</strong><br>
            <span>工具栏提供批量重命名（查找替换、前后缀、集数补零，可撤回）和重复音频检测；侧栏可拖拽移动文件或文件夹，同样可撤回。顶部常用按钮为统计、纪年、搜索、刷新，其余功能收在右上角“更多”菜单中：“数据安全与维护”提供目录备份与校验、批量恢复、清理旧任务/旧备份与日志导出清理，“外观与诊断”可切换宣纸/护眼/夜间主题、字号与纪年打印模板，另有目录设置、操作日志与使用说明。</span>
          </div>

          <div class="guide-card guide-card-muted">
            <strong>快捷键</strong><br>
            <span>
              <kbd>Esc</kbd> 关闭最上层浮层 / 取消确认 &nbsp;&nbsp;
              <kbd>Ctrl+F</kbd> 聚焦 Word 搜索框 &nbsp;&nbsp;
              <kbd>?</kbd> 快捷键帮助<br>
              <kbd>Ctrl+K</kbd> 全局搜索 &nbsp;&nbsp; <kbd>/</kbd> 筛选左侧已加载的文件 &nbsp;&nbsp;
              <kbd>↑</kbd> <kbd>↓</kbd> 在目录树中移动 &nbsp;&nbsp;
              <kbd>←</kbd> <kbd>→</kbd> 折叠 / 展开文件夹 &nbsp;&nbsp;
              <kbd>Enter</kbd> 打开所选项<br>
              音频预览下：<kbd>Space</kbd> 播放/暂停 &nbsp;&nbsp; <kbd>←</kbd> <kbd>→</kbd> 快退/快进 5 秒 &nbsp;&nbsp; <kbd>[</kbd> <kbd>]</kbd> 降低/提高倍速<br>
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
      const isFreshOpen = !overlay.classList.contains('show');
      if (isFreshOpen) modalReturnFocus = document.activeElement;
      if (isFreshOpen || modal.dataset.modalTitle !== title) modal.scrollTop = 0;
      modal.dataset.modalTitle = title || '';
      modal.classList.toggle('modal-wide', wide);
      document.getElementById('modalTitle').textContent = title;
      document.getElementById('modalContent').innerHTML = content;
      overlay.classList.add('show');
      if (modalFocusFrame) cancelAnimationFrame(modalFocusFrame);
      modalFocusFrame = requestAnimationFrame(() => {
        modalFocusFrame = 0;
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
        if (modalFocusFrame) { cancelAnimationFrame(modalFocusFrame); modalFocusFrame = 0; }
        chronologyDataManagerOpen = false;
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
        let confirmFocusFrame = requestAnimationFrame(() => {
          confirmFocusFrame = 0;
          cancelBtn.focus();
        });

        function cleanup() {
          if (confirmFocusFrame) { cancelAnimationFrame(confirmFocusFrame); confirmFocusFrame = 0; }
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
      '.xls': ['X', 'var(--excel-badge)'],
      '.zip': ['ZIP', 'var(--text-badge)']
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

    function jumpToTreeItem(query, options = {}) {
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
      const scope = options.type === 'directory' ? labels.filter(label => label.dataset.type === 'directory') : labels;
      let target = null;
      if (options.fullPath) {
        const key = pathKey(options.fullPath);
        target = scope.find(label => pathKey(label.dataset.fullPath) === key) || null;
      }
      const episodeMatch = q.match(/^第?\s*(\d+)\s*集?$/);
      if (!target && episodeMatch) {
        const pattern = new RegExp(`第\\s*${episodeMatch[1]}\\s*集`);
        target = scope.find(label => pattern.test(label.dataset.name || ''));
      }
      if (!target) {
        const lower = q.toLowerCase();
        target = scope.find(label => (label.dataset.name || '').toLowerCase().includes(lower));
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
      label.draggable = depth > 0;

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
          if (children.classList.contains('open') && (node._loaded || node._loading)) {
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
      try { localStorage.setItem('fileManager_root', currentRoot); } catch (e) {}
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
      audioGlobalList = { root: '', items: [] };
      resetChronologyEpisodes();
      if (currentContentView === 'placeholder' && document.getElementById('welcomeRecentMount')) refreshWelcomeRecent();
      if (!rootChanged && currentContentView === 'chronology') {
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
            try { localStorage.removeItem('fileManager_root'); } catch (e) {}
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

      meta.textContent = query ? (hits ? `${hits} 项` : '无匹配') : '/';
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
        if (e.isComposing || e.keyCode === 229) return;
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
