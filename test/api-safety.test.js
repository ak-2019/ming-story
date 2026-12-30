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
    for (const pathname of ['/', '/styles.css', '/app.js', '/data/chronology.json', '/data/episode-map.json']) {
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
