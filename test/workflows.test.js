const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const test = require('node:test');
const mammoth = require('mammoth');
const XLSX = require('xlsx');
const { app } = require('../server');
const {
  closeServer,
  createDocxBuffer,
  jsonRequest,
  makeTempDir,
  serverPort,
  ssePost,
  startAppServer
} = require('../test-support/helpers');

test('统计概览按模块、剧集标记和音频类型正确分类', async t => {
  const root = makeTempDir();
  const normalEpisodeDir = path.join(root, '万历回照第 1 集');
  const normalEncoreDir = path.join(root, '返场素材');
  const backupEpisodeDir = path.join(root, '备份文件夹', '万历回照第2集备份');
  const revokedDir = path.join(root, '撤回文件夹', '已撤回');
  const excludedLogDir = path.join(root, '操作日志', '第9集日志');
  const excludedDependencyDir = path.join(root, 'node_modules', '第8集依赖');
  const hiddenDir = path.join(root, '.archive', '第7集');
  [normalEpisodeDir, normalEncoreDir, backupEpisodeDir, revokedDir, excludedLogDir, excludedDependencyDir, hiddenDir]
    .forEach(directory => fs.mkdirSync(directory, { recursive: true }));

  fs.writeFileSync(path.join(normalEpisodeDir, '万历回照第 1 集.docx'), 'word-body');
  fs.writeFileSync(path.join(normalEpisodeDir, '万历回照第1集.wav'), 'audio-body');
  fs.writeFileSync(path.join(normalEncoreDir, '规则之下.wav'), 'normal-encore');
  fs.writeFileSync(path.join(normalEncoreDir, '王朝之槛（撤回）.mp3'), 'revoked-encore-normal-folder');
  fs.writeFileSync(path.join(normalEncoreDir, '随手录音.m4a'), 'normal-untagged-audio');
  fs.writeFileSync(path.join(normalEncoreDir, '~$第3集.docx'), 'word-temp');
  fs.writeFileSync(path.join(backupEpisodeDir, '万历回照第2集.doc'), 'word-backup');
  fs.writeFileSync(path.join(backupEpisodeDir, '万历回照第2集.flac'), 'audio-backup');
  fs.writeFileSync(path.join(revokedDir, '进退之间（撤回）.ogg'), 'revoked-encore-revoked-folder');
  fs.writeFileSync(path.join(excludedLogDir, '第9集.docx'), 'excluded-log');
  fs.writeFileSync(path.join(excludedDependencyDir, '第8集.wav'), 'excluded-dependency');
  fs.writeFileSync(path.join(hiddenDir, '第7集.wav'), 'excluded-hidden');

  const server = await startAppServer(app);
  t.after(async () => {
    await closeServer(server);
    fs.rmSync(root, { recursive: true, force: true });
  });

  const result = await ssePost(serverPort(server), '/api/dashboard-stats', { root });
  assert.equal(result.success, true);
  assert.equal(result.scannedFiles, 8);
  assert.equal(result.scannedDirectories, 7);
  assert.equal(result.excludedDirectories, 2);
  const byteLength = values => values.reduce((sum, value) => sum + Buffer.byteLength(value), 0);
  assert.deepEqual(result.modules.normal, {
    files: 5,
    directories: 2,
    bytes: byteLength(['word-body', 'audio-body', 'normal-encore', 'revoked-encore-normal-folder', 'normal-untagged-audio'])
  });
  assert.deepEqual(result.modules.backup, {
    files: 2,
    directories: 2,
    bytes: byteLength(['word-backup', 'audio-backup'])
  });
  assert.deepEqual(result.modules.revoked, {
    files: 1,
    directories: 2,
    bytes: byteLength(['revoked-encore-revoked-folder'])
  });
  assert.deepEqual(result.episodes.folders, { total: 2, normal: 1, backup: 1, revoked: 0 });
  assert.deepEqual(result.episodes.wordDocuments, { total: 2, normal: 1, backup: 1, revoked: 0 });
  assert.deepEqual(result.audio, {
    total: 6,
    bytes: byteLength(['audio-body', 'normal-encore', 'revoked-encore-normal-folder', 'normal-untagged-audio', 'audio-backup', 'revoked-encore-revoked-folder']),
    body: 2,
    normalEncore: 2,
    revokedEncore: 2,
    modules: {
      normal: {
        total: 4,
        bytes: byteLength(['audio-body', 'normal-encore', 'revoked-encore-normal-folder', 'normal-untagged-audio']),
        body: 1,
        normalEncore: 2,
        revokedEncore: 1
      },
      backup: {
        total: 1,
        bytes: byteLength(['audio-backup']),
        body: 1,
        normalEncore: 0,
        revokedEncore: 0
      },
      revoked: {
        total: 1,
        bytes: byteLength(['revoked-encore-revoked-folder']),
        body: 0,
        normalEncore: 0,
        revokedEncore: 1
      }
    }
  });
});

