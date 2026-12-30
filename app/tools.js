    // ===== 批量重命名、拖拽移动、重复音频与 PDF/ZIP 预览 =====
    let zipPreviewState = { root: '', path: '' };
    let zipPreviewRequestId = 0;
    let zipEntryRequestId = 0;
    let batchRenameState = { dirRel: '', dirFull: '', files: [], root: '', rootContextId: 0 };
    let batchRenameLoading = false;
    let treeDragState = null;

    function posixDirname(filePath) {
      const normalized = String(filePath || '').replace(/\\/g, '/');
      const index = normalized.lastIndexOf('/');
      return index > 0 ? normalized.slice(0, index) : '';
    }

    function relativeDirFromCurrentPreview() {
      if (currentContentView !== 'preview') return '';
      if (!currentRoot || !currentPreviewPath) return '';
      const rootNorm = String(currentRoot).replace(/\\/g, '/').replace(/\/+$/, '');
      const fileNorm = String(currentPreviewPath).replace(/\\/g, '/');
      if (!fileNorm.toLowerCase().startsWith(`${rootNorm.toLowerCase()}/`)) return '';
      const dir = posixDirname(fileNorm);
      return dir.length > rootNorm.length ? dir.slice(rootNorm.length + 1) : '';
    }

    function computeRenamedName(name, rules) {
      let result = String(name || '');
      if (rules.find) result = result.split(rules.find).join(rules.replace);
      if (rules.pad) {
        const width = Math.min(8, Math.max(2, Number(rules.padWidth) || 3));
        result = result.replace(/第\s*(\d+)\s*集/g, (match, digits) => `第${digits.padStart(width, '0')}集`);
      }
      const lastDot = result.lastIndexOf('.');
      const ext = lastDot > 0 ? result.slice(lastDot) : '';
      const base = lastDot > 0 ? result.slice(0, lastDot) : result;
      return `${rules.prefix || ''}${base}${rules.suffix || ''}${ext}`;
    }

    function renderBatchRenameRowsHtml() {
      if (!batchRenameState.files.length) return '<p class="chronology-drawer-empty">当前目录下没有可重命名的文件。</p>';
      return `<div class="rename-list">${batchRenameState.files.map((name, index) => `<label class="rename-row"><input type="checkbox" class="rename-file-check" data-index="${index}" checked><span class="rename-old-name">${escapeHtml(name)}</span><span class="rename-arrow">→</span><span class="rename-new-name" data-index="${index}">${escapeHtml(name)}</span></label>`).join('')}</div>`;
    }

    function renderBatchRenameModalHtml() {
      const dirLabel = batchRenameState.dirRel || '管理目录根目录';
      return `<div class="rename-modal">
        <p class="rename-dir">重命名目录：<code>${escapeHtml(dirLabel)}</code>（共 ${batchRenameState.files.length} 个文件）</p>
        <div class="rename-rules">
          <label>查找<input type="text" id="renameFind" placeholder="要查找的文字"></label>
          <label>替换为<input type="text" id="renameReplace" placeholder="替换后的文字"></label>
          <label>前缀<input type="text" id="renamePrefix" placeholder="文件名前添加"></label>
          <label>后缀<input type="text" id="renameSuffix" placeholder="扩展名前添加"></label>
          <label class="rename-pad-label"><input type="checkbox" id="renamePad" checked><span>集数补零</span><input type="number" id="renamePadWidth" min="2" max="8" value="3" aria-label="补零位数"></label>
        </div>
        ${renderBatchRenameRowsHtml()}
        <div class="rename-foot">
          <span id="renameSummary" class="rename-summary"></span>
          <button type="button" class="btn btn-primary" data-action="apply-batch-rename">应用重命名</button>
        </div>
      </div>`;
    }

    async function openBatchRenameModal() {
      if (!currentRoot) return showToast('目录尚未加载完成', 'info');
      if (batchRenameLoading) return;
      const dirRel = relativeDirFromCurrentPreview();
      const dirTop = dirRel.split('/')[0];
      if (dirTop === '备份文件夹' || dirTop === '操作日志' || dirTop === '撤回文件夹') return showToast('系统数据文件夹不支持批量重命名', 'info');
      const loadRoot = currentRoot;
      const loadRootContextId = rootContextId;
      const dirFull = dirRel ? `${String(loadRoot).replace(/\\/g, '/').replace(/\/+$/, '')}/${dirRel}` : loadRoot;
      batchRenameLoading = true;
      showModal('批量重命名', '<div class="preview-placeholder"><div class="loading"></div><span class="placeholder-text">正在读取目录文件...</span></div>', { wide: true });
      const loadingMarker = document.querySelector('#modalContent .preview-placeholder');
      const modalStillOpen = () => Boolean(loadingMarker && loadingMarker.isConnected && document.getElementById('modalOverlay').classList.contains('show'));
      try {
        const files = [];
        let offset = 0;
        let version = null;
        let hasMore = false;
        for (let page = 0; page < 20; page++) {
          const pageQuery = offset > 0 ? `&offset=${offset}&version=${version}` : '';
          const response = await fetch(`/api/tree?root=${encodeURIComponent(loadRoot)}&path=${encodeURIComponent(dirFull)}${pageQuery}`);
          const payload = await response.json();
          if (!modalStillOpen()) return;
          if (loadRootContextId !== rootContextId || loadRoot !== currentRoot) {
            showToast('管理目录已切换，已取消批量重命名', 'info');
            return;
          }
          if (!payload.success) throw new Error(payload.error || '目录读取失败');
          files.push(...(payload.data.children || []).filter(item => item.type === 'file').map(item => item.name));
          const pagination = payload.data.pagination;
          hasMore = Boolean(pagination && pagination.hasMore);
          if (!hasMore) break;
          offset = pagination.nextOffset;
          version = pagination.directoryMtimeMs;
        }
        if (!modalStillOpen()) return;
        batchRenameState = { dirRel, dirFull, files, root: loadRoot, rootContextId: loadRootContextId };
        showModal('批量重命名', renderBatchRenameModalHtml(), { wide: true });
        updateRenamePreview();
        if (hasMore) showToast('文件较多，仅加载前 10000 个文件', 'info');
      } catch (error) {
        if (!modalStillOpen()) return;
        showModal('批量重命名', `<div class="result-item error"><div class="result-file">读取目录失败</div><div class="result-detail">${escapeHtml(error.message)}</div></div>`, { wide: true });
      } finally {
        batchRenameLoading = false;
      }
    }

    function readRenameRules() {
      return {
        find: document.getElementById('renameFind')?.value || '',
        replace: document.getElementById('renameReplace')?.value || '',
        prefix: document.getElementById('renamePrefix')?.value || '',
        suffix: document.getElementById('renameSuffix')?.value || '',
        pad: Boolean(document.getElementById('renamePad')?.checked),
        padWidth: Number(document.getElementById('renamePadWidth')?.value) || 3
      };
    }

    function updateRenamePreview() {
      if (!batchRenameState.files.length) return;
      const rules = readRenameRules();
      let changed = 0;
      const seen = new Set();
      document.querySelectorAll('.rename-row').forEach(row => {
        const checkbox = row.querySelector('.rename-file-check');
        const index = Number(checkbox.dataset.index);
        const oldName = batchRenameState.files[index];
        const newName = checkbox.checked ? computeRenamedName(oldName, rules) : oldName;
        const span = row.querySelector('.rename-new-name');
        if (span) span.textContent = newName;
        const changedRow = checkbox.checked && newName !== oldName;
        row.classList.toggle('changed', changedRow);
        if (changedRow) {
          changed++;
          const key = newName.toLowerCase();
          row.classList.toggle('conflict', seen.has(key));
          seen.add(key);
        } else {
          row.classList.remove('conflict');
        }
      });
      const summary = document.getElementById('renameSummary');
      if (summary) summary.textContent = `已勾选变化 ${changed} 个文件${changed > 200 ? '（一次最多重命名 200 个）' : ''}`;
    }

    async function applyBatchRename() {
      if (batchRenameState.root !== currentRoot || batchRenameState.rootContextId !== rootContextId) {
        return showToast('管理目录已切换，请重新打开批量重命名', 'info');
      }
      const rules = readRenameRules();
      const items = [];
      const seen = new Set();
      let invalid = false;
      document.querySelectorAll('.rename-row').forEach(row => {
        const checkbox = row.querySelector('.rename-file-check');
        if (!checkbox || !checkbox.checked) return;
        const index = Number(checkbox.dataset.index);
        const from = batchRenameState.files[index];
        const to = computeRenamedName(from, rules);
        if (to === from) return;
        if (!to || /[<>:"/\\|?*\x00-\x1f]/.test(to)) {
          showToast(`目标文件名无效：${to}`, 'error');
          invalid = true;
          return;
        }
        if (seen.has(to.toLowerCase())) {
          showToast(`多个文件重命名为同一名称：${to}`, 'error');
          invalid = true;
          return;
        }
        seen.add(to.toLowerCase());
        items.push({ from, to });
      });
      if (invalid) return;
      if (items.length > 200) return showToast('一次最多重命名 200 个项目，请减少勾选数量', 'error');
      if (!items.length) return showToast('没有需要重命名的文件', 'info');
      const ok = await showConfirm({
        title: '确认批量重命名',
        message: `将在“${batchRenameState.dirRel || '根目录'}”中重命名 ${items.length} 个文件，操作可在结果页或操作日志中撤回。`,
        type: 'warning',
        okText: `确认重命名 ${items.length} 个`,
        items: items.map(item => `${item.from} → ${item.to}`),
        acknowledge: '我已核对重命名结果'
      });
      if (!ok) return;
      try {
        const response = await fetch('/api/batch-rename', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ root: batchRenameState.root, dir: batchRenameState.dirRel, items })
        });
        const data = await response.json();
        if (!data.success) throw new Error(data.error);
        let content = `<div class="result-item success"><div class="result-file">已重命名 ${data.count} 个文件</div><div class="result-detail">任务编号：${escapeHtml(data.taskId)}</div></div>`;
        if (data.warning) content += `<div class="result-item info"><div class="result-file">操作日志提示</div><div class="result-detail">${escapeHtml(data.warning)}</div></div>`;
        content = `<div class="result-actions"><button class="btn btn-primary" data-action="restore-task" data-task-id="${escapeHtml(data.taskId)}" data-task-type="rename">撤回本次重命名</button></div>` + content;
        showModal('批量重命名结果', content);
        showToast(`已重命名 ${data.count} 个文件`, 'success');
        loadTree();
      } catch (error) {
        showToast(`重命名失败：${error.message}`, 'error');
      }
    }

    async function findDuplicateAudio() {
      if (!currentRoot) return showToast('目录尚未加载完成', 'info');
      showModal('重复音频检测', '<div class="preview-placeholder"><div class="loading"></div><span class="placeholder-text">正在按大小与 SHA-256 检查音频...</span></div>', { wide: true });
      const loadingMarker = document.querySelector('#modalContent .preview-placeholder');
      const modalStillOpen = () => Boolean(loadingMarker && loadingMarker.isConnected && document.getElementById('modalOverlay').classList.contains('show'));
      try {
        const response = await fetch(`/api/duplicate-audio?root=${encodeURIComponent(currentRoot)}`);
        const payload = await response.json();
        if (!modalStillOpen()) return;
        if (!payload.success) throw new Error(payload.error);
        const groups = payload.data || [];
        const truncatedNote = payload.truncated ? '（同大小候选超过 200 个，仅校验前 200 个）' : '';
        if (!groups.length) {
          showModal('重复音频检测', `<div class="result-item info"><div class="result-file">未发现重复音频</div><div class="result-detail">共扫描 ${payload.scannedAudio || 0} 个音频文件，未发现大小与 SHA-256 完全相同的重复项。${truncatedNote}</div></div>`, { wide: true });
          return;
        }
        const html = `<p class="rename-dir">共扫描 ${payload.scannedAudio || 0} 个音频，发现 ${groups.length} 组重复文件（仅展示，不会自动删除）。${truncatedNote}</p>${groups.map((group, groupIndex) => `<div class="duplicate-group"><div class="duplicate-group-head">第 ${groupIndex + 1} 组 · ${formatFileSize(group.size)} · ${group.files.length} 个文件</div><ul>${group.files.map(file => `<li><div class="duplicate-file"><span class="duplicate-name">${escapeHtml(file.name)}</span><span class="duplicate-path">${escapeHtml(file.relativePath)}</span></div><div class="duplicate-actions"><button type="button" class="btn btn-outline btn-xs" data-action="open-file-path" data-path="${escapeHtml(file.fullPath)}" data-file="${escapeHtml(file.name)}">预览</button><button type="button" class="btn btn-outline btn-xs" data-action="locate-folder-name" data-folder="${escapeHtml(posixDirname(file.fullPath).split('/').pop() || '')}">定位</button></div></li>`).join('')}</ul></div>`).join('')}`;
        showModal('重复音频检测', html, { wide: true });
      } catch (error) {
        if (!modalStillOpen()) return;
        showModal('重复音频检测', `<div class="result-item error"><div class="result-file">检测失败</div><div class="result-detail">${escapeHtml(error.message)}</div></div>`, { wide: true });
      }
    }

    async function loadZipPreview(root, filePath) {
      zipPreviewState = { root, path: filePath };
      zipEntryRequestId++;
      const requestId = ++zipPreviewRequestId;
      const container = document.getElementById('zipPreview');
      if (!container) return;
      try {
        const response = await fetch(`/api/zip?root=${encodeURIComponent(root)}&path=${encodeURIComponent(filePath)}`);
        const payload = await response.json();
        if (requestId !== zipPreviewRequestId || currentPreviewPath !== filePath || !container.isConnected) return;
        if (!payload.success) throw new Error(payload.error);
        const entries = (payload.entries || []).filter(entry => !entry.dir);
        if (!entries.length) {
          container.innerHTML = '<div class="result-item info"><div class="result-file">压缩包为空</div></div>';
          return;
        }
        const textExt = /\.(txt|md|json|csv|log|xml|html|css|js|yml|yaml|ini|srt)$/i;
        container.innerHTML = `<div class="zip-layout"><div class="zip-list"><div class="zip-list-head">压缩包内容（${payload.total || entries.length} 项${payload.truncated ? '，仅显示前 500 项' : ''}）</div><ul>${entries.map(entry => `<li><button type="button" class="zip-entry${textExt.test(entry.name) ? ' is-text' : ''}" data-action="zip-open-entry" data-entry="${escapeHtml(entry.name)}" ${textExt.test(entry.name) ? '' : 'disabled'}><span>${escapeHtml(entry.name)}</span><em>${formatFileSize(entry.size)}</em></button></li>`).join('')}</ul></div><div class="zip-content"><div class="zip-content-head" id="zipEntryTitle">点击左侧文本文件预览内容</div><pre class="zip-entry-content" id="zipEntryContent"></pre></div></div>`;
      } catch (error) {
        if (requestId !== zipPreviewRequestId || currentPreviewPath !== filePath) return;
        container.innerHTML = `<div class="result-item error"><div class="result-file">压缩包读取失败</div><div class="result-detail">${escapeHtml(error.message)}</div></div>`;
      }
    }

    async function openZipEntry(entryName) {
      const title = document.getElementById('zipEntryTitle');
      const content = document.getElementById('zipEntryContent');
      if (!content) return;
      const requestId = ++zipEntryRequestId;
      const expectedPath = zipPreviewState.path;
      if (title) title.textContent = entryName;
      content.textContent = '读取中...';
      try {
        const response = await fetch(`/api/zip?root=${encodeURIComponent(zipPreviewState.root)}&path=${encodeURIComponent(zipPreviewState.path)}&entry=${encodeURIComponent(entryName)}`);
        const payload = await response.json();
        if (requestId !== zipEntryRequestId || zipPreviewState.path !== expectedPath || !content.isConnected) return;
        if (!payload.success) throw new Error(payload.error);
        content.textContent = `${payload.content || ''}${payload.truncated ? '\n\n……内容过长，仅显示前 200000 个字符' : ''}`;
      } catch (error) {
        if (requestId !== zipEntryRequestId || zipPreviewState.path !== expectedPath) return;
        content.textContent = `读取失败：${error.message}`;
      }
    }

    function initTreeDragAndDrop() {
      const container = document.getElementById('treeContainer');
      if (!container) return;
      container.addEventListener('dragstart', event => {
        const label = event.target.closest ? event.target.closest('.tree-label') : null;
        if (!label || !label.draggable || !label.dataset.fullPath) return;
        treeDragState = { fullPath: label.dataset.fullPath, name: label.dataset.name || '', type: label.dataset.type };
        label.classList.add('dragging');
        if (event.dataTransfer) {
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData('text/plain', label.dataset.fullPath);
        }
      });
      container.addEventListener('dragend', () => {
        treeDragState = null;
        container.querySelectorAll('.tree-label.dragging, .tree-label.tree-drop-target').forEach(label => label.classList.remove('dragging', 'tree-drop-target'));
      });
      container.addEventListener('dragover', event => {
        const label = event.target.closest ? event.target.closest('.tree-label') : null;
        if (!label || label.dataset.type !== 'directory' || !treeDragState) return;
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
        container.querySelectorAll('.tree-label.tree-drop-target').forEach(item => { if (item !== label) item.classList.remove('tree-drop-target'); });
        label.classList.add('tree-drop-target');
      });
      container.addEventListener('dragleave', event => {
        const label = event.target.closest ? event.target.closest('.tree-label') : null;
        if (label) label.classList.remove('tree-drop-target');
      });
      container.addEventListener('drop', async event => {
        const label = event.target.closest ? event.target.closest('.tree-label') : null;
        if (!label || label.dataset.type !== 'directory' || !treeDragState) return;
        event.preventDefault();
        const drag = treeDragState;
        label.classList.remove('tree-drop-target');
        const toDir = label.dataset.fullPath;
        if (!toDir || !drag.fullPath) return;
        const fromNorm = drag.fullPath.replace(/\\/g, '/').replace(/\/+$/, '');
        const toNorm = toDir.replace(/\\/g, '/').replace(/\/+$/, '');
        if (toNorm.toLowerCase() === fromNorm.toLowerCase() || toNorm.toLowerCase().startsWith(`${fromNorm.toLowerCase()}/`)) {
          showToast('不能把文件夹移动到自身内部', 'error');
          return;
        }
        const parentDir = posixDirname(drag.fullPath);
        if (parentDir.toLowerCase() === toNorm.toLowerCase()) {
          showToast('目标位置与当前位置相同', 'info');
          return;
        }
        const ok = await showConfirm({
          title: '确认移动项目',
          message: `将把“${drag.name}”移动到“${label.dataset.name}”，操作可在操作日志中撤回。`,
          type: 'warning',
          okText: '确认移动',
          acknowledge: '我已确认移动位置'
        });
        if (!ok) return;
        try {
          const response = await fetch('/api/move-entry', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ root: currentRoot, from: drag.fullPath, toDir })
          });
          const data = await response.json();
          if (!data.success) throw new Error(data.error);
          showToast(`已移动“${drag.name}”到“${label.dataset.name}”`, 'success');
          loadTree();
        } catch (error) {
          showToast(`移动失败：${error.message}`, 'error');
        }
      });
    }

    // ===== 数据安全与维护 =====
    let maintenanceResultHtml = '';
    let maintenanceBusy = false;

    function renderMaintenanceModalHtml(tasks) {
      const taskRows = tasks.length
        ? tasks.map(task => {
            const meta = LOG_TASK_TYPES[task.type] || LOG_TASK_TYPES['remove-content'];
            return `<li><label><input type="checkbox" class="maintenance-task-check" value="${escapeHtml(task.taskId)}"><span>${escapeHtml(meta.label)} · ${task.count} 个文件 · ${escapeHtml(formatFileTime(task.createdAt) || task.createdAt)}</span></label></li>`;
          }).join('')
        : '';
      return `<div class="maintenance-modal">
        ${maintenanceResultHtml ? `<div class="maintenance-result">${maintenanceResultHtml}</div>` : ''}
        <section class="maintenance-section">
          <h4>目录备份与校验</h4>
          <p class="maintenance-hint">“备份文档与数据”会把除音频和压缩包外的文件打包到“备份文件夹/目录备份-时间.zip”，最多 200 MB，并自动校验压缩包内容。</p>
          <div class="maintenance-actions">
            <button type="button" class="btn btn-primary btn-xs" data-action="maintenance-root-backup">备份文档与数据</button>
            <button type="button" class="btn btn-outline btn-xs" data-action="maintenance-inspect">校验备份任务</button>
            <button type="button" class="btn btn-outline btn-xs" data-action="maintenance-cleanup-restored">清理已恢复任务</button>
            <button type="button" class="btn btn-outline btn-xs" data-action="maintenance-cleanup-root">清理旧目录备份（保留 3 份）</button>
          </div>
        </section>
        <section class="maintenance-section">
          <h4>恢复任务批量处理 <span>${tasks.length} 个可恢复任务</span></h4>
          ${tasks.length ? `<ul class="maintenance-task-list">${taskRows}</ul><button type="button" class="btn btn-outline btn-xs" data-action="maintenance-restore-selected">恢复所选任务</button>` : '<p class="chronology-drawer-empty">暂无可恢复任务。</p>'}
        </section>
        <section class="maintenance-section">
          <h4>操作日志</h4>
          <div class="maintenance-actions">
            <button type="button" class="btn btn-outline btn-xs" data-action="maintenance-export-logs">导出全部日志</button>
            <label class="maintenance-inline">清理早于<input type="number" id="maintenanceLogDays" min="1" max="3650" value="90" aria-label="保留天数">天的日志</label>
            <button type="button" class="btn btn-outline btn-xs" data-action="maintenance-cleanup-logs">清理旧日志</button>
          </div>
        </section>
      </div>`;
    }

    async function refreshMaintenanceModal() {
      const overlay = document.getElementById('modalOverlay');
      const modal = document.getElementById('modal');
      if (!overlay || !overlay.classList.contains('show') || !modal || modal.dataset.modalTitle !== '数据安全与维护') return;
      try {
        const response = await fetch(`/api/backups?root=${encodeURIComponent(currentRoot)}`);
        const payload = await response.json();
        const tasks = payload.success ? payload.data : [];
        showModal('数据安全与维护', renderMaintenanceModalHtml(tasks), { wide: true });
      } catch (error) {
        showModal('数据安全与维护', `<div class="result-item error"><div class="result-file">读取失败</div><div class="result-detail">${escapeHtml(error.message)}</div></div>`, { wide: true });
      }
    }

    async function openMaintenanceModal() {
      if (!currentRoot) return showToast('目录尚未加载完成', 'info');
      maintenanceResultHtml = '';
      showModal('数据安全与维护', '<div class="preview-placeholder"><div class="loading"></div><span class="placeholder-text">正在读取备份任务...</span></div>', { wide: true });
      await refreshMaintenanceModal();
    }

    async function maintenanceRootBackup() {
      if (maintenanceBusy) return showToast('正在处理中，请稍候', 'info');
      maintenanceBusy = true;
      maintenanceResultHtml = '<div class="result-item info"><div class="result-file">正在备份文档与数据...</div></div>';
      try {
        await refreshMaintenanceModal();
        try {
          const response = await fetch('/api/root-backup', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ root: currentRoot })
          });
          const data = await response.json();
          if (!data.success) throw new Error(data.error);
          maintenanceResultHtml = `<div class="result-item success"><div class="result-file">备份完成：${escapeHtml(data.fileName)}</div><div class="result-detail">已备份 ${data.count} 个文件，共 ${formatFileSize(data.bytes)}${data.skipped ? `，跳过 ${data.skipped} 个较大或无法读取的文件` : ''}；压缩包校验：${data.verified ? '通过' : '未通过'}</div></div>`;
          showToast(`已备份 ${data.count} 个文件`, 'success');
        } catch (error) {
          maintenanceResultHtml = `<div class="result-item error"><div class="result-file">备份失败</div><div class="result-detail">${escapeHtml(error.message)}</div></div>`;
        }
        await refreshMaintenanceModal();
      } finally {
        maintenanceBusy = false;
      }
    }

    async function maintenanceInspectBackups() {
      if (maintenanceBusy) return showToast('正在处理中，请稍候', 'info');
      maintenanceBusy = true;
      try {
        try {
          const response = await fetch(`/api/backups-inspect?root=${encodeURIComponent(currentRoot)}`);
          const payload = await response.json();
          if (!payload.success) throw new Error(payload.error);
          const { tasks, issues } = payload.data;
          const invalid = tasks.filter(task => !task.valid).length;
          let html = `<div class="result-item ${issues.length ? 'info' : 'success'}"><div class="result-file">已校验 ${tasks.length} 个备份任务，发现 ${issues.length} 个问题</div><div class="result-detail">${issues.length ? issues.map(issue => `${escapeHtml(issue.taskId)}：${escapeHtml(issue.issue)}`).join('<br>') : '所有备份任务记录完整，待恢复文件均存在。'}</div></div>`;
          if (invalid) html += `<div class="result-item info"><div class="result-file">存在 ${invalid} 个待恢复任务缺少备份文件</div></div>`;
          maintenanceResultHtml = html;
        } catch (error) {
          maintenanceResultHtml = `<div class="result-item error"><div class="result-file">校验失败</div><div class="result-detail">${escapeHtml(error.message)}</div></div>`;
        }
        await refreshMaintenanceModal();
      } finally {
        maintenanceBusy = false;
      }
    }

    async function maintenanceCleanup(mode) {
      if (maintenanceBusy) return showToast('正在处理中，请稍候', 'info');
      maintenanceBusy = true;
      try {
        const isRoot = mode === 'old-root';
        const ok = await showConfirm({
          title: isRoot ? '清理旧目录备份' : '清理已恢复任务',
          message: isRoot ? '将删除较早的“目录备份-时间.zip”，只保留最近 3 份，确认继续？' : '将删除所有已恢复或已失效的备份任务文件夹，确认继续？',
          type: 'warning',
          okText: '确认清理',
          acknowledge: '我已了解清理后无法从这些备份恢复'
        });
        if (!ok) return;
        try {
          const response = await fetch('/api/backups-cleanup', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ root: currentRoot, mode })
          });
          const data = await response.json();
          if (!data.success) throw new Error(data.error);
          maintenanceResultHtml = `<div class="result-item success"><div class="result-file">已清理 ${data.removed} 项</div><div class="result-detail">${escapeHtml((data.removedItems || []).join('、') || '没有需要清理的项目')}</div></div>`;
          showToast(`已清理 ${data.removed} 项`, 'success');
        } catch (error) {
          maintenanceResultHtml = `<div class="result-item error"><div class="result-file">清理失败</div><div class="result-detail">${escapeHtml(error.message)}</div></div>`;
        }
        await refreshMaintenanceModal();
      } finally {
        maintenanceBusy = false;
      }
    }

    async function maintenanceRestoreSelected() {
      if (maintenanceBusy) return showToast('正在处理中，请稍候', 'info');
      maintenanceBusy = true;
      try {
        const taskIds = [...document.querySelectorAll('.maintenance-task-check:checked')].map(input => input.value);
        if (!taskIds.length) return showToast('请先勾选要恢复的任务', 'info');
        const ok = await showConfirm({
          title: '批量恢复所选任务',
          message: `将依次恢复 ${taskIds.length} 个任务，恢复前会再次校验原位置与备份文件。`,
          type: 'warning',
          okText: `确认恢复 ${taskIds.length} 个任务`,
          items: taskIds,
          acknowledge: '我已核对所选恢复任务'
        });
        if (!ok) return;
        const results = [];
        for (const taskId of taskIds) {
          try {
            const response = await fetch('/api/restore-task', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ root: currentRoot, taskId })
            });
            const data = await response.json();
            results.push({ taskId, success: Boolean(data.success), message: data.success ? `成功 ${data.summary?.success ?? 0}，跳过 ${data.summary?.skipped ?? 0}，失败 ${data.summary?.failed ?? 0}` : (data.error || '恢复失败') });
          } catch (error) {
            results.push({ taskId, success: false, message: error.message });
          }
        }
        const okCount = results.filter(item => item.success).length;
        maintenanceResultHtml = `<div class="result-item ${okCount === results.length ? 'success' : 'info'}"><div class="result-file">批量恢复完成：${okCount}/${results.length} 个任务成功</div><div class="result-detail">${results.map(item => `${escapeHtml(item.taskId)}：${escapeHtml(item.message)}`).join('<br>')}</div></div>`;
        showToast(`批量恢复完成：${okCount}/${results.length}`, okCount === results.length ? 'success' : 'info');
        loadTree();
        await refreshMaintenanceModal();
      } finally {
        maintenanceBusy = false;
      }
    }

    function downloadBlobFile(filename, blob) {
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    async function maintenanceExportLogs() {
      if (maintenanceBusy) return showToast('正在处理中，请稍候', 'info');
      maintenanceBusy = true;
      try {
        const response = await fetch(`/api/logs-export?root=${encodeURIComponent(currentRoot)}`);
        if (!response.ok) throw new Error('日志导出失败');
        const blob = await response.blob();
        downloadBlobFile('操作日志导出.txt', blob);
        showToast('已导出操作日志', 'success');
      } catch (error) {
        showToast(`导出日志失败：${error.message}`, 'error');
      } finally {
        maintenanceBusy = false;
      }
    }

    async function maintenanceCleanupLogs() {
      if (maintenanceBusy) return showToast('正在处理中，请稍候', 'info');
      maintenanceBusy = true;
      try {
        const days = Number(document.getElementById('maintenanceLogDays')?.value);
        if (!Number.isInteger(days) || days < 1 || days > 3650) return showToast('请输入 1 到 3650 之间的保留天数', 'error');
        const ok = await showConfirm({
          title: '清理旧操作日志',
          message: `将删除早于 ${days} 天的操作日志文件，确认继续？`,
          type: 'warning',
          okText: '确认清理',
          acknowledge: '我已了解清理后无法恢复这些日志'
        });
        if (!ok) return;
        try {
          const response = await fetch('/api/logs-cleanup', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ root: currentRoot, days })
          });
          const data = await response.json();
          if (!data.success) throw new Error(data.error);
          maintenanceResultHtml = `<div class="result-item success"><div class="result-file">已清理 ${data.removed.length} 个旧日志文件</div><div class="result-detail">${escapeHtml(data.removed.join('、') || '没有需要清理的日志')}</div></div>`;
          showToast(`已清理 ${data.removed.length} 个旧日志`, 'success');
        } catch (error) {
          maintenanceResultHtml = `<div class="result-item error"><div class="result-file">清理日志失败</div><div class="result-detail">${escapeHtml(error.message)}</div></div>`;
        }
        await refreshMaintenanceModal();
      } finally {
        maintenanceBusy = false;
      }
    }

    // ===== 外观主题、打印模板、快捷键帮助与错误诊断 =====
    const APPEARANCE_KEY = 'fileManager_appearance_v1';
    const PRINT_TEMPLATE_KEY = 'fileManager_chronology_print_template_v1';
    const CLIENT_DIAG_KEY = 'fileManager_client_diagnostics_v1';
    let appearanceState = readJsonStorage(APPEARANCE_KEY, { theme: 'paper', fontSize: 'normal' });
    let clientDiagnostics = readJsonStorage(CLIENT_DIAG_KEY, { items: [] });
    let diagnosticPostCount = 0;
    let appearanceModalOpen = false;
    let themeSwitchTimer = null;

    function applyAppearance(options = {}) {
      const previousTheme = document.documentElement.dataset.theme;
      const theme = ['paper', 'eye', 'dark'].includes(appearanceState.theme) ? appearanceState.theme : 'paper';
      const fontSize = ['small', 'normal', 'large'].includes(appearanceState.fontSize) ? appearanceState.fontSize : 'normal';
      appearanceState = { theme, fontSize };
      document.documentElement.dataset.theme = theme;
      document.documentElement.dataset.fontSize = fontSize;
      if (previousTheme && previousTheme !== theme) {
        if (options.disableThemeTransition) {
          clearTimeout(themeSwitchTimer);
          document.documentElement.classList.remove('theme-switching');
        } else {
          document.documentElement.classList.add('theme-switching');
          clearTimeout(themeSwitchTimer);
          themeSwitchTimer = setTimeout(() => document.documentElement.classList.remove('theme-switching'), 360);
        }
      }
    }

    function getChronologyPrintTemplate() {
      const store = readJsonStorage(PRINT_TEMPLATE_KEY, { value: 'view' });
      return ['view', 'landscape', 'cards', 'events'].includes(store.value) ? store.value : 'view';
    }

    function formatClientDiagnosticsText() {
      const items = Array.isArray(clientDiagnostics.items) ? clientDiagnostics.items : [];
      if (!items.length) return '暂无前端错误记录';
      return items.map(item => `[${item.time}] ${item.kind}: ${item.message}${item.source ? ` @ ${item.source}` : ''}${item.stack ? `\n${item.stack}` : ''}`).join('\n');
    }

    function recordClientDiagnostic(kind, message, detail = {}) {
      const items = Array.isArray(clientDiagnostics.items) ? clientDiagnostics.items.slice() : [];
      const entry = {
        time: new Date().toLocaleString('zh-CN', { hour12: false }),
        kind,
        message: String(message || '').slice(0, 500),
        source: String(detail.source || '').slice(0, 300),
        stack: String(detail.stack || '').slice(0, 1000)
      };
      items.push(entry);
      clientDiagnostics = { items: items.slice(-30) };
      writeJsonStorage(CLIENT_DIAG_KEY, clientDiagnostics);
      if (diagnosticPostCount < 10) {
        diagnosticPostCount++;
        fetch('/api/client-error', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: entry.message, stack: entry.stack, source: entry.source || kind })
        }).catch(() => {});
      }
    }

    window.addEventListener('error', event => {
      recordClientDiagnostic('error', event.message || '脚本错误', {
        source: event.filename ? `${event.filename}:${event.lineno || 0}` : '',
        stack: event.error && event.error.stack ? event.error.stack : ''
      });
    });

    window.addEventListener('unhandledrejection', event => {
      const reason = event.reason;
      recordClientDiagnostic('unhandledrejection', reason && reason.message ? reason.message : String(reason || '未处理的 Promise 异常'), {
        stack: reason && reason.stack ? reason.stack : ''
      });
    });

    function renderClientDiagnosticsHtml() {
      const items = Array.isArray(clientDiagnostics.items) ? clientDiagnostics.items : [];
      if (!items.length) return '<p class="chronology-drawer-empty">暂无前端错误记录。</p>';
      return `<ul class="diagnostic-list">${items.slice().reverse().map(item => `<li><span class="diagnostic-time">${escapeHtml(item.time)}</span><strong>${escapeHtml(item.kind)}</strong><p>${escapeHtml(item.message)}</p>${item.source ? `<small>${escapeHtml(item.source)}</small>` : ''}</li>`).join('')}</ul>`;
    }

    function openAppearanceModal() {
      appearanceModalOpen = true;
      const themeButtons = [['paper', '宣纸（默认）'], ['eye', '护眼'], ['dark', '夜间']].map(([key, label]) => `<button type="button" class="appearance-option${appearanceState.theme === key ? ' active' : ''}" data-action="set-theme" data-theme="${key}" aria-pressed="${appearanceState.theme === key ? 'true' : 'false'}">${label}</button>`).join('');
      const fontButtons = [['small', '小'], ['normal', '标准'], ['large', '大']].map(([key, label]) => `<button type="button" class="appearance-option${appearanceState.fontSize === key ? ' active' : ''}" data-action="set-font-size" data-size="${key}" aria-pressed="${appearanceState.fontSize === key ? 'true' : 'false'}">${label}</button>`).join('');
      const printTemplate = getChronologyPrintTemplate();
      const templateButtons = [['view', '当前视图'], ['landscape', '横版年表'], ['cards', '竖版卡片'], ['events', '仅大事记']].map(([key, label]) => `<button type="button" class="appearance-option${printTemplate === key ? ' active' : ''}" data-action="set-print-template" data-template="${key}" aria-pressed="${printTemplate === key ? 'true' : 'false'}">${label}</button>`).join('');
      showModal('外观与诊断', `<div class="appearance-modal">
        <section class="maintenance-section"><h4>主题</h4><div class="appearance-options">${themeButtons}</div></section>
        <section class="maintenance-section"><h4>预览字号</h4><div class="appearance-options">${fontButtons}</div></section>
        <section class="maintenance-section"><h4>纪年打印模板</h4><div class="appearance-options">${templateButtons}</div><p class="maintenance-hint">横版年表按双栏排版，竖版卡片只输出年号档案，仅大事记只保留有大事的年份与事件。</p></section>
        <section class="maintenance-section"><h4>前端错误诊断 <span>最近 ${Array.isArray(clientDiagnostics.items) ? clientDiagnostics.items.length : 0} 条</span></h4>
          <div class="maintenance-actions">
            <button type="button" class="btn btn-outline btn-xs" data-action="copy-diagnostics">复制诊断信息</button>
            <button type="button" class="btn btn-outline btn-xs" data-action="clear-diagnostics">清空记录</button>
            <button type="button" class="btn btn-outline btn-xs" data-action="open-shortcuts">快捷键帮助</button>
          </div>
          ${renderClientDiagnosticsHtml()}
        </section>
      </div>`, { wide: true });
    }

    function openShortcutsHelp() {
      const groups = [
        ['全局', [['Ctrl+K', '打开全局搜索命令面板'], ['/', '聚焦侧栏文件筛选'], ['Ctrl+F', '聚焦 Word 搜索'], ['?', '打开快捷键帮助'], ['Esc', '关闭最上层浮层 / 清空当前搜索']]],
        ['文件与预览', [['↑ ↓ / ← →', '目录树移动、展开与折叠'], ['Enter', '目录树打开 / 搜索执行'], ['Space', '音频预览播放 / 暂停'], ['← / →', '音频后退 / 前进 5 秒'], ['[ / ]', '音频降低 / 提高倍速']]],
        ['纪年', [['Enter', '纪年搜索打开首个匹配年份'], ['Esc', '清空纪年搜索 / 关闭年份抽屉']]]
      ];
      showModal('快捷键帮助', `<div class="shortcut-help">${groups.map(([title, rows]) => `<section><h4>${title}</h4><dl>${rows.map(([keys, desc]) => `<div><dt><kbd>${escapeHtml(keys)}</kbd></dt><dd>${escapeHtml(desc)}</dd></div>`).join('')}</dl></section>`).join('')}</div>`);
    }

    window.addEventListener('storage', event => {
      if (!event.key) return;
      if (event.key === CHRONOLOGY_PROGRESS_KEY || event.key === CHRONOLOGY_EPISODE_MAP_KEY) {
        if (event.key === CHRONOLOGY_PROGRESS_KEY) {
          chronologyProgressStore = readJsonStorage(CHRONOLOGY_PROGRESS_KEY, {});
        } else {
          chronologyEpisodeMapStore = readJsonStorage(CHRONOLOGY_EPISODE_MAP_KEY, {});
          rebuildChronologyEpisodeIndex();
        }
        if (currentContentView === 'chronology') {
          renderChronologyTimeline();
          if (chronologyState.drawer) renderChronologyDrawer();
        }
        showToast('其他标签页更新了纪年状态，已同步', 'info');
      } else if (event.key === CHRONOLOGY_CUSTOM_KEY) {
        chronologyDataPromise = null;
        MING_ERAS = [];
        MING_EVENTS = {};
        MING_COMPARE = {};
        episodeMapDefaults = {};
        ensureChronologyData().then(() => {
          rebuildChronologyEpisodeIndex();
          if (currentContentView === 'chronology') {
            renderChronologyTimeline();
            if (chronologyState.drawer) renderChronologyDrawer();
          }
          showToast('其他标签页更新了纪年数据，已同步', 'info');
        }).catch(() => {});
      } else if (event.key === AUDIO_PREFS_KEY) {
        audioPrefsStore = readJsonStorage(AUDIO_PREFS_KEY, {});
        if (currentContentView === 'preview' && document.getElementById('audioPlayer')) refreshAudioPanel();
      } else if (event.key === APPEARANCE_KEY) {
        appearanceState = readJsonStorage(APPEARANCE_KEY, { theme: 'paper', fontSize: 'normal' });
        applyAppearance();
      }
    });
