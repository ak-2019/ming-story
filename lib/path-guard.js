const fs = require('fs');
const path = require('path');
const { DEFAULT_ROOT } = require('../config');

function toPosix(filePath) {
  return filePath.replace(/\\/g, '/');
}

function isSamePath(left, right) {
  const normalize = value => {
    const resolved = path.resolve(value);
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  };
  return normalize(left) === normalize(right);
}

function resolveRoot(inputRoot) {
  const requested = path.resolve(inputRoot || DEFAULT_ROOT);
  if (!fs.existsSync(requested) || !fs.statSync(requested).isDirectory()) {
    throw new Error('管理目录不存在或不是文件夹');
  }
  return fs.realpathSync(requested);
}

function assertWithinRoot(rootDir, targetPath, options = {}) {
  const { mustExist = true, type } = options;
  const realRoot = fs.realpathSync(rootDir);
  const resolvedTarget = path.resolve(targetPath);
  const targetExists = fs.existsSync(resolvedTarget);
  if (mustExist && !targetExists) throw new Error('目标路径不存在');

  let checkedTarget;
  if (targetExists) {
    checkedTarget = fs.realpathSync(resolvedTarget);
  } else {
    const missingParts = [];
    let existingAncestor = resolvedTarget;
    while (!fs.existsSync(existingAncestor)) {
      const parent = path.dirname(existingAncestor);
      if (parent === existingAncestor) throw new Error('无法解析目标路径');
      missingParts.unshift(path.basename(existingAncestor));
      existingAncestor = parent;
    }
    checkedTarget = path.join(fs.realpathSync(existingAncestor), ...missingParts);
  }
  const relative = path.relative(realRoot, checkedTarget);

  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error('目标路径超出当前管理目录');
  }

  if (mustExist && type) {
    const stats = fs.statSync(checkedTarget);
    if (type === 'file' && !stats.isFile()) throw new Error('目标不是文件');
    if (type === 'directory' && !stats.isDirectory()) throw new Error('目标不是文件夹');
  }

  return checkedTarget;
}

module.exports = {
  toPosix,
  isSamePath,
  resolveRoot,
  assertWithinRoot
};