test('音频扫描、整理和一键撤回保持完整', async t => {
  const root = makeTempDir();
  const file = path.join(root, '第一集撤回.mp3');
  fs.writeFileSync(file, Buffer.from('test-audio'));
  const server = await startAppServer(app);
  t.after(async () => {
    await closeServer(server);
    fs.rmSync(root, { recursive: true, force: true });
  });

  const scan = await ssePost(serverPort(server), '/api/scan-revoked-audio', { root });
  assert.equal(scan.success, true);
  assert.equal(scan.data.length, 1);
  assert.match(scan.data[0].sha256, /^[a-f0-9]{64}$/);

  const move = await ssePost(serverPort(server), '/api/move-revoked', { root, items: scan.data });
  assert.deepEqual(move.summary, { success: 1, skipped: 0, failed: 0 });
  assert.equal(fs.existsSync(file), false);
  assert.equal(move.restorable, true);

  const restore = await jsonRequest(serverPort(server), 'POST', '/api/restore-task', { root, taskId: move.taskId });
  assert.equal(restore.data.success, true);
  assert.deepEqual(restore.data.summary, { success: 1, skipped: 0, failed: 0 });
  assert.equal(fs.readFileSync(file, 'utf8'), 'test-audio');
});

test('同大小同时间但内容变化的音频不会使用过期扫描结果移动', async t => {
  const root = makeTempDir();
  const file = path.join(root, '第二集撤回.mp3');
  fs.writeFileSync(file, 'AAAA');
  const server = await startAppServer(app);
  t.after(async () => {
    await closeServer(server);
    fs.rmSync(root, { recursive: true, force: true });
  });

  const scan = await ssePost(serverPort(server), '/api/scan-revoked-audio', { root });
  const candidate = scan.data[0];
  fs.writeFileSync(file, 'BBBB');
  fs.utimesSync(file, new Date(candidate.mtimeMs), new Date(candidate.mtimeMs));

  const move = await ssePost(serverPort(server), '/api/move-revoked', { root, items: [candidate] });
  assert.deepEqual(move.summary, { success: 0, skipped: 1, failed: 0 });
  assert.equal(fs.readFileSync(file, 'utf8'), 'BBBB');
});

test('Word 修改前备份并可恢复原内容', async t => {
  const root = makeTempDir();
  const file = path.join(root, '故事.docx');
  const original = await createDocxBuffer(['开场', '返场故事 撤回', '不应保留']);
  fs.writeFileSync(file, original);
  const server = await startAppServer(app);
  t.after(async () => {
    await closeServer(server);
    fs.rmSync(root, { recursive: true, force: true });
  });

  const scan = await ssePost(serverPort(server), '/api/find-keywords', { root });
  assert.equal(scan.success, true);
  assert.equal(scan.data.length, 1);

  const remove = await ssePost(serverPort(server), '/api/remove-content', { root, items: scan.data });
  assert.deepEqual(remove.summary, { success: 1, skipped: 0, failed: 0 });
  assert.equal(remove.restorable, true);
  const changedText = await mammoth.extractRawText({ buffer: fs.readFileSync(file) });
  assert.equal(changedText.value.includes('返场故事'), false);
  assert.equal(changedText.value.includes('不应保留'), false);

  const restore = await jsonRequest(serverPort(server), 'POST', '/api/restore-task', { root, taskId: remove.taskId });
  assert.equal(restore.data.success, true);
  assert.equal(fs.readFileSync(file).equals(original), true);
});

