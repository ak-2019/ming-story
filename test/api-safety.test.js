const assert = require('assert/strict');
const fs = require('fs');
const http = require('http');
const path = require('path');
const test = require('node:test');
const { app, assertWithinRoot, resolveRoot } = require('../server');
const { closeServer, jsonRequest, makeTempDir, serverPort, startAppServer } = require('../test-support/helpers');

test('路径校验函数拒绝越界路径与不存在的目标', () => {
  const root = makeTempDir();
  const inside = path.join(root, '子目录');
  fs.mkdirSync(inside);

  assert.equal(assertWithinRoot(root, inside, { type: 'directory' }).toLowerCase(), fs.realpathSync(inside).toLowerCase());
  assert.throws(() => assertWithinRoot(root, path.join(root, '..', 'outside.txt'), { mustExist: false }), /超出当前管理目录/);
  assert.throws(() => assertWithinRoot(root, path.join(root, 'missing.txt')), /目标路径不存在/);
  assert.throws(() => assertWithinRoot(root, inside, { type: 'file' }), /目标不是文件/);
  assert.throws(() => resolveRoot(path.join(root, 'no-such-dir')), /管理目录不存在/);
});

test('目录接口按目录优先排序并拒绝目录外路径', async () => {
  const root = makeTempDir();
  fs.mkdirSync(path.join(root, '子目录'));
  fs.writeFileSync(path.join(root, 'b.txt'), 'b');
  fs.writeFileSync(path.join(root, 'a.txt'), 'a');
  const server = await startAppServer(app);
  try {
    const port = serverPort(server);
    const tree = await jsonRequest(port, 'GET', `/api/tree?root=${encodeURIComponent(root)}`);
    assert.equal(tree.data.success, true);
    assert.deepEqual(tree.data.data.children.map(item => item.name), ['子目录', 'a.txt', 'b.txt']);

    const escaped = await jsonRequest(port, 'GET', `/api/tree?root=${encodeURIComponent(root)}&path=${encodeURIComponent('../../')}`);
    assert.equal(escaped.data.success, false);

    const preview = await jsonRequest(port, 'GET', `/api/preview?root=${encodeURIComponent(root)}&path=${encodeURIComponent('../nope.txt')}`);
    assert.equal(preview.data.success, false);

    const invalidRoot = await jsonRequest(port, 'GET', `/api/tree?root=${encodeURIComponent(path.join(root, 'missing'))}`);
    assert.equal(invalidRoot.data.success, false);
  } finally {
    await closeServer(server);
  }
});

test('分页参数携带过期目录版本时返回 DIRECTORY_CHANGED', async () => {
  const root = makeTempDir();
  const sub = path.join(root, '子目录');
  fs.mkdirSync(sub);
  fs.writeFileSync(path.join(sub, 'a.txt'), 'a');
  const server = await startAppServer(app);
  try {
    const port = serverPort(server);
    const stale = await jsonRequest(port, 'GET', `/api/tree?root=${encodeURIComponent(root)}&path=${encodeURIComponent(sub)}&offset=500&version=1`);
    assert.equal(stale.data.success, false);
    assert.equal(stale.data.code, 'DIRECTORY_CHANGED');

    const fresh = await jsonRequest(port, 'GET', `/api/tree?root=${encodeURIComponent(root)}&path=${encodeURIComponent(sub)}&offset=0`);
    assert.equal(fresh.data.success, true);
    assert.equal(fresh.data.data.children.length, 1);
    assert.equal(fresh.data.data.pagination.hasMore, false);
  } finally {
    await closeServer(server);
  }
});

