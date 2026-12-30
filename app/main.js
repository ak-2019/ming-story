    // ===== 事件委托 =====
    function setHeaderMoreOpen(open) {
      const menu = document.getElementById('headerMoreMenu');
      const button = document.getElementById('headerMoreButton');
      if (!menu || !button) return;
      menu.hidden = !open;
      button.setAttribute('aria-expanded', open ? 'true' : 'false');
    }

    function closeHeaderMore() {
      setHeaderMoreOpen(false);
    }

    const ACTIONS = {
      'toggle-header-more': () => {
        const menu = document.getElementById('headerMoreMenu');
        setHeaderMoreOpen(Boolean(menu && menu.hidden));
      },
      'open-motto': () => openMottoOverlay(),
      'toggle-sidebar': () => toggleSidebar(),
      'show-home': () => showHomeView(),
      'welcome-recent': el => previewFile(el.dataset.path, el.dataset.file, { fromRecent: true }),
      'open-global-search': () => openGlobalSearch(),
      'global-search-backdrop': (el, e) => { if (e.target === el) closeGlobalSearch(); },
      'global-search-clear': () => {
        const input = document.getElementById('globalSearchInput');
        if (input) { input.value = ''; input.focus(); }
        handleGlobalSearchInput('');
      },
      'global-search-pick': el => pickGlobalSearchResult(Number(el.dataset.flatIndex)),
      'global-search-filter': el => setGlobalSearchFilter(el.dataset.filter),
      'global-search-more': el => expandGlobalSearchGroup(el.dataset.group),
      'global-search-history': el => { const input = document.getElementById('globalSearchInput'); if (input) input.value = el.dataset.query; handleGlobalSearchInput(el.dataset.query); maybeShowGlobalSearchInput(); },
      'global-search-recent': el => { recordSearchHistory(globalSearchState.query); closeGlobalSearch({ restoreFocus: false }); previewFile(el.dataset.path, el.dataset.file); },
      'global-search-command': el => executeGlobalCommand(el.dataset.command),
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
      'chronology-data-manager': () => openChronologyDataManager(),
      'chronology-add-event': () => addChronologyEventFromManager(),
      'chronology-delete-event': el => deleteChronologyEventFromManager(Number(el.dataset.era), Number(el.dataset.year), Number(el.dataset.index)),
      'chronology-add-compare': () => saveChronologyCompareFromManager(),
      'chronology-delete-compare': el => deleteChronologyCompareFromManager(el.dataset.year, el.dataset.region),
      'chronology-add-default-map': () => addChronologyDefaultMapFromManager(),
      'chronology-delete-default-map': el => deleteChronologyDefaultMapFromManager(el.dataset.key),
      'chronology-export-data': () => {
        downloadChronologyFile('chronology.json', JSON.stringify({ eras: MING_ERAS, events: MING_EVENTS, compare: MING_COMPARE }, null, 2) + '\n', 'application/json;charset=utf-8');
        showToast('已导出 chronology.json', 'success');
      },
      'chronology-export-map': () => {
        downloadChronologyFile('episode-map.json', JSON.stringify(episodeMapDefaults, null, 2) + '\n', 'application/json;charset=utf-8');
        showToast('已导出 episode-map.json', 'success');
      },
      'chronology-reset-custom': () => resetChronologyCustomData(),
      'chronology-pack-open': () => openChronologyPackModal(),
      'chronology-pack-copy-gaps': () => copyText(buildChronologyGapSummaryText(), '缺口摘要已复制'),
      'chronology-pack-copy-year': () => {
        const target = readChronologyPackTarget();
        if (target) copyText(buildChronologyYearPackText(target.eraIndex, target.year), '本年素材已复制');
      },
      'chronology-pack-export-year': () => {
        const target = readChronologyPackTarget();
        if (!target) return;
        downloadChronologyFile(`${eraYearLabel(target.era.name, target.year)}素材.md`, buildChronologyYearPackText(target.eraIndex, target.year), 'text/markdown;charset=utf-8');
        showToast('已导出本年素材', 'success');
      },
      'chronology-pack-export-era': () => {
        const eraIndex = Number(document.getElementById('chronologyPackEra')?.value);
        const era = MING_ERAS[eraIndex];
        if (!era) return;
        downloadChronologyFile(`${era.name}年号素材.md`, buildChronologyEraPackText(eraIndex), 'text/markdown;charset=utf-8');
        showToast('已导出年号素材', 'success');
      },
      'chronology-gap-locate': el => { closeModal(); locateChronologyEpisode(el.dataset.folder); },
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
      'log-nav': el => logSearchNav(Number(el.dataset.dir), el),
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
      'audio-play-track': el => playAudioPlaylistTrack(Number(el.dataset.index)),
      'audio-toggle-scope': () => toggleAudioScope(),
      'audio-add-bookmark': () => addAudioBookmark(),
      'audio-jump-bookmark': el => jumpAudioBookmark(Number(el.dataset.index)),
      'audio-delete-bookmark': el => deleteAudioBookmark(Number(el.dataset.index)),
      'audio-set-rate': el => { if (audioApplyRate) audioApplyRate(Number(el.dataset.rate), true); },
      'zip-open-entry': el => openZipEntry(el.dataset.entry),
      'open-batch-rename': () => openBatchRenameModal(),
      'apply-batch-rename': () => applyBatchRename(),
      'find-duplicates': () => findDuplicateAudio(),
      'open-file-path': el => { closeModal(); previewFile(el.dataset.path, el.dataset.file); },
      'locate-folder-name': el => { closeModal(); jumpToTreeItem(el.dataset.folder, { type: 'directory' }); },
      'open-maintenance': () => openMaintenanceModal(),
      'maintenance-root-backup': () => maintenanceRootBackup(),
      'maintenance-inspect': () => maintenanceInspectBackups(),
      'maintenance-cleanup-restored': () => maintenanceCleanup('restored'),
      'maintenance-cleanup-root': () => maintenanceCleanup('old-root'),
      'maintenance-restore-selected': () => maintenanceRestoreSelected(),
      'maintenance-export-logs': () => maintenanceExportLogs(),
      'maintenance-cleanup-logs': () => maintenanceCleanupLogs(),
      'open-appearance': () => openAppearanceModal(),
      'set-theme': el => {
        const theme = el.dataset.theme;
        if (!theme) return;
        const apply = (disableThemeTransition = false) => {
          appearanceState.theme = theme;
          writeJsonStorage(APPEARANCE_KEY, appearanceState);
          applyAppearance({ disableThemeTransition });
          openAppearanceModal();
        };
        const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        const canReveal = typeof document.startViewTransition === 'function' && !reduceMotion && typeof el.getBoundingClientRect === 'function';
        if (!canReveal || document.documentElement.dataset.theme === theme) {
          apply();
          return;
        }
        const rect = el.getBoundingClientRect();
        const x = rect.left + rect.width / 2;
        const y = rect.top + rect.height / 2;
        const radius = Math.ceil(Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y)));
        const root = document.documentElement;
        root.classList.remove('theme-switching');
        root.style.setProperty('--theme-reveal-x', `${x}px`);
        root.style.setProperty('--theme-reveal-y', `${y}px`);
        root.style.setProperty('--theme-reveal-r', `${radius}px`);
        document.startViewTransition(() => apply(true));
      },
      'set-font-size': el => { appearanceState.fontSize = el.dataset.size; writeJsonStorage(APPEARANCE_KEY, appearanceState); applyAppearance(); openAppearanceModal(); },
      'set-print-template': el => {
        writeJsonStorage(PRINT_TEMPLATE_KEY, { value: el.dataset.template });
        const select = document.getElementById('chronologyPrintTemplate');
        if (select) select.value = el.dataset.template;
        openAppearanceModal();
        showToast('已设置纪年打印模板', 'info');
      },
      'copy-diagnostics': () => copyText(formatClientDiagnosticsText(), '诊断信息已复制'),
      'clear-diagnostics': () => { clientDiagnostics = { items: [] }; writeJsonStorage(CLIENT_DIAG_KEY, clientDiagnostics); openAppearanceModal(); },
      'open-shortcuts': () => openShortcutsHelp()
    };

    document.addEventListener('click', (e) => {
      const trigger = e.target.closest ? e.target.closest('[data-action]') : null;
      const insideMore = e.target.closest ? e.target.closest('#headerMore') : null;
      if (!insideMore || (trigger && trigger.closest('#headerMoreMenu'))) closeHeaderMore();
      if (!trigger) return;
      const handler = ACTIONS[trigger.dataset.action];
      if (!handler) return;
      handler(trigger, e);
    });

    document.addEventListener('pointermove', (e) => {
      if (!e.target || !e.target.closest) return;
      const card = e.target.closest('.dashboard-module');
      if (!card) return;
      const rect = card.getBoundingClientRect();
      card.style.setProperty('--spot-x', `${Math.round(e.clientX - rect.left)}px`);
      card.style.setProperty('--spot-y', `${Math.round(e.clientY - rect.top)}px`);
    }, { passive: true });

    document.addEventListener('change', (e) => {
      if (e.target.classList.contains('audio-select')) updateAudioSelection();
      else if (e.target.classList.contains('document-select')) updateDocumentSelection();
      else if (e.target.id === 'chronologyImportInput') {
        const importFile = e.target.files && e.target.files[0];
        handleChronologyImportFile(importFile);
        e.target.value = '';
      } else if (e.target.id === 'audioContinuousToggle') { const prefs = getAudioPrefs(); prefs.continuous = e.target.checked; saveAudioPrefs(); }
      else if (e.target.classList && e.target.classList.contains('rename-file-check')) updateRenamePreview();
      else if (e.target.id === 'renamePad') updateRenamePreview();
    });

    document.addEventListener('input', (e) => {
      if (e.target.id === 'previewLogSearchInput') searchLog(e.target.value, 'logPreviewContent', 'previewLogSearchCount');
      else if (e.target.id === 'operationLogSearchInput') searchLog(e.target.value, 'logContent', 'operationLogSearchCount');
      else if (e.target.id === 'wordSearchInput') updateWordSearchClearButton();
      else if (e.target.id === 'chronologySearchInput') handleChronologySearchInput(e.target.value);
      else if (e.target.id === 'chronologyNoteInput') scheduleChronologyNoteSave(e.target.value);
      else if (e.target.id === 'globalSearchInput') handleGlobalSearchInput(e.target.value);
      else if (['renameFind', 'renameReplace', 'renamePrefix', 'renameSuffix', 'renamePadWidth'].includes(e.target.id)) updateRenamePreview();
    });

    document.addEventListener('search', (e) => {
      if (e.target && e.target.id === 'chronologySearchInput') handleChronologySearchInput(e.target.value);
      else if (e.target && e.target.id === 'globalSearchInput') handleGlobalSearchInput(e.target.value);
    });

    document.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      const openMoreMenu = document.getElementById('headerMoreMenu');
      if (openMoreMenu && !openMoreMenu.hidden) {
        const menuItems = [...openMoreMenu.querySelectorAll('.header-more-item')];
        if (menuItems.length && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
          const currentIndex = menuItems.indexOf(document.activeElement);
          let nextIndex = 0;
          if (e.key === 'End') nextIndex = menuItems.length - 1;
          else if (e.key === 'ArrowDown') nextIndex = currentIndex < 0 ? 0 : (currentIndex + 1) % menuItems.length;
          else if (e.key === 'ArrowUp') nextIndex = currentIndex < 0 ? menuItems.length - 1 : (currentIndex - 1 + menuItems.length) % menuItems.length;
          e.preventDefault();
          menuItems[nextIndex].focus();
          return;
        }
        if (e.key === 'Tab') {
          const focusInMenu = e.target && e.target.closest && e.target.closest('#headerMoreMenu');
          closeHeaderMore();
          if (focusInMenu) {
            e.preventDefault();
            document.getElementById('headerMoreButton')?.focus();
            return;
          }
        }
      }
      if (e.key === 'Escape' && document.querySelector('#headerMoreMenu:not([hidden])')) {
        e.preventDefault();
        closeHeaderMore();
        document.getElementById('headerMoreButton')?.focus();
        return;
      }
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
      if (currentContentView === 'preview' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const audioPlayer = document.getElementById('audioPlayer');
        const targetTag = e.target && e.target.tagName ? e.target.tagName.toLowerCase() : '';
        const isTypingTarget = ['input', 'textarea', 'select'].includes(targetTag) || (e.target && e.target.isContentEditable) || (e.target && e.target.closest && e.target.closest('button, a, .tree-label, summary'));
        const overlayOpenNow = document.querySelector('.modal-overlay.show, .global-search-overlay.show, .chronology-drawer-overlay.show, .motto-overlay.show');
        if (audioPlayer && audioPlayer.isConnected && !isTypingTarget && !overlayOpenNow) {
          if (e.key === ' ') {
            e.preventDefault();
            if (audioPlayer.paused) audioPlayer.play().catch(() => {});
            else audioPlayer.pause();
            return;
          }
          if (e.key === 'ArrowLeft') {
            e.preventDefault();
            audioPlayer.currentTime = Math.max(0, audioPlayer.currentTime - 5);
            return;
          }
          if (e.key === 'ArrowRight') {
            e.preventDefault();
            const maxTime = Number.isFinite(audioPlayer.duration) ? audioPlayer.duration : audioPlayer.currentTime + 5;
            audioPlayer.currentTime = Math.min(maxTime, audioPlayer.currentTime + 5);
            return;
          }
          if (e.key === '[' || e.key === ']') {
            e.preventDefault();
            const rates = [0.5, 0.75, 1, 1.25, 1.5, 2];
            const current = Number(audioPlayer.playbackRate) || 1;
            let rateIndex = rates.indexOf(current);
            if (rateIndex < 0) rateIndex = rates.indexOf(1);
            rateIndex = Math.max(0, Math.min(rates.length - 1, rateIndex + (e.key === ']' ? 1 : -1)));
            if (audioApplyRate) audioApplyRate(rates[rateIndex], true);
            return;
          }
        }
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
      if (currentContentView === 'placeholder' && typeof showWelcomePlaceholder === 'function') showWelcomePlaceholder();
      applyAppearance();
      initTreeDragAndDrop();
      let savedRoot = '';
      try { savedRoot = localStorage.getItem('fileManager_root') || ''; } catch (e) {}
      if (savedRoot) document.getElementById('rootPath').value = savedRoot;
      loadTree({ fallbackOnInvalid: Boolean(savedRoot) });
    })();