test('Word 安装失败且临时原文件丢失时仍保留任务并可恢复', async t => {
  const root = makeTempDir();
  const file = path.join(root, '异常故事.docx');
  const original = await createDocxBuffer(['开场', '返场故事 撤回', '不应保留']);
  fs.writeFileSync(file, original);
  const server = await startAppServer(app);
  t.after(async () => {
    await closeServer(server);
    fs.rmSync(root, { recursive: true, force: true });
  });

  const scan = await ssePost(serverPort(server), '/api/find-keywords', { root });
  assert.equal(scan.success, true);
  assert.equal(scan.data.length, 1);

  const originalRenameSync = fs.renameSync;
  let remove;
  fs.renameSync = function(source, destination) {
    const sourceText = String(source);
    if (destination === file && sourceText.startsWith(`${file}.ming-story-word-remove-`) && sourceText.endsWith('.tmp')) {
      const rollbackPath = `${sourceText.slice(0, -4)}.original`;
      fs.unlinkSync(rollbackPath);
      const error = new Error('模拟新文件安装失败');
      error.code = 'EACCES';
      throw error;
    }
    return originalRenameSync.apply(this, arguments);
  };
  try {
    remove = await ssePost(serverPort(server), '/api/remove-content', { root, items: scan.data });
  } finally {
    fs.renameSync = originalRenameSync;
  }

  assert.deepEqual(remove.summary, { success: 0, skipped: 0, failed: 1 });
  assert.equal(remove.restorable, true);
  assert.equal(fs.existsSync(file), false);
  const manifestPath = path.join(root, '备份文件夹', remove.taskId, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert.equal(manifest.items[0].status, 'recovery-required');

  const restore = await jsonRequest(serverPort(server), 'POST', '/api/restore-task', { root, taskId: remove.taskId });
  assert.equal(restore.data.success, true);
  assert.deepEqual(restore.data.summary, { success: 1, skipped: 0, failed: 0 });
  assert.equal(fs.readFileSync(file).equals(original), true);
});

test('恢复中断的 Word 修改后清理临时原文件', async t => {
  const root = makeTempDir();
  const taskId = 'word-remove-recovery-test';
  const relativeFile = '故事.docx';
  const file = path.join(root, relativeFile);
  const backupRelativePath = path.join('备份文件夹', taskId, 'files', relativeFile);
  const backupPath = path.join(root, backupRelativePath);
  const recoveryPath = `${file}.ming-story-${taskId}.original`;
  const manifestPath = path.join(root, '备份文件夹', taskId, 'manifest.json');
  const original = await createDocxBuffer(['原内容']);
  fs.mkdirSync(path.dirname(backupPath), { recursive: true });
  fs.writeFileSync(backupPath, original);
  fs.writeFileSync(recoveryPath, original);
  fs.writeFileSync(manifestPath, JSON.stringify({
    version: 2,
    taskId,
    type: 'remove-content',
    createdAt: new Date().toISOString(),
    items: [{
      originalRelativePath: relativeFile,
      backupRelativePath: backupRelativePath.replace(/\\/g, '/'),
      recoveryRelativePath: path.relative(root, recoveryPath).replace(/\\/g, '/'),
      status: 'recovery-required'
    }]
  }, null, 2), 'utf8');

  const server = await startAppServer(app);
  t.after(async () => {
    await closeServer(server);
    fs.rmSync(root, { recursive: true, force: true });
  });

  const restore = await jsonRequest(serverPort(server), 'POST', '/api/restore-task', { root, taskId });
  assert.equal(restore.data.success, true);
  assert.deepEqual(restore.data.summary, { success: 1, skipped: 0, failed: 0 });
  assert.equal(fs.readFileSync(file).equals(original), true);
  assert.equal(fs.existsSync(recoveryPath), false);

  const savedManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert.equal(savedManifest.items[0].status, 'restored');
  assert.equal(savedManifest.items[0].recoveryRelativePath, undefined);
});

test('音频预览返回文件信息并安全支持分段播放', async t => {
  const root = makeTempDir();
  const file = path.join(root, '测试音频.mp3');
  const wavFile = path.join(root, '测试音频.wav');
  const textFile = path.join(root, '不是音频.txt');
  const outsideFile = path.join(path.dirname(root), `${path.basename(root)}-outside.mp3`);
  fs.writeFileSync(file, Buffer.from('0123456789'));
  fs.writeFileSync(wavFile, Buffer.from('RIFF-test'));
  fs.writeFileSync(textFile, 'text');
  fs.writeFileSync(outsideFile, 'outside');
  const server = await startAppServer(app);
  t.after(async () => {
    await closeServer(server);
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outsideFile, { force: true });
  });

  const previewRoute = `/api/preview?root=${encodeURIComponent(root)}&path=${encodeURIComponent(file)}`;
  const preview = await jsonRequest(serverPort(server), 'GET', previewRoute);
  assert.equal(preview.data.success, true);
  assert.equal(preview.data.type, 'audio');
  assert.equal(preview.data.format, 'MP3');
  assert.equal(preview.data.mimeType, 'audio/mpeg');
  assert.equal(preview.data.size, 10);
  assert.equal(preview.data.formatDetails, undefined);

  const wavPreviewRoute = `/api/preview?root=${encodeURIComponent(root)}&path=${encodeURIComponent(wavFile)}`;
  const wavPreview = await jsonRequest(serverPort(server), 'GET', wavPreviewRoute);
  assert.equal(wavPreview.data.success, true);
  assert.equal(wavPreview.data.format, 'WAV');
  assert.match(wavPreview.data.formatDetails.introduction, /未压缩的 PCM/);
  assert.match(wavPreview.data.formatDetails.comparison, /MP3、AAC、M4A/);
  assert.match(wavPreview.data.formatDetails.comparison, /FLAC/);

  const mediaUrl = `http://127.0.0.1:${serverPort(server)}/api/media?root=${encodeURIComponent(root)}&path=${encodeURIComponent(file)}`;
  const rangeResponse = await fetch(mediaUrl, { headers: { Range: 'bytes=2-5' } });
  assert.equal(rangeResponse.status, 206);
  assert.equal(rangeResponse.headers.get('accept-ranges'), 'bytes');
  assert.equal(rangeResponse.headers.get('content-range'), 'bytes 2-5/10');
  assert.equal(rangeResponse.headers.get('content-length'), '4');
  assert.equal(rangeResponse.headers.get('content-type'), 'audio/mpeg');
  assert.equal(Buffer.from(await rangeResponse.arrayBuffer()).toString(), '2345');

  const suffixResponse = await fetch(mediaUrl, { headers: { Range: 'bytes=-3' } });
  assert.equal(suffixResponse.status, 206);
  assert.equal(Buffer.from(await suffixResponse.arrayBuffer()).toString(), '789');

  const invalidRange = await fetch(mediaUrl, { headers: { Range: 'bytes=20-30' } });
  assert.equal(invalidRange.status, 416);
  assert.equal(invalidRange.headers.get('content-range'), 'bytes */10');

  const textUrl = `http://127.0.0.1:${serverPort(server)}/api/media?root=${encodeURIComponent(root)}&path=${encodeURIComponent(textFile)}`;
  assert.equal((await fetch(textUrl)).status, 415);
  const outsideUrl = `http://127.0.0.1:${serverPort(server)}/api/media?root=${encodeURIComponent(root)}&path=${encodeURIComponent(outsideFile)}`;
  assert.equal((await fetch(outsideUrl)).status, 400);

  const page = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(page, /id="audioPlaybackRate"/);
  assert.match(page, /class="audio-speed-symbol"/);
  assert.match(page, /class="audio-speed-label"/);
  for (const rate of ['0.5', '0.75', '1', '1.25', '1.5', '2']) {
    assert.match(page, new RegExp(`option value=\"${rate.replace('.', '\\.')}\"`));
  }
  assert.match(page, /player\.defaultPlaybackRate = rate/);
  assert.match(page, /player\.playbackRate = rate/);
  const durationFunction = page.match(/function formatAudioDuration\(seconds\) \{([\s\S]*?)\n    \}\n\n    function initAudioPreview/);
  assert.ok(durationFunction, '未找到音频时长格式化函数');
  const formatAudioDuration = new Function('seconds', durationFunction[1]);
  assert.equal(formatAudioDuration(35.9), '35 秒');
  assert.equal(formatAudioDuration(125), '2 分 05 秒');
  assert.equal(formatAudioDuration(3723), '1 小时 02 分 03 秒');
});

