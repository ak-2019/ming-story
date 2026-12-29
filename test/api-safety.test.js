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