test('纪年剧集接口统计剧集文件夹的文档与音频', async () => {
  const root = makeTempDir();
  const ep1 = path.join(root, '万历回照第128集_9年_裁官');
  const ep2 = path.join(root, '万历回照第116集_首辅父亲');
  fs.mkdirSync(ep1, { recursive: true });
  fs.mkdirSync(ep2, { recursive: true });
  fs.mkdirSync(path.join(root, '普通文件夹'), { recursive: true });
  fs.writeFileSync(path.join(ep1, '万历回照第128集_9年_裁官.docx'), 'doc');
  fs.writeFileSync(path.join(ep1, '万历回照第128集_9年_裁官.wav'), 'audio');
  fs.writeFileSync(path.join(ep1, '~$临时.docx'), 'temp');
  fs.writeFileSync(path.join(ep2, '万历回照第116集_首辅父亲.docx'), 'doc');
  fs.writeFileSync(path.join(ep2, '规则之下.wav'), 'audio');
  fs.writeFileSync(path.join(ep2, '另一段.m4a'), 'audio');
  const server = await startAppServer(app);
  try {
    const port = serverPort(server);
    const result = await jsonRequest(port, 'GET', `/api/chronology-episodes?root=${encodeURIComponent(root)}`);
    assert.equal(result.data.success, true);
    assert.equal(result.data.data.length, 2);
    const first = result.data.data[0];
    assert.equal(first.name, '万历回照第116集_首辅父亲');
    assert.equal(first.episodeNumber, 116);
    assert.equal(first.title, '首辅父亲');
    assert.equal(first.wordCount, 1);
    assert.equal(first.audioCount, 2);
    const second = result.data.data[1];
    assert.equal(second.episodeNumber, 128);
    assert.equal(second.title, '9年_裁官');
    assert.equal(second.wordCount, 1);
    assert.equal(second.audioCount, 1);
    assert.ok(second.wordFiles[0].fullPath.endsWith('万历回照第128集_9年_裁官.docx'));

    const escaped = await jsonRequest(port, 'GET', `/api/chronology-episodes?root=${encodeURIComponent(path.join(root, 'missing'))}`);
    assert.equal(escaped.data.success, false);
  } finally {
    await closeServer(server);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('剧集扫描缓存按目录修改时间刷新且日志搜索可命中记录', async () => {
  const root = makeTempDir();
  const episodeDir = path.join(root, '万历回照第116集_首辅父亲');
  const logDir = path.join(root, '操作日志');
  fs.mkdirSync(episodeDir, { recursive: true });
  fs.mkdirSync(logDir, { recursive: true });
  fs.writeFileSync(path.join(episodeDir, '万历回照第116集_首辅父亲.docx'), 'doc');
  fs.writeFileSync(path.join(episodeDir, '规则之下.wav'), 'audio');
  fs.writeFileSync(path.join(logDir, '2026-12-29.log'), [
    '[10:00:00] [移动撤回音频] 已移动 1 个音频',
    '  王朝之槛（撤回）.wav → 撤回文件夹/王朝之槛（撤回）.wav',
    '[10:01:00] [删除返场故事内容] 已处理 第5集.docx',
    ''
  ].join('\n'));
  const server = await startAppServer(app);
  try {
    const port = serverPort(server);
    const first = await jsonRequest(port, 'GET', `/api/chronology-episodes?root=${encodeURIComponent(root)}`);
    assert.equal(first.data.success, true);
    assert.equal(first.data.data[0].audioCount, 1);

    fs.writeFileSync(path.join(episodeDir, '另一段.m4a'), 'audio2');
    const bumped = new Date(Date.now() + 5000);
    fs.utimesSync(episodeDir, bumped, bumped);
    const second = await jsonRequest(port, 'GET', `/api/chronology-episodes?root=${encodeURIComponent(root)}`);
    assert.equal(second.data.data[0].audioCount, 2);

    const logs = await jsonRequest(port, 'GET', `/api/logs-search?root=${encodeURIComponent(root)}&q=${encodeURIComponent('撤回')}`);
    assert.equal(logs.data.success, true);
    assert.ok(logs.data.data.length >= 1);
    assert.equal(logs.data.data[0].date, '2026-12-29');
    assert.equal(logs.data.data[0].action, '移动撤回音频');
    assert.match(logs.data.data[0].text, /已移动 1 个音频/);

    const empty = await jsonRequest(port, 'GET', `/api/logs-search?root=${encodeURIComponent(root)}&q=${encodeURIComponent('不存在关键词')}`);
    assert.equal(empty.data.success, true);
    assert.deepEqual(empty.data.data, []);

    const escaped = await jsonRequest(port, 'GET', `/api/logs-search?root=${encodeURIComponent(path.join(root, 'missing'))}&q=x`);
    assert.equal(escaped.data.success, false);
  } finally {
    await closeServer(server);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('拆分后的前端资源与纪年数据可访问', async () => {
  const server = await startAppServer(app);
  try {
    const port = serverPort(server);
    for (const pathname of ['/', '/styles.css', '/app/core.js', '/app/main.js', '/data/chronology.json', '/data/episode-map.json']) {
      const response = await fetch(`http://127.0.0.1:${port}${pathname}`);
      assert.equal(response.status, 200, `${pathname} 无法访问`);
    }
    const chronology = await jsonRequest(port, 'GET', '/data/chronology.json');
    assert.equal(chronology.data.eras.length, 17);
    assert.ok(chronology.data.compare && Object.keys(chronology.data.compare).length >= 10);
    const episodeMap = await jsonRequest(port, 'GET', '/data/episode-map.json');
    assert.deepEqual(episodeMap.data, {});
  } finally {
    await closeServer(server);
  }
});

test('统计接口客户端中断后取消扫描且服务保持可用', async () => {
  const root = makeTempDir();
  for (let i = 0; i < 30; i++) {
    fs.writeFileSync(path.join(root, `file-${i}.txt`), 'x');
  }
  const server = await startAppServer(app);
  try {
    const port = serverPort(server);
    await new Promise((resolve, reject) => {
      const payload = JSON.stringify({ root });
      const request = http.request({
        hostname: '127.0.0.1',
        port,
        method: 'POST',
        path: '/api/dashboard-stats',
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }
      }, response => {
        response.once('data', () => {
          request.destroy();
          resolve();
        });
      });
      request.on('error', error => {
        if (['ECONNRESET', 'EPIPE'].includes(error.code)) resolve();
        else reject(error);
      });
      request.end(payload);
    });

    const health = await jsonRequest(port, 'GET', '/api/health');
    assert.equal(health.data.success, true);
  } finally {
    await closeServer(server);
  }
});

test('全文搜索、音频列表与重复音频检测可用', async () => {
  const JSZip = require('jszip');
  const { createDocxBuffer } = require('../test-support/helpers');
  const root = makeTempDir();
  const dir = path.join(root, '万历回照第116集_首辅父亲');
  fs.mkdirSync(dir, { recursive: true });
  const docx = await createDocxBuffer(['张居正推行考成法，整顿吏治。']);
  fs.writeFileSync(path.join(dir, '万历回照第116集_首辅父亲.docx'), docx);
  fs.writeFileSync(path.join(dir, '规则之下.wav'), Buffer.alloc(1024, 1));
  fs.writeFileSync(path.join(dir, '规则之下-副本.wav'), Buffer.alloc(1024, 1));
  fs.writeFileSync(path.join(root, '备注.txt'), '这里记录了考成法与一条鞭法。');
  const zip = new JSZip();
  zip.file('说明.txt', '压缩包内文本内容');
  fs.writeFileSync(path.join(root, '资料.zip'), await zip.generateAsync({ type: 'nodebuffer' }));
  fs.writeFileSync(path.join(root, '示例.pdf'), '%PDF-1.4\n%%EOF\n');
  const server = await startAppServer(app);
  try {
    const port = serverPort(server);
    const nameSearch = await jsonRequest(port, 'GET', `/api/search-files?root=${encodeURIComponent(root)}&q=${encodeURIComponent('首辅')}`);
    assert.equal(nameSearch.data.success, true);
    assert.ok(nameSearch.data.data.nameMatches.some(item => item.name.includes('首辅父亲')));
    const contentSearch = await jsonRequest(port, 'GET', `/api/search-files?root=${encodeURIComponent(root)}&q=${encodeURIComponent('考成法')}`);
    assert.equal(contentSearch.data.success, true);
    assert.ok(contentSearch.data.data.contentMatches.some(item => item.name.endsWith('.txt') && item.snippet.includes('考成法')));
    assert.ok(contentSearch.data.data.contentMatches.some(item => item.name.endsWith('.docx')));

    const audioList = await jsonRequest(port, 'GET', `/api/audio-list?root=${encodeURIComponent(root)}`);
    assert.equal(audioList.data.success, true);
    assert.equal(audioList.data.data.length, 2);
    const duplicates = await jsonRequest(port, 'GET', `/api/duplicate-audio?root=${encodeURIComponent(root)}`);
    assert.equal(duplicates.data.success, true);
    assert.equal(duplicates.data.data.length, 1);
    assert.equal(duplicates.data.data[0].files.length, 2);

    const zipList = await jsonRequest(port, 'GET', `/api/zip?root=${encodeURIComponent(root)}&path=${encodeURIComponent(path.join(root, '资料.zip'))}`);
    assert.equal(zipList.data.success, true);
    assert.ok(zipList.data.entries.some(entry => entry.name === '说明.txt'));
    const zipEntry = await jsonRequest(port, 'GET', `/api/zip?root=${encodeURIComponent(root)}&path=${encodeURIComponent(path.join(root, '资料.zip'))}&entry=${encodeURIComponent('说明.txt')}`);
    assert.equal(zipEntry.data.success, true);
    assert.match(zipEntry.data.content, /压缩包内文本内容/);

    const pdfPreview = await jsonRequest(port, 'GET', `/api/preview?root=${encodeURIComponent(root)}&path=${encodeURIComponent(path.join(root, '示例.pdf'))}`);
    assert.equal(pdfPreview.data.success, true);
    assert.equal(pdfPreview.data.type, 'pdf');
    const pdfResponse = await fetch(`http://127.0.0.1:${port}/api/pdf?root=${encodeURIComponent(root)}&path=${encodeURIComponent(path.join(root, '示例.pdf'))}`);
    assert.equal(pdfResponse.status, 200);
    assert.match(pdfResponse.headers.get('content-type') || '', /application\/pdf/);
  } finally {
    await closeServer(server);
    try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (e) {}
  }
});

test('批量重命名与拖拽移动可撤回且维护接口可用', async () => {
  const root = makeTempDir();
  fs.writeFileSync(path.join(root, '第1集.txt'), 'a');
  fs.writeFileSync(path.join(root, '第2集.txt'), 'b');
  const sub = path.join(root, '子目录');
  fs.mkdirSync(sub);
  const logDir = path.join(root, '操作日志');
  fs.mkdirSync(logDir);
  fs.writeFileSync(path.join(logDir, '2020-01-01.log'), '[10:00:00] [移动撤回音频] 旧日志\n');
  const revokedDir = path.join(root, '撤回文件夹');
  fs.mkdirSync(revokedDir);
  fs.writeFileSync(path.join(revokedDir, '旧音频.wav'), 'audio');
  const server = await startAppServer(app);
  try {
    const port = serverPort(server);
    const renamed = await jsonRequest(port, 'POST', '/api/batch-rename', {
      root, dir: '', items: [{ from: '第1集.txt', to: '第001集.txt' }, { from: '第2集.txt', to: '第002集.txt' }]
    });
    assert.equal(renamed.data.success, true);
    assert.equal(renamed.data.count, 2);
    assert.equal(fs.existsSync(path.join(root, '第001集.txt')), true);
    const backups = await jsonRequest(port, 'GET', `/api/backups?root=${encodeURIComponent(root)}`);
    assert.ok(backups.data.data.some(task => task.taskId === renamed.data.taskId && task.type === 'rename'));
    const restoredRename = await jsonRequest(port, 'POST', '/api/restore-task', { root, taskId: renamed.data.taskId });
    assert.equal(restoredRename.data.success, true);
    assert.equal(fs.existsSync(path.join(root, '第1集.txt')), true);
    assert.equal(fs.existsSync(path.join(root, '第001集.txt')), false);

    fs.writeFileSync(path.join(root, 'CaseName.txt'), 'case');
    const caseRenamed = await jsonRequest(port, 'POST', '/api/batch-rename', {
      root, dir: '', items: [{ from: 'CaseName.txt', to: 'casename.txt' }]
    });
    assert.equal(caseRenamed.data.success, true);
    assert.ok(fs.readdirSync(root).includes('casename.txt'));
    const caseRestored = await jsonRequest(port, 'POST', '/api/restore-task', { root, taskId: caseRenamed.data.taskId });
    assert.equal(caseRestored.data.success, true);
    assert.ok(fs.readdirSync(root).includes('CaseName.txt'));
    const dotRename = await jsonRequest(port, 'POST', '/api/batch-rename', {
      root, dir: '', items: [{ from: '..', to: 'x.txt' }]
    });
    assert.equal(dotRename.data.success, false);
    assert.match(dotRename.data.error, /不能是 \. 或 \.\./);
    const nestedDir = path.join(sub, '嵌套');
    fs.mkdirSync(nestedDir);
    const selfMove = await jsonRequest(port, 'POST', '/api/move-entry', { root, from: sub, toDir: nestedDir });
    assert.equal(selfMove.data.success, false);
    assert.match(selfMove.data.error, /自身内部/);
    const protectedMove = await jsonRequest(port, 'POST', '/api/move-entry', { root, from: path.join(logDir, '2020-01-01.log'), toDir: root });
    assert.equal(protectedMove.data.success, false);
    assert.match(protectedMove.data.error, /系统数据/);
    const protectedRename = await jsonRequest(port, 'POST', '/api/batch-rename', {
      root, dir: '操作日志', items: [{ from: '2020-01-01.log', to: 'renamed.log' }]
    });
    assert.equal(protectedRename.data.success, false);
    assert.match(protectedRename.data.error, /系统数据/);
    const protectedRevokedRename = await jsonRequest(port, 'POST', '/api/batch-rename', {
      root, dir: '撤回文件夹', items: [{ from: '旧音频.wav', to: '新音频.wav' }]
    });
    assert.equal(protectedRevokedRename.data.success, false);
    assert.match(protectedRevokedRename.data.error, /系统数据/);
    const protectedRevokedMove = await jsonRequest(port, 'POST', '/api/move-entry', { root, from: path.join(revokedDir, '旧音频.wav'), toDir: root });
    assert.equal(protectedRevokedMove.data.success, false);
    assert.match(protectedRevokedMove.data.error, /系统数据/);
    const protectedMoveIntoRevoked = await jsonRequest(port, 'POST', '/api/move-entry', { root, from: path.join(root, '第1集.txt'), toDir: revokedDir });
    assert.equal(protectedMoveIntoRevoked.data.success, false);
    assert.match(protectedMoveIntoRevoked.data.error, /系统数据/);

    const moved = await jsonRequest(port, 'POST', '/api/move-entry', { root, from: path.join(root, '第1集.txt'), toDir: sub });
    assert.equal(moved.data.success, true);
    assert.equal(fs.existsSync(path.join(sub, '第1集.txt')), true);
    const restoredMove = await jsonRequest(port, 'POST', '/api/restore-task', { root, taskId: moved.data.taskId });
    assert.equal(restoredMove.data.success, true);
    assert.equal(fs.existsSync(path.join(root, '第1集.txt')), true);

    const evilTaskDir = path.join(root, '备份文件夹', 'evil-task');
    fs.mkdirSync(evilTaskDir, { recursive: true });
    fs.writeFileSync(path.join(evilTaskDir, 'manifest.json'), JSON.stringify({
      taskId: 'evil-task',
      type: 'remove-content',
      createdAt: new Date().toISOString(),
      items: [{ originalRelativePath: 'a.docx', backupRelativePath: '../outside.txt', status: 'backup-ready' }]
    }, null, 2), 'utf8');
    const inspect = await jsonRequest(port, 'GET', `/api/backups-inspect?root=${encodeURIComponent(root)}`);
    assert.equal(inspect.data.success, true);
    assert.ok(Array.isArray(inspect.data.data.tasks));
    assert.ok(inspect.data.data.issues.some(issue => issue.taskId === 'evil-task' && /缺少 1 个备份文件/.test(issue.issue)));
    const backup = await jsonRequest(port, 'POST', '/api/root-backup', { root });
    assert.equal(backup.data.success, true);
    assert.equal(backup.data.verified, true);
    assert.ok(fs.existsSync(path.join(root, '备份文件夹', backup.data.fileName)));
    const cleanup = await jsonRequest(port, 'POST', '/api/backups-cleanup', { root, mode: 'restored' });
    assert.equal(cleanup.data.success, true);
    assert.ok(cleanup.data.removed >= 2);

    const logExport = await fetch(`http://127.0.0.1:${port}/api/logs-export?root=${encodeURIComponent(root)}`);
    assert.equal(logExport.status, 200);
    assert.match(await logExport.text(), /旧日志/);
    const logCleanup = await jsonRequest(port, 'POST', '/api/logs-cleanup', { root, days: 30 });
    assert.equal(logCleanup.data.success, true);
    assert.deepEqual(logCleanup.data.removed, ['2020-01-01.log']);

    const clientError = await jsonRequest(port, 'POST', '/api/client-error', { message: '测试前端错误', source: 'unit-test' });
    assert.equal(clientError.data.success, true);
  } finally {
    await closeServer(server);
    try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (e) {}
  }
});