test('Excel 可在浏览器中预览并转义单元格内容', async t => {
  const root = makeTempDir();
  const file = path.join(root, '表格.xlsx');
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
    ['姓名', '说明'],
    ['张三', '<script>alert("x")</script> & 测试']
  ]), '名单');
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([['第二页']]), '补充');
  XLSX.writeFile(workbook, file);
  const server = await startAppServer(app);
  t.after(async () => {
    await closeServer(server);
    fs.rmSync(root, { recursive: true, force: true });
  });

  const route = `/api/preview?root=${encodeURIComponent(root)}&path=${encodeURIComponent(file)}`;
  const result = await jsonRequest(serverPort(server), 'GET', route);
  assert.equal(result.data.success, true);
  assert.equal(result.data.type, 'excel');
  assert.deepEqual(Object.keys(result.data.data), ['名单', '补充']);
  assert.match(result.data.data['名单'], /&lt;script&gt;alert\(&quot;x&quot;\)&lt;\/script&gt; &amp; 测试/);
  assert.equal(result.data.data['名单'].includes('<script>'), false);
  assert.match(result.data.styled['补充'], /第二页/);
});

test('Excel 超出行数上限时会停止预览', async t => {
  const root = makeTempDir();
  const file = path.join(root, '超出行数.xlsx');
  const workbook = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([['内容']]);
  sheet['!ref'] = 'A1:A10001';
  XLSX.utils.book_append_sheet(workbook, sheet, '超出行数');
  XLSX.writeFile(workbook, file);
  const server = await startAppServer(app);
  t.after(async () => {
    await closeServer(server);
    fs.rmSync(root, { recursive: true, force: true });
  });

  const route = `/api/preview?root=${encodeURIComponent(root)}&path=${encodeURIComponent(file)}`;
  const result = await jsonRequest(serverPort(server), 'GET', route);
  assert.equal(result.data.success, false);
  assert.match(result.data.error, /内容过大/);
});

test('知行合一牌匾复用同一组件且页面脚本可编译', () => {
  const page = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const inlineScripts = [...page.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)]
    .map(match => match[1])
    .filter(script => script.trim());

  assert.match(page, /id="brandMottoButton"[^>]+data-action="open-motto"/);
  assert.doesNotMatch(page, /\son(?:click|change|input|keydown)="/);
  assert.match(page, /id="welcomeMottoMount"/);
  assert.match(page, /id="overlayMottoMount"/);
  assert.equal((page.match(/function createMottoPlaque\(/g) || []).length, 1);
  assert.equal((page.match(/function emitMottoSparks\(/g) || []).length, 1);
  assert.equal((page.match(/function emitMottoSparkTrail\(/g) || []).length, 1);
  assert.match(page, /welcomeMount\.replaceChildren\(createMottoPlaque\('compact'\)\)/);
  assert.match(page, /overlayMount\.replaceChildren\(createMottoPlaque\(\)\)/);
  assert.match(page, /background:\s*transparent/);
  assert.match(page, /for \(const cornerName of \['top-left', 'top-right', 'bottom-left', 'bottom-right'\]\)/);
  assert.match(page, /for \(const crestPosition of \['top', 'bottom'\]\)/);
  assert.doesNotMatch(page, /motto-plaque-pattern/);
  assert.match(page, /emitMottoSparkTrail\(cx, cy, targetX, targetY/);
  assert.match(page, /animation:\s*motto-word-fly 2\.4s/);
  assert.match(page, /duration:\s*1400/);
  assert.ok(inlineScripts.length > 0, '未找到页面内联脚本');
  for (const script of inlineScripts) {
    assert.doesNotThrow(() => new Function(script), '页面内联脚本存在语法错误');
  }
});
