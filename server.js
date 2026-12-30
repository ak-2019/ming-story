const express = require('express');
const path = require('path');
const fs = require('fs');
const http = require('http');
const mammoth = require('mammoth');
const XLSX = require('xlsx');
const JSZip = require('jszip');
const crypto = require('crypto');

const app = express();
const {
  HOST,
  START_PORT,
  MAX_PORT,
  STATE_FILE,
  ERROR_LOG,
  DEFAULT_ROOT,
  AUDIO_MIME_TYPES,
  AUDIO_FORMAT_DETAILS,
  AUDIO_EXTENSIONS,
  WORD_EXTENSIONS,
  EPISODE_NAME_PATTERN,
  SKIPPED_DIRECTORIES,
  DASHBOARD_SKIPPED_DIRECTORIES,
  PREVIEW_LIMITS,
  EXCEL_PREVIEW_LIMITS,
  TREE_PAGE_SIZE,
  TREE_ENTRY_LIMIT,
  TREE_CACHE_TTL_MS,
  TREE_CACHE_MAX_DIRECTORIES,
  TREE_STAT_CONCURRENCY,
  LOG_VIEW_LIMIT,
  LOG_VIEW_MAX_LINES,
  OFFICE_ZIP_LIMITS,
  PDF_PREVIEW_LIMIT,
  ZIP_PREVIEW_LIMIT,
  SEARCH_CONTENT_LIMIT
} = require('./config');
const { toPosix, resolveRoot, assertWithinRoot, isSamePath } = require('./lib/path-guard');
const { openSseStream } = require('./lib/sse');
const SHUTDOWN_TOKEN = crypto.randomBytes(24).toString('hex');
const SERVER_CODE_MTIME_MS = (() => {
  try { return Math.trunc(fs.statSync(__filename).mtimeMs); } catch (e) { return 0; }
})();

const directoryEntryCache = new Map();
const episodeScanCache = new Map();
const EPISODE_SCAN_CACHE_MAX = 500;
const activeTaskLocks = new Set();
let activeMutationCount = 0;
let shutdownPending = false;

class FileChangedError extends Error {
  constructor(message = '文件在处理期间发生变化，请重新扫描') {
    super(message);
    this.name = 'FileChangedError';
    this.code = 'FILE_CHANGED';
  }
}

app.use(express.json({ limit: '1mb' }));
app.use((req, res, next) => {
  if (shutdownPending && ['/api/move-revoked', '/api/remove-content', '/api/restore-task', '/api/batch-rename', '/api/move-entry', '/api/root-backup', '/api/backups-cleanup', '/api/logs-cleanup'].includes(req.path)) {
    return res.status(503).json({ success: false, code: 'SERVER_STOPPING', error: '服务正在停止，未开始新的文件操作' });
  }
  next();
});
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));
app.get('/styles.css', (req, res) => res.sendFile(path.join(__dirname, 'styles.css')));
app.use('/app', express.static(path.join(__dirname, 'app'), { dotfiles: 'deny', index: false }));
app.use('/libs', express.static(path.join(__dirname, 'libs'), { dotfiles: 'deny' }));
app.use('/data', express.static(path.join(__dirname, 'data'), { dotfiles: 'deny', index: false }));

const YIELD_EVERY_FILES = 50;

function yieldToEventLoop() {
  return new Promise(resolve => setImmediate(resolve));
}

function isIgnoredEntryName(name) {
  return name.startsWith('.') || name.startsWith('~$');
}

function isProjectDirectory(fullPath) {
  return isSamePath(fullPath, __dirname);
}

function createTaskId(prefix) {
  const stamp = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 17);
  return `${prefix}-${stamp}-${crypto.randomBytes(3).toString('hex')}`;
}

function normalizeTaskId(taskId) {
  if (!/^[a-zA-Z0-9_-]+$/.test(taskId || '')) throw new Error('任务编号无效');
  return taskId;
}

function taskLockKey(rootDir, taskId) {
  const rootKey = process.platform === 'win32' ? rootDir.toLowerCase() : rootDir;
  return `${rootKey}\n${normalizeTaskId(taskId)}`;
}

function acquireTaskLock(rootDir, taskId) {
  const key = taskLockKey(rootDir, taskId);
  if (activeTaskLocks.has(key)) {
    const error = new Error('该任务正在处理中，请等待当前操作完成后再重试');
    error.code = 'TASK_BUSY';
    throw error;
  }
  activeTaskLocks.add(key);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeTaskLocks.delete(key);
  };
}

function isTaskLocked(rootDir, taskId) {
  return activeTaskLocks.has(taskLockKey(rootDir, taskId));
}

function beginMutation() {
  activeMutationCount++;
  let finished = false;
  return () => {
    if (finished) return;
    finished = true;
    activeMutationCount = Math.max(0, activeMutationCount - 1);
  };
}

function fileVersion(stats) {
  return { size: stats.size, mtime: stats.mtime, mtimeMs: Math.trunc(stats.mtimeMs) };
}

function sha256Buffer(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function hasValidSha256(value) {
  return typeof value === 'string' && /^[a-f0-9]{64}$/i.test(value);
}

function hashFileSha256(filePath, isCancelled) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath, { highWaterMark: 1024 * 1024 });
    stream.on('data', chunk => {
      if (isCancelled && isCancelled()) {
        const error = new Error('扫描已取消');
        error.code = 'SCAN_CANCELLED';
        stream.destroy(error);
        return;
      }
      hash.update(chunk);
    });
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

async function loadOfficeZip(buffer, label) {
  const zip = await JSZip.loadAsync(buffer);
  let entryCount = 0;
  let totalUncompressed = 0;
  for (const entry of Object.values(zip.files)) {
    if (entry.dir) continue;
    entryCount++;
    if (entryCount > OFFICE_ZIP_LIMITS.entries) {
      throw new Error(`${label} 内部文件过多，已停止处理以保护程序`);
    }
    const size = Number(entry._data && entry._data.uncompressedSize);
    if (!Number.isFinite(size) || size < 0) {
      throw new Error(`${label} 内部结构异常，无法确认解压后大小`);
    }
    if (size > OFFICE_ZIP_LIMITS.singleEntry) {
      throw new Error(`${label} 单个内部文件解压后过大，已停止处理以保护程序`);
    }
    totalUncompressed += size;
    if (totalUncompressed > OFFICE_ZIP_LIMITS.totalUncompressed) {
      throw new Error(`${label} 解压后内容超过 200 MB，已停止处理以保护程序`);
    }
  }
  return zip;
}

function escapeHtmlText(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getPreviewKind(ext) {
  if (ext === '.docx') return 'word';
  if (ext === '.xlsx' || ext === '.xls') return 'excel';
  if (AUDIO_EXTENSIONS.has(ext)) return 'audio';
  if (['.txt', '.md', '.json', '.csv', '.log', '.xml', '.html', '.css', '.js'].includes(ext)) return 'text';
  if (['.png', '.jpg', '.jpeg', '.gif', '.bmp', '.webp', '.svg'].includes(ext)) return 'image';
  return null;
}

function previewLimitMessage(kind, size, limit) {
  const labels = { word: 'Word', excel: 'Excel', text: '文本', image: '图片' };
  return `${labels[kind] || '文件'}过大（${Math.ceil(size / 1024 / 1024)} MB），浏览器预览上限为 ${Math.floor(limit / 1024 / 1024)} MB，请使用本地软件打开。`;
}

function parseAudioRange(rangeHeader, fileSize) {
  if (!rangeHeader) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(String(rangeHeader).trim());
  if (!match || (!match[1] && !match[2]) || fileSize <= 0) return undefined;

  let start;
  let end;
  if (!match[1]) {
    const suffixLength = Number(match[2]);
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) return undefined;
    start = Math.max(0, fileSize - suffixLength);
    end = fileSize - 1;
  } else {
    start = Number(match[1]);
    end = match[2] ? Number(match[2]) : fileSize - 1;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start) return undefined;
    end = Math.min(end, fileSize - 1);
  }
  if (start >= fileSize) return undefined;
  return { start, end };
}

function excelColumnLabel(columnIndex) {
  let label = '';
  let index = columnIndex;
  while (index >= 0) {
    label = String.fromCharCode(65 + (index % 26)) + label;
    index = Math.floor(index / 26) - 1;
  }
  return label;
}

function excelCellValue(cell) {
  if (!cell) return '';
  if (cell.t === 'd' && cell.v instanceof Date) {
    const date = cell.v;
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }
  if (cell.t === 'n' && cell.v != null && XLSX.SSF) {
    const format = String(cell.z || '').toLowerCase();
    if (format && ['y', 'm', 'd', '日', '年'].some(token => format.includes(token))) {
      try {
        const date = XLSX.SSF.parse_date_code(cell.v);
        if (date && date.y > 1899) {
          return `${date.y}-${String(date.m).padStart(2, '0')}-${String(date.d).padStart(2, '0')}`;
        }
      } catch (e) {}
    }
    return cell.w || String(cell.v);
  }
  return cell.w || (cell.v != null ? String(cell.v) : '');
}

function excelColor(color, fallback = '') {
  const rgb = color && typeof color.rgb === 'string' ? color.rgb.slice(-6) : '';
  return /^[a-f0-9]{6}$/i.test(rgb) ? `#${rgb}` : fallback;
}

function excelCellStyle(cell) {
  if (!cell || !cell.s) return '';
  const style = cell.s;
  const parts = [];
  if (style.alignment) {
    if (['center', 'right', 'left'].includes(style.alignment.horizontal)) {
      parts.push(`text-align:${style.alignment.horizontal}`);
    }
    const vertical = { center: 'middle', top: 'top', bottom: 'bottom' }[style.alignment.vertical];
    if (vertical) parts.push(`vertical-align:${vertical}`);
    if (style.alignment.wrapText) parts.push('white-space:normal', 'word-wrap:break-word');
  }
  if (style.font) {
    if (style.font.bold) parts.push('font-weight:bold');
    if (style.font.italic) parts.push('font-style:italic');
    if (style.font.underline) parts.push('text-decoration:underline');
    const fontSize = Number(style.font.sz);
    if (Number.isFinite(fontSize) && fontSize >= 6 && fontSize <= 72) parts.push(`font-size:${fontSize}pt`);
    const fontColor = excelColor(style.font.color);
    if (fontColor) parts.push(`color:${fontColor}`);
  }
  const fillColor = excelColor(style.fill && style.fill.fgColor);
  if (fillColor) parts.push(`background-color:${fillColor}`);
  if (style.border) {
    const borderStyle = border => {
      if (!border || !border.style) return '';
      const width = border.style === 'medium' ? '2px' : border.style === 'thick' ? '3px' : '1px';
      return `${width} solid ${excelColor(border.color, '#000000')}`;
    };
    for (const side of ['top', 'bottom', 'left', 'right']) {
      const value = borderStyle(style.border[side]);
      if (value) parts.push(`border-${side}:${value}`);
    }
  }
  return parts.join(';');
}

function renderExcelWorkbook(buffer) {
  const workbook = XLSX.read(buffer, {
    type: 'buffer',
    cellStyles: true,
    cellNF: true,
    cellDates: true
  });
  if (workbook.SheetNames.length > EXCEL_PREVIEW_LIMITS.sheets) {
    throw new Error(`Excel 工作表超过 ${EXCEL_PREVIEW_LIMITS.sheets} 个，请使用本地表格软件打开。`);
  }

  const sheets = Object.create(null);
  const styledSheets = Object.create(null);
  let totalCells = 0;
  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    let range;
    try {
      range = XLSX.utils.decode_range(sheet['!ref'] || 'A1');
    } catch (e) {
      throw new Error(`工作表“${sheetName}”范围异常，无法安全预览。`);
    }
    const validRange = Number.isInteger(range.s.r) && Number.isInteger(range.s.c)
      && Number.isInteger(range.e.r) && Number.isInteger(range.e.c)
      && range.s.r >= 0 && range.s.c >= 0 && range.e.r >= range.s.r && range.e.c >= range.s.c;
    if (!validRange) throw new Error(`工作表“${sheetName}”范围异常，无法安全预览。`);
    const rowCount = range.e.r - range.s.r + 1;
    const columnCount = range.e.c - range.s.c + 1;
    const cellCount = rowCount * columnCount;
    totalCells += cellCount;
    if (!Number.isSafeInteger(cellCount) || rowCount > EXCEL_PREVIEW_LIMITS.rowsPerSheet
      || columnCount > EXCEL_PREVIEW_LIMITS.columnsPerSheet || totalCells > EXCEL_PREVIEW_LIMITS.cellsTotal) {
      throw new Error(`工作表“${sheetName}”内容过大，浏览器最多预览 ${EXCEL_PREVIEW_LIMITS.cellsTotal} 个单元格，请使用本地表格软件打开。`);
    }

    const skipCells = new Set();
    const mergedCells = new Map();
    for (const merge of sheet['!merges'] || []) {
      const validMerge = merge && Number.isInteger(merge.s && merge.s.r) && Number.isInteger(merge.s && merge.s.c)
        && Number.isInteger(merge.e && merge.e.r) && Number.isInteger(merge.e && merge.e.c)
        && merge.s.r >= range.s.r && merge.s.c >= range.s.c && merge.e.r <= range.e.r && merge.e.c <= range.e.c
        && merge.e.r >= merge.s.r && merge.e.c >= merge.s.c;
      if (!validMerge) throw new Error(`工作表“${sheetName}”包含异常合并区域，无法安全预览。`);
      mergedCells.set(`${merge.s.r}_${merge.s.c}`, {
        rowspan: merge.e.r - merge.s.r + 1,
        colspan: merge.e.c - merge.s.c + 1
      });
      for (let row = merge.s.r; row <= merge.e.r; row++) {
        for (let column = merge.s.c; column <= merge.e.c; column++) {
          if (row !== merge.s.r || column !== merge.s.c) skipCells.add(`${row}_${column}`);
        }
      }
    }

    const columnWidths = new Map();
    (sheet['!cols'] || []).forEach((column, index) => {
      const width = Number(column && (column.wpx || (column.wch && column.wch * 7.5)));
      if (Number.isFinite(width) && width > 0) columnWidths.set(index, Math.min(800, Math.round(width)));
    });

    let readingHtml = '<table><tbody>';
    let styledHtml = '<table><thead><tr><th></th>';
    for (let column = range.s.c; column <= range.e.c; column++) {
      const width = columnWidths.get(column);
      const widthStyle = width ? ` style="width:${width}px;min-width:${width}px"` : '';
      styledHtml += `<th${widthStyle}>${excelColumnLabel(column)}</th>`;
    }
    styledHtml += '</tr></thead><tbody>';

    for (let row = range.s.r; row <= range.e.r; row++) {
      readingHtml += `<tr data-row="${row}">`;
      const rowHeight = Number(sheet['!rows'] && sheet['!rows'][row] && sheet['!rows'][row].hpx);
      const rowStyle = Number.isFinite(rowHeight) && rowHeight > 0 ? ` style="height:${Math.min(500, rowHeight)}px"` : '';
      styledHtml += `<tr${rowStyle}><th>${row + 1}</th>`;
      for (let column = range.s.c; column <= range.e.c; column++) {
        const cellKey = `${row}_${column}`;
        if (skipCells.has(cellKey)) continue;
        const address = XLSX.utils.encode_cell({ r: row, c: column });
        const cell = sheet[address];
        const value = escapeHtmlText(excelCellValue(cell));
        const merge = mergedCells.get(cellKey);
        let attributes = '';
        if (merge) {
          if (merge.rowspan > 1) attributes += ` rowspan="${merge.rowspan}"`;
          if (merge.colspan > 1) attributes += ` colspan="${merge.colspan}"`;
        }
        readingHtml += `<td${attributes}>${value}</td>`;
        const style = [excelCellStyle(cell), 'border:1px solid #d0d0d0', 'padding:3px 6px'].filter(Boolean).join(';');
        styledHtml += `<td${attributes} style="${style}">${value}</td>`;
      }
      readingHtml += '</tr>';
      styledHtml += '</tr>';
    }
    readingHtml += '</tbody></table>';
    styledHtml += '</tbody></table>';
    sheets[sheetName] = readingHtml;
    styledSheets[sheetName] = styledHtml;
  }
  return { sheets, styledSheets };
}

app.get('/api/health', (req, res) => {
  const address = req.socket.localPort;
  res.json({
    success: true,
    version: require('./package.json').version,
    host: HOST,
    port: address,
    defaultRoot: toPosix(DEFAULT_ROOT),
    projectDir: toPosix(__dirname),
    pid: process.pid,
    uptime: Math.round(process.uptime()),
    serverMtimeMs: SERVER_CODE_MTIME_MS
  });
});

app.post('/api/shutdown', (req, res) => {
  const remoteAddress = req.socket.remoteAddress || '';
  const isLocal = remoteAddress === '127.0.0.1' || remoteAddress === '::1' || remoteAddress === '::ffff:127.0.0.1';
  if (!isLocal || req.body.token !== SHUTDOWN_TOKEN) {
    return res.status(403).json({ success: false, error: '无权停止服务' });
  }
  if (activeMutationCount > 0) {
    return res.status(409).json({
      success: false,
      code: 'TASKS_RUNNING',
      error: `当前有 ${activeMutationCount} 个文件任务正在处理，请等待完成后再停止`
    });
  }
  shutdownPending = true;
  res.json({ success: true });
  setImmediate(shutdown);
});

// ========== 操作日志 ==========
function writeLog(rootDir, action, details) {
  const logDir = assertWithinRoot(rootDir, path.join(rootDir, '操作日志'), { mustExist: false });
  if (!fs.existsSync(logDir)) fs.mkdirSync(logDir, { recursive: true });
  const now = new Date();
  const dateStr = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0');
  const timeStr = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0') + ':' + String(now.getSeconds()).padStart(2, '0');
  const logFile = assertWithinRoot(rootDir, path.join(logDir, `${dateStr}.log`), { mustExist: false });
  const line = `[${timeStr}] [${action}] ${details}\n`;
  fs.appendFileSync(logFile, line, 'utf8');
}

function tryWriteLog(rootDir, action, details) {
  try {
    writeLog(rootDir, action, details);
    return '';
  } catch (e) {
    return `操作已完成，但日志写入失败：${e.message}`;
  }
}

async function readUtf8Tail(filePath, maxBytes, maxLines) {
  const stats = await fs.promises.stat(filePath);
  let content;
  let truncatedBySize = false;
  if (stats.size <= maxBytes) {
    content = await fs.promises.readFile(filePath, 'utf8');
  } else {
    const start = Math.max(0, stats.size - maxBytes);
    const length = stats.size - start;
    const buffer = Buffer.alloc(length);
    const handle = await fs.promises.open(filePath, 'r');
    let bytesRead = 0;
    try {
      ({ bytesRead } = await handle.read(buffer, 0, length, start));
    } finally {
      await handle.close();
    }
    content = buffer.subarray(0, bytesRead).toString('utf8');
    const firstLineBreak = content.indexOf('\n');
    if (firstLineBreak >= 0) content = content.slice(firstLineBreak + 1);
    truncatedBySize = true;
  }

  let truncatedByLines = false;
  const lines = content.split('\n');
  if (lines.length > maxLines) {
    content = lines.slice(-maxLines).join('\n');
    truncatedByLines = true;
  }
  return {
    content,
    truncated: truncatedBySize || truncatedByLines,
    truncatedBySize,
    truncatedByLines,
    totalSize: stats.size,
    loadedSize: Buffer.byteLength(content, 'utf8'),
    lineLimit: maxLines
  };
}

// ========== API: 获取操作日志列表 ==========
app.get('/api/logs', (req, res) => {
  try {
    const rootDir = resolveRoot(req.query.root);
    const logDir = assertWithinRoot(rootDir, path.join(rootDir, '操作日志'), { mustExist: false });
    if (!fs.existsSync(logDir)) {
      return res.json({ success: true, files: [] });
    }
    const files = fs.readdirSync(logDir)
      .filter(f => f.endsWith('.log'))
      .sort()
      .reverse();
    res.json({ success: true, files });
  } catch (e) {
    res.json({ success: false, error: e.message });
  }
});

// ========== API: 读取指定日志文件 ==========
app.get('/api/logs/:filename', async (req, res) => {
  try {
    const rootDir = resolveRoot(req.query.root);
    const filename = req.params.filename;
    if (path.basename(filename) !== filename || !filename.endsWith('.log')) {
      return res.json({ success: false, error: '日志文件名无效' });
    }
    const logDir = assertWithinRoot(rootDir, path.join(rootDir, '操作日志'), { mustExist: false });
    const logFile = assertWithinRoot(rootDir, path.join(logDir, filename), { mustExist: false });
    if (!fs.existsSync(logFile)) {
      return res.json({ success: false, error: '日志文件不存在' });
    }
    const result = await readUtf8Tail(logFile, LOG_VIEW_LIMIT, LOG_VIEW_MAX_LINES);
    res.json({ success: true, ...result, filename: req.params.filename, limit: LOG_VIEW_LIMIT });
  } catch (e) {
    res.json({ success: false, error: e.message });
  }
});

// ========== API: 搜索操作日志 ==========
app.get('/api/logs-search', async (req, res) => {
  try {
    const rootDir = resolveRoot(req.query.root);
    const query = String(req.query.q || '').trim().toLowerCase();
    if (!query) return res.json({ success: true, data: [] });
    const parsedLimit = Number.parseInt(req.query.limit || '12', 10);
    const limit = Number.isInteger(parsedLimit) && parsedLimit > 0 ? Math.min(parsedLimit, 30) : 12;
    const logDir = assertWithinRoot(rootDir, path.join(rootDir, '操作日志'), { mustExist: false });
    if (!fs.existsSync(logDir)) return res.json({ success: true, data: [] });
    const files = (await fs.promises.readdir(logDir))
      .filter(name => name.endsWith('.log'))
      .sort()
      .reverse()
      .slice(0, 10);
    const results = [];
    for (const filename of files) {
      const logFile = assertWithinRoot(rootDir, path.join(logDir, filename), { mustExist: false });
      if (!fs.existsSync(logFile)) continue;
      const { content } = await readUtf8Tail(logFile, LOG_VIEW_LIMIT, LOG_VIEW_MAX_LINES);
      const lines = String(content || '').split('\n');
      const entries = [];
      for (const line of lines) {
        if (!line.trim()) continue;
        const match = line.match(/^\[(\d{2}:\d{2}:\d{2})\]\s*\[([^\]]+)\]\s*([\s\S]*)$/);
        if (match) entries.push({ time: match[1], action: match[2], lines: [match[3].trim()] });
        else if (entries.length) entries[entries.length - 1].lines.push(line.trim());
        else entries.push({ time: '', action: '', lines: [line.trim()] });
      }
      for (let i = entries.length - 1; i >= 0 && results.length < limit; i--) {
        const entry = entries[i];
        const actionMatches = entry.action.toLowerCase().includes(query);
        const detailMatch = entry.lines.find(item => item.toLowerCase().includes(query));
        if (!actionMatches && !detailMatch) continue;
        const headerText = entry.lines[0] || '';
        const snippet = actionMatches ? headerText : (detailMatch || headerText || entry.action);
        results.push({
          file: filename,
          date: filename.replace(/\.log$/i, ''),
          time: entry.time,
          action: entry.action,
          text: snippet
        });
      }
      if (results.length >= limit) break;
    }
    res.json({ success: true, data: results });
  } catch (e) {
    res.json({ success: false, error: e.message });
  }
});

// ========== API 1: 按需获取一层目录 ==========
function directoryCacheKey(dirPath) {
  return process.platform === 'win32' ? dirPath.toLowerCase() : dirPath;
}

async function readDirectoryEntries(dirPath) {
  const beforeStats = await fs.promises.stat(dirPath);
  const directoryMtimeMs = Math.trunc(beforeStats.mtimeMs);
  const cacheKey = directoryCacheKey(dirPath);
  const cached = directoryEntryCache.get(cacheKey);
  if (cached && cached.directoryMtimeMs === directoryMtimeMs && Date.now() - cached.cachedAt <= TREE_CACHE_TTL_MS) {
    return { entries: cached.entries, directoryMtimeMs };
  }

  const entries = [];
  let inspected = 0;
  const directory = await fs.promises.opendir(dirPath);
  for await (const entry of directory) {
    inspected++;
    if (inspected > TREE_ENTRY_LIMIT) {
      const error = new Error(`该文件夹包含超过 ${TREE_ENTRY_LIMIT} 个项目。为避免程序卡死，请先用系统文件管理器拆分文件夹。`);
      error.code = 'DIRECTORY_TOO_LARGE';
      throw error;
    }
    if (inspected % 500 === 0) await new Promise(resolve => setImmediate(resolve));
    if (isIgnoredEntryName(entry.name) || entry.name === 'node_modules') continue;
    if (entry.isSymbolicLink() || (!entry.isDirectory() && !entry.isFile())) continue;
    if (path.resolve(dirPath, entry.name) === path.resolve(__dirname)) continue;
    entries.push(entry);
  }

  const afterStats = await fs.promises.stat(dirPath);
  const afterMtimeMs = Math.trunc(afterStats.mtimeMs);
  if (Math.abs(afterMtimeMs - directoryMtimeMs) > 1) {
    const error = new Error('目录内容已发生变化，请刷新目录后重试。');
    error.code = 'DIRECTORY_CHANGED';
    throw error;
  }

  entries.sort((a, b) => {
    if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
    return a.name.localeCompare(b.name, 'zh-CN');
  });
  directoryEntryCache.delete(cacheKey);
  directoryEntryCache.set(cacheKey, { entries, directoryMtimeMs, cachedAt: Date.now() });
  while (directoryEntryCache.size > TREE_CACHE_MAX_DIRECTORIES) {
    directoryEntryCache.delete(directoryEntryCache.keys().next().value);
  }
  return { entries, directoryMtimeMs };
}

async function mapWithConcurrency(items, concurrency, worker) {
  const results = new Array(items.length);
  let nextIndex = 0;
  async function run() {
    while (nextIndex < items.length) {
      const index = nextIndex++;
      results[index] = await worker(items[index], index);
    }
  }
  const workerCount = Math.min(Math.max(1, concurrency), items.length);
  await Promise.all(Array.from({ length: workerCount }, run));
  return results;
}

async function inspectTreeEntry(dirPath, rootPath, entry) {
  const fullPath = path.join(dirPath, entry.name);
  try {
    const stats = await fs.promises.lstat(fullPath);
    if (stats.isSymbolicLink()) return null;
    const common = {
      name: entry.name,
      path: toPosix(path.relative(rootPath, fullPath)),
      fullPath: toPosix(fullPath)
    };
    if (stats.isDirectory()) return { child: { ...common, type: 'directory', children: null, ...fileVersion(stats) } };
    if (stats.isFile()) return { child: { ...common, type: 'file', ext: path.extname(entry.name).toLowerCase(), ...fileVersion(stats) } };
    return null;
  } catch (e) {
    return { skipped: { path: toPosix(fullPath), error: e.message } };
  }
}

async function buildDirectoryLevel(dirPath, rootPath, offset = 0) {
  const skipped = [];
  const children = [];
  const { entries, directoryMtimeMs } = await readDirectoryEntries(dirPath);
  const safeOffset = Number.isInteger(offset) && offset >= 0 ? offset : 0;
  const pageEntries = entries.slice(safeOffset, safeOffset + TREE_PAGE_SIZE);
  const inspected = await mapWithConcurrency(pageEntries, TREE_STAT_CONCURRENCY, entry => inspectTreeEntry(dirPath, rootPath, entry));
  for (const result of inspected) {
    if (!result) continue;
    if (result.child) children.push(result.child);
    if (result.skipped) skipped.push(result.skipped);
  }

  return {
    node: {
      name: path.basename(dirPath),
      type: 'directory',
      path: toPosix(path.relative(rootPath, dirPath)),
      fullPath: toPosix(dirPath),
      children,
      pagination: {
        offset: safeOffset,
        limit: TREE_PAGE_SIZE,
        total: entries.length,
        hasMore: safeOffset + pageEntries.length < entries.length,
        nextOffset: safeOffset + pageEntries.length,
        directoryMtimeMs
      }
    },
    skipped
  };
}

app.get('/api/tree', async (req, res) => {
  try {
    const rootDir = resolveRoot(req.query.root);
    const requestedOffset = Number.parseInt(req.query.offset || '0', 10);
    const offset = Number.isInteger(requestedOffset) && requestedOffset >= 0 ? requestedOffset : 0;
    const requestedVersion = Number.parseInt(req.query.version || '', 10);
    const dirPath = req.query.path
      ? assertWithinRoot(rootDir, req.query.path, { type: 'directory' })
      : rootDir;
    if (offset > 0 && Number.isInteger(requestedVersion)) {
      const currentVersion = Math.trunc((await fs.promises.stat(dirPath)).mtimeMs);
      if (Math.abs(currentVersion - requestedVersion) > 1) {
        return res.json({ success: false, code: 'DIRECTORY_CHANGED', error: '目录内容已发生变化，请刷新目录后重试。' });
      }
    }
    const { node, skipped } = await buildDirectoryLevel(dirPath, rootDir, offset);
    if (offset > 0 && Number.isInteger(requestedVersion)
      && Math.abs(node.pagination.directoryMtimeMs - requestedVersion) > 1) {
      return res.json({ success: false, code: 'DIRECTORY_CHANGED', error: '目录内容已发生变化，请刷新目录后重试。' });
    }
    res.json({ success: true, data: node, root: toPosix(rootDir), skipped });
  } catch (e) {
    const code = ['DIRECTORY_CHANGED', 'DIRECTORY_TOO_LARGE'].includes(e.code) ? e.code : undefined;
    res.json({ success: false, code, error: e.message });
  }
});

// ========== API: 音频分段读取 ==========
app.get('/api/media', async (req, res) => {
  let fileSize = 0;
  try {
    const rootDir = resolveRoot(req.query.root);
    if (!req.query.path) return res.status(400).end();
    const filePath = assertWithinRoot(rootDir, req.query.path, { type: 'file' });
    const ext = path.extname(filePath).toLowerCase();
    if (!AUDIO_EXTENSIONS.has(ext)) return res.status(415).end();

    const stats = await fs.promises.stat(filePath);
    fileSize = stats.size;
    const range = parseAudioRange(req.headers.range, fileSize);
    if (req.headers.range && !range) {
      res.setHeader('Content-Range', `bytes */${fileSize}`);
      return res.status(416).end();
    }

    const start = range ? range.start : 0;
    const end = range ? range.end : Math.max(0, fileSize - 1);
    const contentLength = fileSize === 0 ? 0 : end - start + 1;
    res.set({
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
      'Content-Type': AUDIO_MIME_TYPES[ext],
      'Content-Length': String(contentLength),
      'X-Content-Type-Options': 'nosniff'
    });
    if (range) {
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
    }
    if (fileSize === 0) return res.end();

    const stream = fs.createReadStream(filePath, { start, end });
    stream.on('error', error => {
      if (!res.headersSent) res.status(500).end();
      else res.destroy(error);
    });
    res.on('close', () => stream.destroy());
    stream.pipe(res);
  } catch (e) {
    if (!res.headersSent) res.status(400).end();
    else res.destroy(e);
  }
});

// ========== API 2: 预览文件内容 ==========
app.get('/api/preview', async (req, res) => {
  try {
    const rootDir = resolveRoot(req.query.root);
    if (!req.query.path) return res.json({ success: false, error: '文件不存在' });
    const filePath = assertWithinRoot(rootDir, req.query.path, { type: 'file' });
    const ext = path.extname(filePath).toLowerCase();
    const fileStats = await fs.promises.stat(filePath);
    const metadata = fileVersion(fileStats);
    const previewKind = getPreviewKind(ext);
    if (ext === '.doc') {
      return res.json({ success: false, error: '暂不支持预览旧版 .doc 文件，请先用 Word 另存为 .docx。', fileName: path.basename(filePath), ...metadata });
    }
    if (ext === '.pdf') {
      if (fileStats.size > PDF_PREVIEW_LIMIT) {
        return res.json({ success: false, code: 'FILE_TOO_LARGE', error: 'PDF 文件超过 100 MB，请使用本地阅读器打开。', type: 'pdf', fileName: path.basename(filePath), ...metadata });
      }
      return res.json({ success: true, type: 'pdf', fileName: path.basename(filePath), ...metadata });
    }
    if (ext === '.zip') {
      if (fileStats.size > ZIP_PREVIEW_LIMIT) {
        return res.json({ success: false, code: 'FILE_TOO_LARGE', error: '压缩包超过 500 MB，暂不预览。', type: 'zip', fileName: path.basename(filePath), ...metadata });
      }
      return res.json({ success: true, type: 'zip', fileName: path.basename(filePath), ...metadata });
    }
    if (!previewKind) return res.json({ success: false, error: `不支持预览此文件类型: ${ext}` });
    const previewLimit = PREVIEW_LIMITS[previewKind];
    if (Number.isFinite(previewLimit) && fileStats.size > previewLimit) {
      return res.json({
        success: false,
        code: 'FILE_TOO_LARGE',
        error: previewLimitMessage(previewKind, fileStats.size, previewLimit),
        type: previewKind,
        fileName: path.basename(filePath),
        limit: previewLimit,
        ...metadata
      });
    }
    if (AUDIO_EXTENSIONS.has(ext)) {
      res.json({
        success: true,
        type: 'audio',
        mimeType: AUDIO_MIME_TYPES[ext],
        format: ext.slice(1).toUpperCase(),
        ...(AUDIO_FORMAT_DETAILS[ext] ? { formatDetails: AUDIO_FORMAT_DETAILS[ext] } : {}),
        fileName: path.basename(filePath),
        ...metadata
      });
    } else if (ext === '.xlsx' || ext === '.xls') {
      const buffer = await fs.promises.readFile(filePath);
      const { sheets, styledSheets } = renderExcelWorkbook(buffer);
      res.json({
        success: true,
        type: 'excel',
        data: sheets,
        styled: styledSheets,
        fileName: path.basename(filePath),
        ...metadata
      });
    } else if (ext === '.docx') {
      const buf = await fs.promises.readFile(filePath);
      const zip = await loadOfficeZip(buf, 'Word 文档');
      const base64 = buf.toString('base64');
      const mammothResult = await mammoth.convertToHtml({ buffer: buf }, {
        convertImage: mammoth.images.inline(function(element) {
          return element.read("base64").then(function(imageBuffer) {
            return { src: "data:" + element.contentType + ";base64," + imageBuffer };
          });
        })
      });
      // Extract headings from docx XML for TOC
      const headings = [];
      try {
        const stylesFile = zip.file('word/styles.xml');
        // Build map: styleId -> heading level
        const headingStyles = {};
        if (stylesFile) {
          const stylesXml = await stylesFile.async('string');
          const styleRegex = /<w:style\s[^>]*w:styleId="([^"]+)"[^>]*>([\s\S]*?)<\/w:style>/g;
          let sm;
          while ((sm = styleRegex.exec(stylesXml)) !== null) {
            const sid = sm[1];
            const content = sm[2];
            // Check outlineLvl
            const olvl = content.match(/<w:outlineLvl\s+w:val="(\d+)"/);
            if (olvl) {
              headingStyles[sid] = parseInt(olvl[1]) + 1; // outlineLvl 0 = Heading 1
            }
            // Also match by name
            const nameMatch = content.match(/<w:name\s+w:val="([^"]+)"/);
            if (nameMatch) {
              const n = nameMatch[1].toLowerCase();
              const hMatch = n.match(/heading\s*(\d)/);
              if (hMatch) headingStyles[sid] = parseInt(hMatch[1]);
              if (n === '标题 1' || n === '标题1') headingStyles[sid] = 1;
              if (n === '标题 2' || n === '标题2') headingStyles[sid] = 2;
              if (n === '标题 3' || n === '标题3') headingStyles[sid] = 3;
              if (n === '标题 4' || n === '标题4') headingStyles[sid] = 4;
            }
          }
        }
        const docXmlFile = zip.file('word/document.xml');
        if (docXmlFile) {
          const docXml = await docXmlFile.async('string');
          const pRegex = /<w:p\b[^/]*?>([\s\S]*?)<\/w:p>/g;
          let pm;
          while ((pm = pRegex.exec(docXml)) !== null) {
            const content = pm[1];
            const pPr = content.match(/<w:pPr>([\s\S]*?)<\/w:pPr>/);
            if (!pPr) continue;
            const pStyle = pPr[1].match(/<w:pStyle\s+w:val="([^"]+)"/);
            if (!pStyle) continue;
            const level = headingStyles[pStyle[1]];
            if (!level || level > 6) continue;
            // Extract text
            let text = '';
            const tRegex = /<w:t[^>]*>([^<]*)<\/w:t>/g;
            let tm;
            while ((tm = tRegex.exec(content)) !== null) text += tm[1];
            text = text.trim();
            if (text) headings.push({ level, text });
          }
        }
      } catch(e) { /* ignore heading extraction errors */ }
      res.json({ success: true, type: 'word', data: base64, html: mammothResult.value, headings, fileName: path.basename(filePath), ...metadata });
    } else if (['.txt', '.md', '.json', '.csv', '.log', '.xml', '.html', '.css', '.js'].includes(ext)) {
      const content = await fs.promises.readFile(filePath, 'utf-8');
      res.json({ success: true, type: 'text', data: content, fileName: path.basename(filePath), ...metadata });
    } else if (['.png', '.jpg', '.jpeg', '.gif', '.bmp', '.webp', '.svg'].includes(ext)) {
      const base64 = (await fs.promises.readFile(filePath)).toString('base64');
      const mime = ext === '.svg' ? 'image/svg+xml' : ext === '.jpg' ? 'image/jpeg' : `image/${ext.slice(1)}`;
      res.json({ success: true, type: 'image', data: `data:${mime};base64,${base64}`, fileName: path.basename(filePath), ...metadata });
    }
  } catch (e) {
    res.json({ success: false, error: e.message });
  }
});

async function collectMatchingFiles(dirPath, matcher, options = {}) {
  const { skipped = [], stats = { scannedFiles: 0, scannedDirectories: 0 }, onProgress, isCancelled } = options;
  const results = [];
  if (isCancelled && isCancelled()) return { files: results, skipped, stats, cancelled: true };

  let entries;
  try {
    entries = await fs.promises.readdir(dirPath, { withFileTypes: true });
    stats.scannedDirectories++;
  } catch (e) {
    skipped.push({ path: toPosix(dirPath), error: e.message });
    return { files: results, skipped, stats, cancelled: false };
  }

  for (const entry of entries) {
    if (isCancelled && isCancelled()) return { files: results, skipped, stats, cancelled: true };
    if (isIgnoredEntryName(entry.name)) continue;
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      if (SKIPPED_DIRECTORIES.has(entry.name)) continue;
      if (isProjectDirectory(fullPath)) continue;
      const nested = await collectMatchingFiles(fullPath, matcher, { skipped, stats, onProgress, isCancelled });
      for (const nestedFile of nested.files) results.push(nestedFile);
      if (nested.cancelled) return { files: results, skipped, stats, cancelled: true };
    } else if (entry.isFile()) {
      stats.scannedFiles++;
      if (onProgress && (stats.scannedFiles === 1 || stats.scannedFiles % 25 === 0)) {
        onProgress({ current: stats.scannedFiles, total: 0, file: entry.name, phase: 'discover' });
      }
      if (matcher(fullPath, entry.name)) results.push(fullPath);
      if (stats.scannedFiles % YIELD_EVERY_FILES === 0) await yieldToEventLoop();
    }
  }

  return { files: results, skipped, stats, cancelled: false };
}

async function findRevokedAudioFiles(rootDir, options = {}) {
  return collectMatchingFiles(rootDir, (fullPath, name) => {
    return name.includes('撤回') && AUDIO_EXTENSIONS.has(path.extname(fullPath).toLowerCase());
  }, options);
}

function createDashboardModuleSummary() {
  return { files: 0, directories: 0, bytes: 0 };
}

function createDashboardModuleBreakdown() {
  return { total: 0, normal: 0, backup: 0, revoked: 0 };
}

function createDashboardAudioSummary() {
  return { total: 0, bytes: 0, body: 0, normalEncore: 0, revokedEncore: 0 };
}

function dashboardModuleForPath(baseModule, name) {
  if (name === '备份文件夹') return 'backup';
  if (name === '撤回文件夹') return 'revoked';
  return baseModule;
}

function dashboardRootModule(rootDir) {
  return path.resolve(rootDir).split(path.sep).reduce((moduleName, segment) => {
    return dashboardModuleForPath(moduleName, segment);
  }, 'normal');
}

function classifyDashboardAudio(name) {
  if (EPISODE_NAME_PATTERN.test(name)) return 'body';
  if (name.includes('撤回')) return 'revokedEncore';
  return 'normalEncore';
}

async function collectDashboardStats(rootDir, options = {}) {
  const { onProgress, isCancelled } = options;
  const modules = {
    normal: createDashboardModuleSummary(),
    backup: createDashboardModuleSummary(),
    revoked: createDashboardModuleSummary()
  };
  const episodes = {
    folders: createDashboardModuleBreakdown(),
    wordDocuments: createDashboardModuleBreakdown()
  };
  const audio = {
    ...createDashboardAudioSummary(),
    modules: {
      normal: createDashboardAudioSummary(),
      backup: createDashboardAudioSummary(),
      revoked: createDashboardAudioSummary()
    }
  };
  const skipped = [];
  const stats = { scannedFiles: 0, scannedDirectories: 0, excludedDirectories: 0 };
  const projectDir = path.resolve(__dirname);
  const pending = [{ dirPath: rootDir, moduleName: dashboardRootModule(rootDir) }];

  while (pending.length > 0) {
    if (isCancelled && isCancelled()) return { cancelled: true, modules, episodes, audio, skipped, stats };
    const current = pending.pop();
    let safeDirectory;
    let entries;
    try {
      safeDirectory = assertWithinRoot(rootDir, current.dirPath, { type: 'directory' });
      if (!isSamePath(safeDirectory, rootDir) && isSamePath(safeDirectory, projectDir)) {
        stats.excludedDirectories++;
        continue;
      }
      entries = await fs.promises.readdir(safeDirectory, { withFileTypes: true });
      stats.scannedDirectories++;
    } catch (e) {
      skipped.push({ path: toPosix(current.dirPath), error: e.message });
      continue;
    }

    for (const entry of entries) {
      if (isCancelled && isCancelled()) return { cancelled: true, modules, episodes, audio, skipped, stats };
      if (isIgnoredEntryName(entry.name)) continue;
      const fullPath = path.join(safeDirectory, entry.name);

      if (entry.isSymbolicLink()) {
        stats.excludedDirectories++;
        continue;
      }
      if (entry.isDirectory() && (DASHBOARD_SKIPPED_DIRECTORIES.has(entry.name) || isSamePath(fullPath, projectDir))) {
        stats.excludedDirectories++;
        continue;
      }

      let entryStats;
      try {
        entryStats = await fs.promises.lstat(fullPath);
      } catch (e) {
        skipped.push({ path: toPosix(fullPath), error: e.message });
        continue;
      }
      if (entryStats.isSymbolicLink()) {
        stats.excludedDirectories++;
        continue;
      }

      if (entryStats.isDirectory()) {
        const moduleName = dashboardModuleForPath(current.moduleName, entry.name);
        modules[moduleName].directories++;
        if (EPISODE_NAME_PATTERN.test(entry.name)) {
          episodes.folders.total++;
          episodes.folders[moduleName]++;
        }
        pending.push({ dirPath: fullPath, moduleName });
        continue;
      }
      if (!entryStats.isFile()) continue;

      stats.scannedFiles++;
      modules[current.moduleName].files++;
      modules[current.moduleName].bytes += entryStats.size;
      const ext = path.extname(entry.name).toLowerCase();

      if (WORD_EXTENSIONS.has(ext) && EPISODE_NAME_PATTERN.test(entry.name)) {
        episodes.wordDocuments.total++;
        episodes.wordDocuments[current.moduleName]++;
      }
      if (AUDIO_EXTENSIONS.has(ext)) {
        const category = classifyDashboardAudio(entry.name);
        const moduleAudio = audio.modules[current.moduleName];
        audio.total++;
        audio.bytes += entryStats.size;
        audio[category]++;
        moduleAudio.total++;
        moduleAudio.bytes += entryStats.size;
        moduleAudio[category]++;
      }

      if (onProgress && (stats.scannedFiles === 1 || stats.scannedFiles % 25 === 0)) {
        onProgress({
          current: stats.scannedFiles,
          total: 0,
          file: toPosix(path.relative(rootDir, fullPath)),
          phase: 'discover'
        });
      }
      if (stats.scannedFiles % YIELD_EVERY_FILES === 0) await yieldToEventLoop();
    }
  }

  return { cancelled: false, modules, episodes, audio, skipped, stats };
}

app.post('/api/dashboard-stats', async (req, res) => {
  const { cancellation, send } = openSseStream(res);

  try {
    const rootDir = resolveRoot(req.body.root);
    const result = await collectDashboardStats(rootDir, {
      isCancelled: () => cancellation.cancelled,
      onProgress: progress => send({ type: 'progress', ...progress })
    });
    if (result.cancelled || cancellation.cancelled) return res.end();
    send({
      type: 'done',
      success: true,
      generatedAt: new Date().toISOString(),
      scannedFiles: result.stats.scannedFiles,
      scannedDirectories: result.stats.scannedDirectories,
      excludedDirectories: result.stats.excludedDirectories,
      skipped: result.skipped,
      modules: result.modules,
      episodes: result.episodes,
      audio: result.audio
    });
  } catch (e) {
    send({ type: 'done', success: false, error: e.message });
  }
  res.end();
});

app.post('/api/scan-revoked-audio', async (req, res) => {
  const { cancellation, send } = openSseStream(res);

  try {
    const rootDir = resolveRoot(req.body.root);
    const scan = await findRevokedAudioFiles(rootDir, {
      isCancelled: () => cancellation.cancelled,
      onProgress: progress => send({ type: 'progress', ...progress })
    });
    if (scan.cancelled || cancellation.cancelled) return res.end();

    const data = [];
    const errors = [];
    for (let i = 0; i < scan.files.length; i++) {
      if (cancellation.cancelled) return res.end();
      const file = scan.files[i];
      send({ type: 'progress', phase: 'fingerprint', current: i + 1, total: scan.files.length, file: path.basename(file) });
      try {
        const stats = await fs.promises.stat(file);
        const sha256 = await hashFileSha256(file, () => cancellation.cancelled);
        const latestStats = await fs.promises.stat(file);
        if (latestStats.size !== stats.size
          || Math.abs(Math.trunc(latestStats.mtimeMs) - Math.trunc(stats.mtimeMs)) > 1) {
          errors.push({ file: toPosix(file), error: '文件在扫描期间发生变化，请重新扫描' });
          continue;
        }
        data.push({
          file: toPosix(file),
          relativePath: toPosix(path.relative(rootDir, file)),
          ...fileVersion(latestStats),
          sha256
        });
      } catch (e) {
        if (e.code === 'SCAN_CANCELLED' || cancellation.cancelled) return res.end();
        errors.push({ file: toPosix(file), error: e.message });
      }
      if ((i + 1) % 10 === 0) await new Promise(resolve => setImmediate(resolve));
    }
    send({
      type: 'done',
      success: true,
      data,
      totalScanned: scan.stats.scannedFiles,
      scannedDirectories: scan.stats.scannedDirectories,
      skipped: scan.skipped,
      errors
    });
  } catch (e) {
    send({ type: 'done', success: false, error: e.message });
  }
  res.end();
});

function normalizeRequestedItems(body) {
  if (Array.isArray(body.items)) return body.items;
  if (Array.isArray(body.files)) return body.files.map(file => ({ file }));
  return [];
}

async function checkCandidateVersion(filePath, candidate, options = {}) {
  const stats = options.stats || await fs.promises.stat(filePath);
  const hasExpectedSize = Number.isFinite(candidate.size);
  const hasExpectedMtime = Number.isFinite(candidate.mtimeMs);
  const hasExpectedHash = hasValidSha256(candidate.sha256);
  if (!hasExpectedSize || !hasExpectedMtime || !hasExpectedHash) {
    return { stats, hasSnapshot: false, changed: false };
  }
  const metadataChanged = (hasExpectedSize && stats.size !== candidate.size)
    || (hasExpectedMtime && Math.abs(Math.trunc(stats.mtimeMs) - Math.trunc(candidate.mtimeMs)) > 1);
  if (metadataChanged || options.metadataOnly) {
    return { stats, hasSnapshot: true, changed: metadataChanged };
  }

  const actualHash = Buffer.isBuffer(options.data)
    ? sha256Buffer(options.data)
    : await hashFileSha256(filePath, options.isCancelled);
  const latestStats = await fs.promises.stat(filePath);
  const changed = actualHash.toLowerCase() !== candidate.sha256.toLowerCase()
    || latestStats.size !== stats.size
    || Math.abs(Math.trunc(latestStats.mtimeMs) - Math.trunc(stats.mtimeMs)) > 1;
  return { stats: latestStats, hasSnapshot: true, changed };
}

app.post('/api/move-revoked', async (req, res) => {
  const finishMutation = beginMutation();
  let releaseTaskLock = null;
  const { send } = openSseStream(res);

  try {
    const rootDir = resolveRoot(req.body.root);
    const requestedItems = normalizeRequestedItems(req.body);
    if (requestedItems.length === 0) throw new Error('没有选择需要移动的音频文件');

    const targetDir = assertWithinRoot(rootDir, path.join(rootDir, '撤回文件夹'), { mustExist: false });
    fs.mkdirSync(targetDir, { recursive: true });
    const taskId = createTaskId('audio-move');
    releaseTaskLock = acquireTaskLock(rootDir, taskId);
    const manifest = createTaskManifest(rootDir, taskId, 'move-audio');
    const moved = [];
    const skipped = [];
    const errors = [];
    const warnings = [];
    const seen = new Set();

    for (let i = 0; i < requestedItems.length; i++) {
      const candidate = requestedItems[i] || {};
      const candidateName = typeof candidate.file === 'string' ? candidate.file : '(未知文件)';
      send({ type: 'progress', current: i + 1, total: requestedItems.length, file: path.basename(candidateName) });

      let file;
      try {
        file = assertWithinRoot(rootDir, candidate.file, { type: 'file' });
      } catch (e) {
        errors.push({ file: candidateName, error: e.message });
        continue;
      }

      const dedupeKey = process.platform === 'win32' ? file.toLowerCase() : file;
      if (seen.has(dedupeKey)) {
        skipped.push({ file: toPosix(file), reason: '重复选择，已跳过' });
        continue;
      }
      seen.add(dedupeKey);

      const relativePath = toPosix(path.relative(rootDir, file));
      if (!path.basename(file).includes('撤回') || !AUDIO_EXTENSIONS.has(path.extname(file).toLowerCase())) {
        skipped.push({ file: toPosix(file), reason: '文件不符合撤回音频规则' });
        continue;
      }
      if (relativePath === '撤回文件夹' || relativePath.startsWith('撤回文件夹/')) {
        skipped.push({ file: toPosix(file), reason: '文件已经位于撤回文件夹' });
        continue;
      }

      try {
        const version = await checkCandidateVersion(file, candidate);
        if (!version.hasSnapshot) {
          skipped.push({ file: toPosix(file), reason: '缺少扫描信息，请重新扫描' });
          continue;
        }
        if (version.changed) {
          skipped.push({ file: toPosix(file), reason: '文件在扫描后已发生变化，请重新扫描' });
          continue;
        }
      } catch (e) {
        errors.push({ file: toPosix(file), error: e.message });
        continue;
      }

      const fileName = path.basename(file);
      let destPath = path.join(targetDir, fileName);
      let counter = 1;
      while (fs.existsSync(destPath)) {
        const ext = path.extname(fileName);
        const base = path.basename(fileName, ext);
        destPath = path.join(targetDir, `${base}_${counter}${ext}`);
        counter++;
      }

      const manifestItem = {
        originalRelativePath: relativePath,
        movedRelativePath: toPosix(path.relative(rootDir, destPath)),
        size: candidate.size,
        mtimeMs: candidate.mtimeMs,
        sha256: candidate.sha256,
        status: 'moving'
      };
      manifest.items.push(manifestItem);
      try {
        saveTaskManifest(rootDir, manifest);
      } catch (e) {
        manifest.items.pop();
        errors.push({ file: toPosix(file), error: `无法创建撤回记录，未移动文件：${e.message}` });
        continue;
      }

      try {
        const latestVersion = await checkCandidateVersion(file, candidate, { metadataOnly: true });
        if (latestVersion.changed) {
          manifestItem.status = 'changed';
          manifestItem.resolvedAt = new Date().toISOString();
          try { saveTaskManifest(rootDir, manifest); } catch (ignored) {}
          skipped.push({ file: toPosix(file), reason: '文件在等待移动期间发生变化，请重新扫描' });
          continue;
        }
      } catch (e) {
        manifestItem.status = 'failed';
        manifestItem.error = e.message;
        try { saveTaskManifest(rootDir, manifest); } catch (ignored) {}
        errors.push({ file: toPosix(file), error: e.message });
        continue;
      }

      try {
        fs.renameSync(file, destPath);
      } catch (e) {
        manifestItem.status = 'failed';
        manifestItem.error = e.message;
        try { saveTaskManifest(rootDir, manifest); } catch (ignored) {}
        errors.push({ file: toPosix(file), error: e.message });
        continue;
      }

      manifestItem.status = 'moved';
      manifestItem.movedAt = new Date().toISOString();
      moved.push({ from: toPosix(file), to: toPosix(destPath) });
      try {
        saveTaskManifest(rootDir, manifest);
      } catch (e) {
        warnings.push({ file: toPosix(destPath), reason: `文件已移动，撤回记录状态更新失败；系统仍会按实际位置尝试撤回：${e.message}` });
      }
    }

    if (moved.length > 0) {
      const logWarning = tryWriteLog(rootDir, '移动撤回音频', `任务 ${taskId}，移动 ${moved.length} 个音频到撤回文件夹` + moved.map(item => `\n  ${item.from} → ${item.to}`).join(''));
      if (logWarning) warnings.push({ file: '操作日志', reason: logWarning });
    } else {
      removeTaskDirectory(rootDir, taskId);
    }
    if (skipped.length > 0) {
      const logWarning = tryWriteLog(rootDir, '移动撤回音频-跳过', skipped.map(item => `${item.file}: ${item.reason}`).join('; '));
      if (logWarning && !warnings.some(item => item.reason === logWarning)) warnings.push({ file: '操作日志', reason: logWarning });
    }
    if (errors.length > 0) {
      const logWarning = tryWriteLog(rootDir, '移动撤回音频-失败', errors.map(item => `${item.file}: ${item.error}`).join('; '));
      if (logWarning && !warnings.some(item => item.reason === logWarning)) warnings.push({ file: '操作日志', reason: logWarning });
    }
    if (warnings.length > 0) {
      tryWriteLog(rootDir, '移动撤回音频-警告', warnings.map(item => `${item.file}: ${item.reason}`).join('; '));
    }

    send({
      type: 'done',
      success: true,
      moved,
      skipped,
      errors,
      warnings,
      taskId,
      restorable: moved.length > 0,
      targetDir: toPosix(targetDir),
      summary: { success: moved.length, skipped: skipped.length, failed: errors.length }
    });
  } catch (e) {
    send({ type: 'done', success: false, error: e.message });
  } finally {
    if (releaseTaskLock) releaseTaskLock();
    finishMutation();
    res.end();
  }
});

async function findWordFiles(rootDir, options = {}) {
  return collectMatchingFiles(rootDir, (fullPath, name) => {
    return path.extname(name).toLowerCase() === '.docx';
  }, options);
}

async function checkWordForKeywords(filePath, options = {}) {
  const stats = await fs.promises.stat(filePath);
  if (stats.size > PREVIEW_LIMITS.word) {
    throw new Error(previewLimitMessage('word', stats.size, PREVIEW_LIMITS.word));
  }
  const data = await fs.promises.readFile(filePath);
  if (options.isCancelled && options.isCancelled()) {
    const error = new Error('扫描已取消');
    error.code = 'SCAN_CANCELLED';
    throw error;
  }
  const latestStats = await fs.promises.stat(filePath);
  if (latestStats.size !== stats.size
    || Math.abs(Math.trunc(latestStats.mtimeMs) - Math.trunc(stats.mtimeMs)) > 1) {
    throw new FileChangedError('文件在扫描期间发生变化，请重新扫描');
  }
  await loadOfficeZip(data, 'Word 文档');
  const result = await mammoth.extractRawText({ buffer: data });
  const lines = result.value.split('\n');
  const matchedLines = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.includes('返场故事') && line.includes('撤回')) {
      matchedLines.push({ lineNumber: i + 1, content: line.trim() });
    }
  }
  return matchedLines.length > 0
    ? { file: filePath, matchedLines, ...fileVersion(latestStats), sha256: sha256Buffer(data) }
    : null;
}

app.post('/api/find-keywords', async (req, res) => {
  const { cancellation, send } = openSseStream(res);

  try {
    const rootDir = resolveRoot(req.body.root);
    const scan = await findWordFiles(rootDir, {
      isCancelled: () => cancellation.cancelled,
      onProgress: progress => send({ type: 'progress', ...progress })
    });
    if (scan.cancelled || cancellation.cancelled) return res.end();
    const wordFiles = scan.files;
    const results = [];
    const errors = [];

    for (let i = 0; i < wordFiles.length; i++) {
      if (cancellation.cancelled) return res.end();
      const file = wordFiles[i];
      send({ type: 'progress', phase: 'inspect', current: i + 1, total: wordFiles.length, file: path.basename(file) });
      try {
        const match = await checkWordForKeywords(file, { isCancelled: () => cancellation.cancelled });
        if (match) {
          match.file = toPosix(match.file);
          match.relativePath = toPosix(path.relative(rootDir, file));
          results.push(match);
        }
      } catch (e) {
        if (e.code === 'SCAN_CANCELLED' || cancellation.cancelled) return res.end();
        errors.push({ file: toPosix(file), error: e.message });
      }
    }

    send({
      type: 'done',
      success: true,
      data: results,
      totalScanned: wordFiles.length,
      totalFilesVisited: scan.stats.scannedFiles,
      scannedDirectories: scan.stats.scannedDirectories,
      skipped: scan.skipped,
      errors
    });
  } catch (e) {
    send({ type: 'done', success: false, error: e.message });
  }
  res.end();
});

async function validateDocxBuffer(buffer) {
  const zip = await loadOfficeZip(buffer, 'Word 文档');
  if (!zip.file('word/document.xml')) throw new Error('Word 文档缺少 document.xml');
  await mammoth.extractRawText({ buffer });
}

async function replaceFileSafely(filePath, newData, token, expectedData = undefined) {
  const tempPath = `${filePath}.ming-story-${token}.tmp`;
  const rollbackPath = `${filePath}.ming-story-${token}.original`;
  let originalMoved = false;
  let replacementInstalled = false;
  let cleanupWarning = '';
  let operationError = null;
  let rollbackError = null;
  fs.writeFileSync(tempPath, newData);

  try {
    await validateDocxBuffer(fs.readFileSync(tempPath));
    if (fs.existsSync(filePath)) {
      fs.renameSync(filePath, rollbackPath);
      originalMoved = true;
      if (expectedData === null || (Buffer.isBuffer(expectedData) && !fs.readFileSync(rollbackPath).equals(expectedData))) {
        operationError = new FileChangedError();
        try {
          fs.renameSync(rollbackPath, filePath);
          originalMoved = false;
        } catch (e) {}
        throw operationError;
      }
    } else if (Buffer.isBuffer(expectedData)) {
      throw new FileChangedError('文件在处理期间被移动或删除，请重新扫描');
    }
    fs.renameSync(tempPath, filePath);
    replacementInstalled = true;

    if (originalMoved && fs.existsSync(rollbackPath)) {
      try {
        fs.unlinkSync(rollbackPath);
        originalMoved = false;
      } catch (e) {
        cleanupWarning = `临时原文件未能自动删除：${rollbackPath}（${e.message}）`;
      }
    }
  } catch (e) {
    if (!operationError) operationError = e;
  } finally {
    try { if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath); } catch (e) {}
    if (!replacementInstalled && originalMoved) {
      if (!fs.existsSync(rollbackPath)) {
        rollbackError = new Error('临时原文件已不存在，无法自动回滚');
      } else if (fs.existsSync(filePath)) {
        rollbackError = new Error('原位置出现了其他文件，系统未覆盖该文件');
      } else {
        try {
          fs.renameSync(rollbackPath, filePath);
          originalMoved = false;
        } catch (e) {
          rollbackError = e;
        }
      }
    }
  }

  if (rollbackError) {
    const rollbackAvailable = fs.existsSync(rollbackPath);
    const rollbackDescription = rollbackAvailable
      ? `临时原文件：${rollbackPath}`
      : `临时原文件已不存在：${rollbackPath}`;
    const recoveryError = new Error(`新文件安装失败，原文件也未能自动放回。备份任务已保留，请使用“恢复本次修改”。${rollbackDescription}（${rollbackError.message}）`);
    recoveryError.code = 'ROLLBACK_FAILED';
    if (rollbackAvailable) recoveryError.recoveryPath = rollbackPath;
    throw recoveryError;
  }
  if (operationError) throw operationError;
  return { cleanupWarning };
}

function saveTaskManifest(rootDir, manifest) {
  const taskId = normalizeTaskId(manifest.taskId);
  const taskDir = assertWithinRoot(rootDir, path.join(rootDir, '备份文件夹', taskId), { mustExist: false });
  fs.mkdirSync(taskDir, { recursive: true });
  const manifestPath = assertWithinRoot(rootDir, path.join(taskDir, 'manifest.json'), { mustExist: false });
  const tempPath = assertWithinRoot(rootDir, path.join(taskDir, `.manifest-${process.pid}-${crypto.randomBytes(3).toString('hex')}.tmp`), { mustExist: false });
  try {
    fs.writeFileSync(tempPath, JSON.stringify(manifest, null, 2), 'utf8');
    fs.renameSync(tempPath, manifestPath);
  } finally {
    if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
  }
  return manifest;
}

function createTaskManifest(rootDir, taskId, type, items = []) {
  return saveTaskManifest(rootDir, {
    version: 2,
    taskId,
    type,
    createdAt: new Date().toISOString(),
    items
  });
}

function removeTaskDirectory(rootDir, taskId) {
  try {
    const taskDir = assertWithinRoot(rootDir, path.join(rootDir, '备份文件夹', normalizeTaskId(taskId)), { type: 'directory' });
    fs.rmSync(taskDir, { recursive: true, force: true });
  } catch (e) {}
}

async function removeContentFromLine(filePath, rootDir, taskId, candidate, onBackupReady) {
  const stats = fs.statSync(filePath);
  if (stats.size > PREVIEW_LIMITS.word) {
    throw new Error(previewLimitMessage('word', stats.size, PREVIEW_LIMITS.word));
  }
  const data = fs.readFileSync(filePath);
  const scannedVersion = await checkCandidateVersion(filePath, candidate, { stats, data });
  if (!scannedVersion.hasSnapshot) {
    return { modified: false, skipped: true, reason: '缺少完整扫描信息，请重新扫描' };
  }
  if (scannedVersion.changed) {
    return { modified: false, skipped: true, reason: '文件在扫描后已发生变化，请重新扫描' };
  }
  const zip = await loadOfficeZip(data, 'Word 文档');
  const documentFile = zip.file('word/document.xml');
  if (!documentFile) throw new Error('Word 文档结构不完整');
  const documentXml = await documentFile.async('string');

  const paragraphRegex = /<w:p[ >][\s\S]*?<\/w:p>/g;
  const paragraphs = [];
  let match;
  while ((match = paragraphRegex.exec(documentXml)) !== null) {
    paragraphs.push({ text: match[0], index: match.index, length: match[0].length });
  }

  function extractText(pXml) {
    const textRegex = /<w:t[^>]*>([^<]*)<\/w:t>/g;
    let text = '';
    let textMatch;
    while ((textMatch = textRegex.exec(pXml)) !== null) text += textMatch[1];
    return text;
  }

  const targetIdx = paragraphs.findIndex(paragraph => {
    const text = extractText(paragraph.text);
    return text.includes('返场故事') && text.includes('撤回');
  });
  if (targetIdx === -1) return { modified: false, reason: '文件内容已变化，未找到匹配段落' };

  const startPos = paragraphs[targetIdx].index;
  const bodyEnd = documentXml.lastIndexOf('</w:body>');
  if (bodyEnd < startPos) throw new Error('Word 文档结构不完整');
  const tail = documentXml.substring(startPos, bodyEnd);
  let trailingSectPr = '';
  const lastSectStart = tail.lastIndexOf('<w:sectPr');
  if (lastSectStart >= 0) {
    const candidate = tail.slice(lastSectStart);
    if (/^<w:sectPr\b[^>]*\/>\s*$/.test(candidate) || /^<w:sectPr\b[^>]*>[\s\S]*<\/w:sectPr>\s*$/.test(candidate)) {
      trailingSectPr = candidate.trim();
    }
  }
  zip.file('word/document.xml', documentXml.substring(0, startPos) + trailingSectPr + documentXml.substring(bodyEnd));
  const newData = await zip.generateAsync({ type: 'nodebuffer' });

  if (!fs.readFileSync(filePath).equals(data)) {
    return { modified: false, skipped: true, reason: '文件在处理期间发生变化，请重新扫描' };
  }

  const relativePath = path.relative(rootDir, filePath);
  const backupPath = assertWithinRoot(rootDir, path.join(rootDir, '备份文件夹', taskId, 'files', relativePath), { mustExist: false });
  fs.mkdirSync(path.dirname(backupPath), { recursive: true });
  fs.writeFileSync(backupPath, data);

  const manifestItem = {
    originalRelativePath: toPosix(relativePath),
    backupRelativePath: toPosix(path.relative(rootDir, backupPath)),
    removedParagraphs: paragraphs.length - targetIdx,
    status: 'backup-ready'
  };
  if (onBackupReady) onBackupReady(manifestItem);

  const replacement = await replaceFileSafely(filePath, newData, taskId, data);
  return {
    modified: true,
    removedParagraphs: paragraphs.length - targetIdx,
    backupPath: toPosix(backupPath),
    manifestItem,
    warning: replacement.cleanupWarning
  };
}

app.post('/api/remove-content', async (req, res) => {
  const finishMutation = beginMutation();
  let releaseTaskLock = null;
  const { send } = openSseStream(res);

  try {
    const rootDir = resolveRoot(req.body.root);
    const requestedItems = normalizeRequestedItems(req.body);
    if (requestedItems.length === 0) throw new Error('没有选择需要处理的 Word 文档');

    const taskId = createTaskId('word-remove');
    const results = [];
    const warnings = [];
    const targetFiles = [];
    const seen = new Set();

    for (const candidate of requestedItems) {
      const candidateName = candidate && typeof candidate.file === 'string' ? candidate.file : '(未知文件)';
      let file;
      try {
        file = assertWithinRoot(rootDir, candidate.file, { type: 'file' });
      } catch (e) {
        results.push({ file: candidateName, modified: false, error: e.message });
        continue;
      }

      const dedupeKey = process.platform === 'win32' ? file.toLowerCase() : file;
      if (seen.has(dedupeKey)) {
        results.push({ file: toPosix(file), modified: false, skipped: true, reason: '重复选择，已跳过' });
        continue;
      }
      seen.add(dedupeKey);

      if (path.extname(file).toLowerCase() !== '.docx') {
        results.push({ file: toPosix(file), modified: false, skipped: true, reason: '仅支持处理 .docx 文档' });
        continue;
      }

      try {
        const version = await checkCandidateVersion(file, candidate, { metadataOnly: true });
        if (!version.hasSnapshot) {
          results.push({ file: toPosix(file), modified: false, skipped: true, reason: '缺少扫描信息，请重新扫描' });
          continue;
        }
        if (version.changed) {
          results.push({ file: toPosix(file), modified: false, skipped: true, reason: '文件在扫描后已发生变化，请重新扫描' });
          continue;
        }
      } catch (e) {
        results.push({ file: toPosix(file), modified: false, error: e.message });
        continue;
      }
      targetFiles.push({ file, candidate });
    }

    if (targetFiles.length > 0) releaseTaskLock = acquireTaskLock(rootDir, taskId);
    const manifest = targetFiles.length > 0 ? createTaskManifest(rootDir, taskId, 'remove-content') : null;
    for (let i = 0; i < targetFiles.length; i++) {
      const { file, candidate } = targetFiles[i];
      let recordedManifestItem = null;
      send({ type: 'progress', phase: 'process', current: i + 1, total: targetFiles.length, file: path.basename(file) });
      try {
        const latestVersion = await checkCandidateVersion(file, candidate, { metadataOnly: true });
        if (latestVersion.changed) {
          results.push({ file: toPosix(file), modified: false, skipped: true, reason: '文件在等待处理期间已发生变化，请重新扫描' });
          continue;
        }
        const result = await removeContentFromLine(file, rootDir, taskId, candidate, manifestItem => {
          recordedManifestItem = manifestItem;
          manifest.items.push(manifestItem);
          try {
            saveTaskManifest(rootDir, manifest);
          } catch (e) {
            manifest.items.pop();
            throw e;
          }
        });
        let warning = result.warning || '';
        if (result.manifestItem) {
          result.manifestItem.status = 'modified';
          result.manifestItem.modifiedAt = new Date().toISOString();
          try {
            saveTaskManifest(rootDir, manifest);
          } catch (e) {
            warning = `文档已修改且备份可用，但任务状态更新失败：${e.message}`;
          }
        }
        delete result.manifestItem;
        results.push({ file: toPosix(file), ...result, warning });
      } catch (e) {
        if (recordedManifestItem && manifest.items.includes(recordedManifestItem)) {
          recordedManifestItem.status = e.code === 'FILE_CHANGED'
            ? 'changed'
            : e.code === 'ROLLBACK_FAILED' ? 'recovery-required' : 'failed';
          recordedManifestItem.error = e.message;
          if (e.recoveryPath) {
            recordedManifestItem.recoveryRelativePath = toPosix(path.relative(rootDir, e.recoveryPath));
          }
          try { saveTaskManifest(rootDir, manifest); } catch (ignored) {}
        }
        if (e.code === 'FILE_CHANGED') {
          results.push({ file: toPosix(file), modified: false, skipped: true, reason: e.message });
        } else {
          results.push({ file: toPosix(file), modified: false, error: e.message });
        }
      }
    }

    const modified = results.filter(item => item.modified);
    const skipped = results.filter(item => !item.modified && (item.skipped || item.reason) && !item.error);
    const failed = results.filter(item => !item.modified && item.error);
    const recoveryRequired = manifest ? manifest.items.filter(item => item.status === 'recovery-required') : [];
    if (manifest && manifest.items.every(item => ['failed', 'changed'].includes(item.status))) removeTaskDirectory(rootDir, taskId);
    if (modified.length > 0) {
      const logWarning = tryWriteLog(rootDir, '删除返场故事内容', `任务 ${taskId}，处理 ${modified.length} 个文件` + modified.map(item => `\n  ${item.file} - 删除${item.removedParagraphs}段, 备份:${item.backupPath}`).join(''));
      if (logWarning) warnings.push(logWarning);
    }
    if (failed.length > 0) {
      const logWarning = tryWriteLog(rootDir, '删除返场故事内容-失败', failed.map(item => `${item.file}: ${item.error}`).join('; '));
      if (logWarning && !warnings.includes(logWarning)) warnings.push(logWarning);
    }
    if (skipped.length > 0) {
      const logWarning = tryWriteLog(rootDir, '删除返场故事内容-跳过', skipped.map(item => `${item.file}: ${item.reason}`).join('; '));
      if (logWarning && !warnings.includes(logWarning)) warnings.push(logWarning);
    }

    send({
      type: 'done',
      success: true,
      data: results,
      warnings,
      taskId,
      restorable: modified.length > 0 || recoveryRequired.length > 0,
      summary: { success: modified.length, skipped: skipped.length, failed: failed.length }
    });
  } catch (e) {
    send({ type: 'done', success: false, error: e.message });
  } finally {
    if (releaseTaskLock) releaseTaskLock();
    finishMutation();
    res.end();
  }
});

async function restoreWordTask(rootDir, taskId, manifest) {
  const restoreTaskId = createTaskId('before-restore');
  const releaseRestoreTaskLock = acquireTaskLock(rootDir, restoreTaskId);
  let restoreManifest = null;
  const results = [];

  try {

  for (const item of manifest.items) {
    if (['failed', 'changed'].includes(item.status)) continue;
    if (item.restoredAt) {
      results.push({ file: item.originalRelativePath, restored: false, skipped: true, reason: '该文件已经恢复过' });
      continue;
    }
    let restoreItem = null;
    try {
      const originalPath = assertWithinRoot(rootDir, path.join(rootDir, item.originalRelativePath), { mustExist: false });
      const wasRecoveryRequired = item.status === 'recovery-required';
      const backupPath = assertWithinRoot(rootDir, path.join(rootDir, item.backupRelativePath), { type: 'file' });
      const backupData = fs.readFileSync(backupPath);
      await validateDocxBuffer(backupData);

      let currentData = null;
      if (fs.existsSync(originalPath)) {
        currentData = fs.readFileSync(originalPath);
        if (!restoreManifest) restoreManifest = createTaskManifest(rootDir, restoreTaskId, 'before-restore');
        const currentBackup = assertWithinRoot(rootDir, path.join(rootDir, '备份文件夹', restoreTaskId, 'files', item.originalRelativePath), { mustExist: false });
        fs.mkdirSync(path.dirname(currentBackup), { recursive: true });
        fs.writeFileSync(currentBackup, currentData);
        restoreItem = {
          originalRelativePath: item.originalRelativePath,
          backupRelativePath: toPosix(path.relative(rootDir, currentBackup)),
          status: 'modified'
        };
        restoreManifest.items.push(restoreItem);
        try {
          saveTaskManifest(rootDir, restoreManifest);
        } catch (e) {
          restoreManifest.items.pop();
          throw new Error(`无法记录恢复前版本，未覆盖当前文件：${e.message}`);
        }
      } else {
        fs.mkdirSync(path.dirname(originalPath), { recursive: true });
      }

      const replacement = await replaceFileSafely(originalPath, backupData, restoreTaskId, currentData);
      let warning = replacement.cleanupWarning || '';
      if (wasRecoveryRequired) {
        const recoveryPath = assertWithinRoot(rootDir, `${originalPath}.ming-story-${taskId}.original`, { mustExist: false });
        try {
          if (fs.existsSync(recoveryPath)) fs.unlinkSync(recoveryPath);
          delete item.recoveryRelativePath;
        } catch (e) {
          const cleanupMessage = `文件已恢复，但临时原文件未能删除：${recoveryPath}（${e.message}）`;
          warning = warning ? `${warning}；${cleanupMessage}` : cleanupMessage;
        }
      }
      item.restoredAt = new Date().toISOString();
      item.status = 'restored';
      try {
        saveTaskManifest(rootDir, manifest);
      } catch (e) {
        const manifestMessage = `文件已恢复，但任务状态更新失败：${e.message}`;
        warning = warning ? `${warning}；${manifestMessage}` : manifestMessage;
      }
      results.push({ file: toPosix(originalPath), restored: true, warning });
    } catch (e) {
      if (e.code === 'FILE_CHANGED') {
        if (restoreItem && restoreManifest) {
          restoreItem.status = 'changed';
          restoreItem.error = e.message;
          try { saveTaskManifest(rootDir, restoreManifest); } catch (ignored) {}
        }
        results.push({ file: item.originalRelativePath, restored: false, skipped: true, reason: e.message });
      } else {
        results.push({ file: item.originalRelativePath, restored: false, error: e.message });
      }
    }
  }

  if (restoreManifest && restoreManifest.items.every(item => ['failed', 'changed'].includes(item.status))) {
    removeTaskDirectory(rootDir, restoreTaskId);
    restoreManifest = null;
  }
  manifest.lastRestoreAt = new Date().toISOString();
  try { saveTaskManifest(rootDir, manifest); } catch (e) {}
  const restoredCount = results.filter(item => item.restored).length;
  const skippedCount = results.filter(item => item.skipped).length;
  const failedCount = results.filter(item => !item.restored && !item.skipped).length;
  const logWarning = tryWriteLog(rootDir, '恢复文档备份', `恢复任务 ${taskId}，成功 ${restoredCount}，跳过 ${skippedCount}，失败 ${failedCount}${restoreManifest ? `，恢复前版本备份任务 ${restoreTaskId}` : ''}`);
  return {
    data: results,
    restoredCount,
    restoreTaskId: restoreManifest ? restoreTaskId : null,
    taskType: manifest.type,
    warning: logWarning,
    summary: { success: restoredCount, skipped: skippedCount, failed: failedCount }
  };
  } finally {
    releaseRestoreTaskLock();
  }
}

async function restoreAudioTask(rootDir, taskId, manifest) {
  const results = [];
  for (const item of manifest.items) {
    if (item.restoredAt) continue;
    if (['failed', 'not-moved', 'missing', 'changed'].includes(item.status)) continue;
    const originalLabel = item.originalRelativePath || '(未知原路径)';
    try {
      const originalPath = assertWithinRoot(rootDir, path.join(rootDir, item.originalRelativePath), { mustExist: false });
      const movedPath = assertWithinRoot(rootDir, path.join(rootDir, item.movedRelativePath), { mustExist: false });
      if (!fs.existsSync(movedPath)) {
        item.status = fs.existsSync(originalPath) ? 'not-moved' : 'missing';
        item.resolvedAt = new Date().toISOString();
        results.push({ file: toPosix(movedPath), restored: false, skipped: true, reason: fs.existsSync(originalPath) ? '文件已在原位置，无需重复撤回' : '撤回文件不存在，可能已被移动或删除' });
        continue;
      }
      const version = await checkCandidateVersion(movedPath, item);
      if (version.hasSnapshot && version.changed) {
        item.status = 'changed';
        item.resolvedAt = new Date().toISOString();
        results.push({ file: toPosix(movedPath), restored: false, skipped: true, reason: '整理后的文件已发生变化，为避免移动错误文件，请手动确认' });
        continue;
      }
      if (fs.existsSync(originalPath)) {
        results.push({ file: toPosix(originalPath), restored: false, skipped: true, reason: '原位置已有同名文件，未覆盖' });
        continue;
      }
      fs.mkdirSync(path.dirname(originalPath), { recursive: true });
      fs.renameSync(movedPath, originalPath);
      item.restoredAt = new Date().toISOString();
      item.status = 'restored';
      let warning = '';
      try {
        saveTaskManifest(rootDir, manifest);
      } catch (e) {
        warning = `文件已撤回，但任务状态更新失败：${e.message}`;
      }
      results.push({ file: toPosix(originalPath), restored: true, from: toPosix(movedPath), warning });
    } catch (e) {
      results.push({ file: originalLabel, restored: false, error: e.message });
    }
  }

  manifest.lastRestoreAt = new Date().toISOString();
  let manifestWarning = '';
  try {
    saveTaskManifest(rootDir, manifest);
  } catch (e) {
    manifestWarning = `部分任务状态未能更新：${e.message}`;
  }
  const restoredCount = results.filter(item => item.restored).length;
  const skippedCount = results.filter(item => item.skipped).length;
  const failedCount = results.filter(item => !item.restored && !item.skipped).length;
  const logWarning = tryWriteLog(rootDir, '撤回音频整理', `恢复任务 ${taskId}，成功 ${restoredCount}，跳过 ${skippedCount}，失败 ${failedCount}`);
  return {
    data: results,
    restoredCount,
    taskType: 'move-audio',
    warning: [manifestWarning, logWarning].filter(Boolean).join('；'),
    summary: { success: restoredCount, skipped: skippedCount, failed: failedCount }
  };
}

app.post('/api/restore-task', async (req, res) => {
  const finishMutation = beginMutation();
  let releaseTaskLock = null;
  try {
    const rootDir = resolveRoot(req.body.root);
    const taskId = normalizeTaskId(req.body.taskId);
    releaseTaskLock = acquireTaskLock(rootDir, taskId);
    const manifestPath = assertWithinRoot(rootDir, path.join(rootDir, '备份文件夹', taskId, 'manifest.json'), { type: 'file' });
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    if (!Array.isArray(manifest.items)) throw new Error('恢复任务记录不完整');
    if (manifest.taskId !== taskId) throw new Error('恢复任务编号不匹配');

    let result;
    if (manifest.type === 'remove-content' || manifest.type === 'before-restore') {
      result = await restoreWordTask(rootDir, taskId, manifest);
    } else if (manifest.type === 'move-audio') {
      result = await restoreAudioTask(rootDir, taskId, manifest);
    } else if (manifest.type === 'rename' || manifest.type === 'move-entry') {
      result = await restorePathMovesTask(rootDir, taskId, manifest);
    } else {
      throw new Error('该任务不能恢复');
    }
    res.json({ success: true, ...result });
  } catch (e) {
    res.json({ success: false, code: e.code, error: e.message });
  } finally {
    if (releaseTaskLock) releaseTaskLock();
    finishMutation();
  }
});

app.get('/api/backups', (req, res) => {
  try {
    const rootDir = resolveRoot(req.query.root);
    const backupDir = assertWithinRoot(rootDir, path.join(rootDir, '备份文件夹'), { mustExist: false });
    if (!fs.existsSync(backupDir)) return res.json({ success: true, data: [] });
    const data = fs.readdirSync(backupDir, { withFileTypes: true })
      .filter(entry => entry.isDirectory())
      .map(entry => {
        try {
          const manifest = JSON.parse(fs.readFileSync(path.join(backupDir, entry.name, 'manifest.json'), 'utf8'));
          if (!Array.isArray(manifest.items)) return null;
          const taskId = normalizeTaskId(manifest.taskId);
          if (taskId !== entry.name || typeof manifest.createdAt !== 'string' || Number.isNaN(Date.parse(manifest.createdAt))) return null;
          if (isTaskLocked(rootDir, taskId)) return null;
          if (manifest.type === 'remove-content' || manifest.type === 'before-restore') {
            const pendingCount = manifest.items.filter(item => !item.restoredAt && !['failed', 'changed'].includes(item.status)).length;
            return pendingCount > 0
              ? { taskId, type: manifest.type, createdAt: manifest.createdAt, count: pendingCount }
              : null;
          }
          if (manifest.type === 'move-audio') {
            const pendingCount = manifest.items.filter(item => !item.restoredAt && !['failed', 'not-moved', 'missing', 'changed'].includes(item.status)).length;
            return pendingCount > 0
              ? { taskId, type: manifest.type, createdAt: manifest.createdAt, count: pendingCount }
              : null;
          }
          if (manifest.type === 'rename' || manifest.type === 'move-entry') {
            const pendingCount = manifest.items.filter(item => !item.restoredAt && !['failed', 'missing', 'changed'].includes(item.status)).length;
            return pendingCount > 0
              ? { taskId, type: manifest.type, createdAt: manifest.createdAt, count: pendingCount }
              : null;
          }
          return null;
        } catch (e) {
          return null;
        }
      })
      .filter(Boolean)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    res.json({ success: true, data });
  } catch (e) {
    res.json({ success: false, error: e.message });
  }
});

app.get('/api/chronology-episodes', async (req, res) => {
  try {
    const rootDir = resolveRoot(req.query.root);
    const entries = await fs.promises.readdir(rootDir, { withFileTypes: true });
    const episodeDirs = entries.filter(entry => entry.isDirectory()
      && !isIgnoredEntryName(entry.name)
      && !SKIPPED_DIRECTORIES.has(entry.name)
      && EPISODE_NAME_PATTERN.test(entry.name));
    const inspected = await mapWithConcurrency(
      episodeDirs,
      Math.min(8, TREE_STAT_CONCURRENCY),
      async entry => {
        const dirPath = path.join(rootDir, entry.name);
        const cacheKey = path.resolve(dirPath);
        try {
          const dirStats = await fs.promises.stat(dirPath);
          const mtimeMs = Math.trunc(dirStats.mtimeMs);
          const cached = episodeScanCache.get(cacheKey);
          if (cached && cached.mtimeMs === mtimeMs) return cached.data;
          const files = await fs.promises.readdir(dirPath, { withFileTypes: true });
          const wordFiles = [];
          let audioCount = 0;
          for (const file of files) {
            if (!file.isFile() || isIgnoredEntryName(file.name)) continue;
            const ext = path.extname(file.name).toLowerCase();
            if (WORD_EXTENSIONS.has(ext)) {
              wordFiles.push({ name: file.name, fullPath: toPosix(path.join(dirPath, file.name)) });
            } else if (AUDIO_EXTENSIONS.has(ext)) {
              audioCount++;
            }
          }
          wordFiles.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
          const episodeMatch = entry.name.match(/第\s*(\d+)\s*集/);
          const title = entry.name.replace(/^.*?第\s*\d+\s*集[\s_\-—·]*/, '') || entry.name;
          const data = {
            name: entry.name,
            fullPath: toPosix(dirPath),
            episodeNumber: episodeMatch ? Number(episodeMatch[1]) : null,
            title,
            wordFiles,
            wordCount: wordFiles.length,
            audioCount
          };
          episodeScanCache.delete(cacheKey);
          episodeScanCache.set(cacheKey, { mtimeMs, data });
          while (episodeScanCache.size > EPISODE_SCAN_CACHE_MAX) {
            episodeScanCache.delete(episodeScanCache.keys().next().value);
          }
          return data;
        } catch (e) {
          episodeScanCache.delete(cacheKey);
          return null;
        }
      }
    );
    const episodes = inspected
      .filter(Boolean)
      .sort((a, b) => (a.episodeNumber || 0) - (b.episodeNumber || 0) || a.name.localeCompare(b.name, 'zh-CN'));
    res.json({ success: true, data: episodes });
  } catch (e) {
    res.json({ success: false, error: e.message });
  }
});

// ========== API: PDF 内嵌预览 ==========
app.get('/api/pdf', async (req, res) => {
  try {
    const rootDir = resolveRoot(req.query.root);
    if (!req.query.path) return res.status(400).end();
    const filePath = assertWithinRoot(rootDir, req.query.path, { type: 'file' });
    if (path.extname(filePath).toLowerCase() !== '.pdf') return res.status(415).end();
    const stats = await fs.promises.stat(filePath);
    if (stats.size > PDF_PREVIEW_LIMIT) return res.status(413).end();
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': 'inline',
      'Content-Length': String(stats.size),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    });
    const stream = fs.createReadStream(filePath);
    stream.on('error', error => res.destroy(error));
    res.on('close', () => stream.destroy());
    stream.pipe(res);
  } catch (e) {
    if (!res.headersSent) res.status(400).end();
    else res.destroy();
  }
});

// ========== API: ZIP 压缩包列表与文本条目预览 ==========
const ZIP_ENTRY_TEXT_LIMIT = 5 * 1024 * 1024;
app.get('/api/zip', async (req, res) => {
  try {
    const rootDir = resolveRoot(req.query.root);
    const filePath = assertWithinRoot(rootDir, req.query.path, { type: 'file' });
    if (path.extname(filePath).toLowerCase() !== '.zip') return res.json({ success: false, error: '不是 ZIP 压缩包' });
    const stats = await fs.promises.stat(filePath);
    if (stats.size > ZIP_PREVIEW_LIMIT) return res.json({ success: false, error: '压缩包超过 500 MB，暂不预览' });
    const buffer = await fs.promises.readFile(filePath);
    const zip = await JSZip.loadAsync(buffer);
    const allEntries = Object.values(zip.files);
    if (!req.query.entry) {
      const fileEntries = allEntries.filter(entry => !entry.dir);
      const entries = fileEntries.slice(0, 500).map(entry => ({
        name: entry.name,
        size: entry._data && Number.isFinite(entry._data.uncompressedSize) ? entry._data.uncompressedSize : 0
      }));
      return res.json({ success: true, entries, truncated: fileEntries.length > 500, total: fileEntries.length });
    }
    const entry = zip.file(String(req.query.entry));
    if (!entry) return res.json({ success: false, error: '压缩包内未找到该文件' });
    const textExtensions = new Set(['.txt', '.md', '.json', '.csv', '.log', '.xml', '.html', '.css', '.js', '.yml', '.yaml', '.ini', '.srt']);
    if (!textExtensions.has(path.extname(entry.name).toLowerCase())) {
      return res.json({ success: false, error: '仅支持预览压缩包内的文本文件' });
    }
    const entrySize = entry._data && Number.isFinite(entry._data.uncompressedSize) ? entry._data.uncompressedSize : 0;
    if (entrySize > ZIP_ENTRY_TEXT_LIMIT) {
      return res.json({ success: false, error: '该条目解压后超过 5 MB，暂不预览' });
    }
    const entryBuffer = await entry.async('nodebuffer');
    if (entryBuffer.length > ZIP_ENTRY_TEXT_LIMIT) {
      return res.json({ success: false, error: '该条目解压后超过 5 MB，暂不预览' });
    }
    const content = entryBuffer.toString('utf8');
    const limit = 200000;
    res.json({ success: true, entry: entry.name, content: content.slice(0, limit), truncated: content.length > limit });
  } catch (e) {
    res.json({ success: false, error: e.message });
  }
});

// ========== API: 全目录文件名与全文搜索 ==========
const SEARCH_CONTENT_EXTENSIONS = new Set(['.docx', '.xlsx', '.txt', '.md', '.json', '.csv', '.log']);
const SEARCH_SKIP_DIRECTORIES = new Set(['node_modules', '撤回文件夹', '备份文件夹', '操作日志', '.git']);

async function searchRootFiles(rootDir, query, options = {}) {
  const q = query.toLowerCase();
  const limit = options.limit || 12;
  const contentMode = options.content !== false;
  const nameMatches = [];
  const contentMatches = [];
  let scannedFiles = 0;
  let scannedDirectories = 0;
  const queue = [{ dir: rootDir, depth: 0 }];
  while (queue.length && scannedFiles < 8000 && (nameMatches.length < limit || contentMatches.length < limit)) {
    const { dir, depth } = queue.shift();
    let entries;
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch (e) {
      continue;
    }
    scannedDirectories++;
    for (const entry of entries) {
      if (isIgnoredEntryName(entry.name) || entry.isSymbolicLink()) continue;
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (depth >= 6 || SEARCH_SKIP_DIRECTORIES.has(entry.name) || isProjectDirectory(fullPath)) continue;
        queue.push({ dir: fullPath, depth: depth + 1 });
        if (nameMatches.length < limit && entry.name.toLowerCase().includes(q)) {
          nameMatches.push({ type: 'directory', name: entry.name, fullPath: toPosix(fullPath), parent: toPosix(path.relative(rootDir, dir)) || '.' });
        }
        continue;
      }
      if (!entry.isFile()) continue;
      if (scannedFiles >= 8000) break;
      scannedFiles++;
      if (scannedFiles % 200 === 0) await yieldToEventLoop();
      if (nameMatches.length < limit && entry.name.toLowerCase().includes(q)) {
        nameMatches.push({
          type: 'file',
          name: entry.name,
          fullPath: toPosix(fullPath),
          parent: toPosix(path.relative(rootDir, dir)) || '.',
          kind: path.extname(entry.name).slice(1).toLowerCase()
        });
        continue;
      }
      if (!contentMode || contentMatches.length >= limit) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!SEARCH_CONTENT_EXTENSIONS.has(ext)) continue;
      try {
        const stats = await fs.promises.stat(fullPath);
        if (stats.size > SEARCH_CONTENT_LIMIT) continue;
        let text = '';
        if (ext === '.docx') {
          const extracted = await mammoth.extractRawText({ path: fullPath });
          text = extracted.value || '';
        } else if (ext === '.xlsx') {
          const workbook = XLSX.readFile(fullPath, { cellDates: false });
          text = workbook.SheetNames.map(name => XLSX.utils.sheet_to_csv(workbook.Sheets[name])).join('\n');
        } else {
          text = await fs.promises.readFile(fullPath, 'utf8');
        }
        const index = text.toLowerCase().indexOf(q);
        if (index >= 0) {
          const start = Math.max(0, index - 40);
          const snippet = text.slice(start, index + q.length + 80).replace(/\s+/g, ' ').trim();
          contentMatches.push({
            type: 'file',
            name: entry.name,
            fullPath: toPosix(fullPath),
            parent: toPosix(path.relative(rootDir, dir)) || '.',
            snippet,
            kind: ext.slice(1)
          });
        }
      } catch (e) {}
    }
  }
  return {
    nameMatches: nameMatches.slice(0, limit),
    contentMatches: contentMatches.slice(0, limit),
    scannedFiles,
    scannedDirectories
  };
}

app.get('/api/search-files', async (req, res) => {
  try {
    const rootDir = resolveRoot(req.query.root);
    const query = String(req.query.q || '').trim();
    if (!query) {
      return res.json({ success: true, data: { nameMatches: [], contentMatches: [], scannedFiles: 0, scannedDirectories: 0 } });
    }
    const parsedLimit = Number.parseInt(req.query.limit || '12', 10);
    const limit = Number.isInteger(parsedLimit) && parsedLimit > 0 ? Math.min(parsedLimit, 30) : 12;
    const data = await searchRootFiles(rootDir, query, { limit, content: req.query.content !== '0' });
    res.json({ success: true, data });
  } catch (e) {
    res.json({ success: false, error: e.message });
  }
});

// ========== API: 全部音频列表（跨文件夹播放） ==========
app.get('/api/audio-list', async (req, res) => {
  try {
    const rootDir = resolveRoot(req.query.root);
    const result = await collectMatchingFiles(rootDir, fullPath => AUDIO_EXTENSIONS.has(path.extname(fullPath).toLowerCase()), {});
    const files = result.files.map(fullPath => ({
      name: path.basename(fullPath),
      fullPath: toPosix(fullPath),
      relativePath: toPosix(path.relative(rootDir, fullPath))
    }));
    const episodeNumber = name => {
      const match = String(name).match(/第\s*(\d+)\s*集/);
      return match ? Number(match[1]) : Infinity;
    };
    files.sort((a, b) => {
      const episodeA = episodeNumber(a.name);
      const episodeB = episodeNumber(b.name);
      if (episodeA !== episodeB) return episodeA - episodeB;
      return a.name.localeCompare(b.name, 'zh-CN', { numeric: true });
    });
    res.json({ success: true, data: files.slice(0, 2000), truncated: files.length > 2000 });
  } catch (e) {
    res.json({ success: false, error: e.message });
  }
});

// ========== API: 重复音频检测 ==========
app.get('/api/duplicate-audio', async (req, res) => {
  try {
    const rootDir = resolveRoot(req.query.root);
    const result = await collectMatchingFiles(rootDir, fullPath => AUDIO_EXTENSIONS.has(path.extname(fullPath).toLowerCase()), {});
    const bySize = new Map();
    for (const fullPath of result.files) {
      try {
        const stats = await fs.promises.stat(fullPath);
        if (!stats.size) continue;
        if (!bySize.has(stats.size)) bySize.set(stats.size, []);
        bySize.get(stats.size).push(fullPath);
      } catch (e) {}
    }
    const allCandidates = [...bySize.values()].filter(list => list.length > 1).flat();
    const candidates = allCandidates.slice(0, 200);
    const byHash = new Map();
    for (const fullPath of candidates) {
      try {
        const hash = await hashFileSha256(fullPath);
        if (!byHash.has(hash)) byHash.set(hash, []);
        const stats = await fs.promises.stat(fullPath);
        byHash.get(hash).push({
          name: path.basename(fullPath),
          fullPath: toPosix(fullPath),
          relativePath: toPosix(path.relative(rootDir, fullPath)),
          size: stats.size
        });
      } catch (e) {}
    }
    const groups = [...byHash.entries()]
      .filter(([, files]) => files.length > 1)
      .map(([hash, files]) => ({ hash, size: files[0].size, files }));
    res.json({ success: true, data: groups, scannedAudio: result.files.length, truncated: allCandidates.length > candidates.length });
  } catch (e) {
    res.json({ success: false, error: e.message });
  }
});

// ========== API: 可恢复的批量重命名 / 拖拽移动 ==========
function executeReversibleMoves(rootDir, taskId, type, moves) {
  const manifest = createTaskManifest(rootDir, taskId, type, moves.map(move => ({
    fromRelativePath: toPosix(path.relative(rootDir, move.from)),
    toRelativePath: toPosix(path.relative(rootDir, move.to)),
    status: 'pending'
  })));
  const entries = [];
  try {
    for (const item of manifest.items) {
      const fromPath = assertWithinRoot(rootDir, path.join(rootDir, item.fromRelativePath), { mustExist: false });
      const toPath = assertWithinRoot(rootDir, path.join(rootDir, item.toRelativePath), { mustExist: false });
      if (!fs.existsSync(fromPath)) throw new Error(`源项目不存在：${item.fromRelativePath}`);
      if (fs.existsSync(toPath) && !isSamePath(fromPath, toPath)) throw new Error(`目标位置已存在同名项目：${item.toRelativePath}`);
    }
    manifest.items.forEach((item, index) => {
      const fromPath = assertWithinRoot(rootDir, path.join(rootDir, item.fromRelativePath), { mustExist: false });
      const tempPath = path.join(path.dirname(fromPath), `.ming-story-move-${taskId}-${index}.tmp`);
      fs.renameSync(fromPath, tempPath);
      entries.push({ item, fromPath, currentPath: tempPath });
    });
    entries.forEach(entry => {
      const toPath = assertWithinRoot(rootDir, path.join(rootDir, entry.item.toRelativePath), { mustExist: false });
      fs.mkdirSync(path.dirname(toPath), { recursive: true });
      if (fs.existsSync(toPath)) throw new Error(`目标位置已存在同名项目：${entry.item.toRelativePath}`);
      fs.renameSync(entry.currentPath, toPath);
      entry.currentPath = toPath;
      entry.item.status = 'done';
    });
    saveTaskManifest(rootDir, manifest);
    return { manifest, doneCount: entries.length };
  } catch (error) {
    for (const entry of entries.reverse()) {
      try {
        if (fs.existsSync(entry.currentPath) && (isSamePath(entry.currentPath, entry.fromPath) || !fs.existsSync(entry.fromPath))) {
          fs.mkdirSync(path.dirname(entry.fromPath), { recursive: true });
          fs.renameSync(entry.currentPath, entry.fromPath);
        }
      } catch (e) {}
    }
    removeTaskDirectory(rootDir, taskId);
    throw error;
  }
}

app.post('/api/batch-rename', (req, res) => {
  const finishMutation = beginMutation();
  let releaseTaskLock = null;
  try {
    const rootDir = resolveRoot(req.body.root);
    const dirPath = assertWithinRoot(rootDir, path.join(rootDir, String(req.body.dir || '')), { type: 'directory' });
    const dirRelative = toPosix(path.relative(rootDir, dirPath));
    const dirTop = dirRelative.split('/')[0];
    if (dirTop === '备份文件夹' || dirTop === '操作日志' || dirTop === '撤回文件夹') throw new Error('不能重命名系统数据文件夹内的文件');
    const items = Array.isArray(req.body.items) ? req.body.items : [];
    if (!items.length) throw new Error('没有需要重命名的文件');
    if (items.length > 200) throw new Error('一次最多重命名 200 个项目');
    const moves = items.map(item => {
      const fromName = String(item.from || '');
      const toName = String(item.to || '');
      if (!fromName || !toName) throw new Error('文件名不能为空');
      if (fromName === '.' || fromName === '..' || toName === '.' || toName === '..') throw new Error('文件名不能是 . 或 ..');
      if (/[\\/]/.test(fromName) || /[\\/]/.test(toName)) throw new Error('文件名不能包含路径分隔符');
      if (/[<>:"/\\|?*\x00-\x1f]/.test(toName) || /[. ]$/.test(toName)) throw new Error(`目标文件名无效：${toName}`);
      if (fromName === toName) return null;
      const fromPath = assertWithinRoot(rootDir, path.join(dirPath, fromName), { mustExist: false });
      const toPath = assertWithinRoot(rootDir, path.join(dirPath, toName), { mustExist: false });
      return { from: fromPath, to: toPath };
    }).filter(Boolean);
    if (!moves.length) throw new Error('没有文件名发生变化');
    const seenTargets = new Set();
    for (const move of moves) {
      const key = move.to.toLowerCase();
      if (seenTargets.has(key)) throw new Error(`多个文件重命名为同一名称：${path.basename(move.to)}`);
      seenTargets.add(key);
    }
    const taskId = createTaskId('rename');
    releaseTaskLock = acquireTaskLock(rootDir, taskId);
    const result = executeReversibleMoves(rootDir, taskId, 'rename', moves);
    const logWarning = tryWriteLog(rootDir, '批量重命名', `重命名任务 ${taskId}，共 ${result.doneCount} 个项目`);
    res.json({ success: true, taskId, count: result.doneCount, items: result.manifest.items, warning: logWarning });
  } catch (e) {
    res.json({ success: false, code: e.code, error: e.message });
  } finally {
    if (releaseTaskLock) releaseTaskLock();
    finishMutation();
  }
});

app.post('/api/move-entry', async (req, res) => {
  const finishMutation = beginMutation();
  let releaseTaskLock = null;
  try {
    const rootDir = resolveRoot(req.body.root);
    const fromPath = assertWithinRoot(rootDir, req.body.from, { mustExist: false });
    const toDir = assertWithinRoot(rootDir, req.body.toDir, { type: 'directory' });
    if (!fs.existsSync(fromPath)) throw new Error('源文件或文件夹不存在');
    if (isSamePath(fromPath, rootDir)) throw new Error('不能移动管理目录本身');
    if (isSamePath(fromPath, __dirname) || isSamePath(fromPath, toDir)) throw new Error('不能移动该位置');
    if (isSamePath(path.dirname(fromPath), toDir)) throw new Error('目标位置与当前位置相同');
    const isProtectedDataPath = targetPath => {
      const relative = toPosix(path.relative(rootDir, targetPath));
      const top = relative.split('/')[0];
      return top === '备份文件夹' || top === '操作日志' || top === '撤回文件夹';
    };
    if (isProtectedDataPath(fromPath) || isProtectedDataPath(toDir)) throw new Error('不能移动系统数据文件夹内的项目');
    const reserved = new Set(['备份文件夹', '撤回文件夹', '操作日志']);
    if (reserved.has(path.basename(fromPath)) && isSamePath(path.dirname(fromPath), rootDir)) throw new Error('不能移动系统保留文件夹');
    const fromStats = await fs.promises.stat(fromPath);
    const normalizeCase = value => (process.platform === 'win32' ? value.toLowerCase() : value);
    if (fromStats.isDirectory() && (isSamePath(toDir, fromPath) || normalizeCase(toDir).startsWith(normalizeCase(fromPath) + path.sep))) throw new Error('不能把文件夹移动到其自身内部');
    const targetPath = path.join(toDir, path.basename(fromPath));
    if (fs.existsSync(targetPath)) throw new Error('目标位置已存在同名项目');
    const taskId = createTaskId('move');
    releaseTaskLock = acquireTaskLock(rootDir, taskId);
    const result = executeReversibleMoves(rootDir, taskId, 'move-entry', [{ from: fromPath, to: targetPath }]);
    const logWarning = tryWriteLog(rootDir, '移动项目', `${toPosix(path.relative(rootDir, fromPath))} → ${toPosix(path.relative(rootDir, targetPath))}`);
    res.json({ success: true, taskId, from: toPosix(fromPath), to: toPosix(targetPath), warning: logWarning });
  } catch (e) {
    res.json({ success: false, code: e.code, error: e.message });
  } finally {
    if (releaseTaskLock) releaseTaskLock();
    finishMutation();
  }
});

async function restorePathMovesTask(rootDir, taskId, manifest) {
  const results = [];
  for (const item of manifest.items) {
    if (item.restoredAt) continue;
    if (['failed', 'missing', 'changed'].includes(item.status)) continue;
    try {
      const currentPath = assertWithinRoot(rootDir, path.join(rootDir, item.toRelativePath), { mustExist: false });
      const originalPath = assertWithinRoot(rootDir, path.join(rootDir, item.fromRelativePath), { mustExist: false });
      if (!fs.existsSync(currentPath)) {
        item.status = 'missing';
        results.push({ file: item.toRelativePath, restored: false, skipped: true, reason: '移动后的项目不存在，可能已被再次移动或删除' });
        continue;
      }
      const sameLocation = isSamePath(currentPath, originalPath);
      if (!sameLocation && fs.existsSync(originalPath)) {
        results.push({ file: item.fromRelativePath, restored: false, skipped: true, reason: '原位置已有同名项目，未覆盖' });
        continue;
      }
      fs.mkdirSync(path.dirname(originalPath), { recursive: true });
      fs.renameSync(currentPath, originalPath);
      item.restoredAt = new Date().toISOString();
      item.status = 'restored';
      try { saveTaskManifest(rootDir, manifest); } catch (e) {}
      results.push({ file: item.fromRelativePath, restored: true });
    } catch (e) {
      results.push({ file: item.toRelativePath, restored: false, error: e.message });
    }
  }
  manifest.lastRestoreAt = new Date().toISOString();
  try { saveTaskManifest(rootDir, manifest); } catch (e) {}
  const restoredCount = results.filter(item => item.restored).length;
  const skippedCount = results.filter(item => item.skipped).length;
  const failedCount = results.filter(item => !item.restored && !item.skipped).length;
  const action = manifest.type === 'rename' ? '撤回批量重命名' : '撤回移动';
  const logWarning = tryWriteLog(rootDir, action, `恢复任务 ${taskId}，成功 ${restoredCount}，跳过 ${skippedCount}，失败 ${failedCount}`);
  return {
    data: results,
    restoredCount,
    taskType: manifest.type,
    warning: logWarning,
    summary: { success: restoredCount, skipped: skippedCount, failed: failedCount }
  };
}

// ========== API: 数据维护（备份、校验、清理、日志导出） ==========
app.get('/api/backups-inspect', (req, res) => {
  try {
    const rootDir = resolveRoot(req.query.root);
    const backupDir = assertWithinRoot(rootDir, path.join(rootDir, '备份文件夹'), { mustExist: false });
    const tasks = [];
    const issues = [];
    if (fs.existsSync(backupDir)) {
      for (const entry of fs.readdirSync(backupDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const manifestPath = path.join(backupDir, entry.name, 'manifest.json');
        if (!fs.existsSync(manifestPath)) continue;
        try {
          const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
          if (!Array.isArray(manifest.items)) {
            issues.push({ taskId: entry.name, issue: '任务记录不完整' });
            continue;
          }
          let pending = 0;
          const missingFiles = [];
          for (const item of manifest.items) {
            if (item.restoredAt || ['failed', 'changed', 'missing', 'not-moved'].includes(item.status)) continue;
            pending++;
            const relative = item.backupRelativePath || item.movedRelativePath || item.toRelativePath;
            if (!relative) continue;
            let target = null;
            try {
              target = assertWithinRoot(rootDir, path.join(rootDir, relative), { mustExist: false });
            } catch (e) {
              target = null;
            }
            if (!target || !fs.existsSync(target)) missingFiles.push(relative);
          }
          if (missingFiles.length) issues.push({ taskId: entry.name, issue: `缺少 ${missingFiles.length} 个备份文件`, files: missingFiles.slice(0, 5) });
          tasks.push({ taskId: manifest.taskId, type: manifest.type, createdAt: manifest.createdAt, pending, valid: missingFiles.length === 0 });
        } catch (e) {
          issues.push({ taskId: entry.name, issue: '任务记录无法解析' });
        }
      }
    }
    res.json({ success: true, data: { tasks, issues } });
  } catch (e) {
    res.json({ success: false, error: e.message });
  }
});

let rootBackupInProgress = false;
app.post('/api/root-backup', async (req, res) => {
  if (rootBackupInProgress) {
    return res.json({ success: false, code: 'TASK_BUSY', error: '已有目录备份正在进行，请等待完成后再试' });
  }
  rootBackupInProgress = true;
  const finishMutation = beginMutation();
  try {
    const rootDir = resolveRoot(req.body.root);
    const backupDir = assertWithinRoot(rootDir, path.join(rootDir, '备份文件夹'), { mustExist: false });
    fs.mkdirSync(backupDir, { recursive: true });
    const MAX_BYTES = 200 * 1024 * 1024;
    const collected = await collectMatchingFiles(rootDir, fullPath => {
      const ext = path.extname(fullPath).toLowerCase();
      return !AUDIO_EXTENSIONS.has(ext) && ext !== '.zip';
    }, {});
    const zip = new JSZip();
    let totalBytes = 0;
    let addedCount = 0;
    let skipped = 0;
    for (const fullPath of collected.files) {
      try {
        const stats = await fs.promises.stat(fullPath);
        if (stats.size > 20 * 1024 * 1024 || totalBytes + stats.size > MAX_BYTES) {
          skipped++;
          continue;
        }
        totalBytes += stats.size;
        zip.file(toPosix(path.relative(rootDir, fullPath)), await fs.promises.readFile(fullPath));
        addedCount++;
      } catch (e) {
        skipped++;
      }
    }
    const stamp = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 17);
    const fileName = `目录备份-${stamp}.zip`;
    const targetPath = assertWithinRoot(rootDir, path.join(backupDir, fileName), { mustExist: false });
    const tempPath = assertWithinRoot(rootDir, path.join(backupDir, `.root-backup-${process.pid}-${crypto.randomBytes(3).toString('hex')}.tmp`), { mustExist: false });
    const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
    try {
      fs.writeFileSync(tempPath, buffer);
      fs.renameSync(tempPath, targetPath);
    } catch (e) {
      try { if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath); } catch (ignored) {}
      throw e;
    }
    let verified = false;
    try {
      const checkZip = await JSZip.loadAsync(buffer);
      verified = Object.keys(checkZip.files).length >= addedCount;
    } catch (e) {
      verified = false;
    }
    const existing = fs.readdirSync(backupDir).filter(name => /^目录备份-\d+\.zip$/.test(name)).sort().reverse();
    existing.slice(5).forEach(name => {
      try { fs.unlinkSync(path.join(backupDir, name)); } catch (e) {}
    });
    const logWarning = tryWriteLog(rootDir, '目录备份', `已备份 ${addedCount} 个文件（${totalBytes} 字节）到 ${fileName}`);
    res.json({ success: true, fileName, file: toPosix(targetPath), count: addedCount, bytes: totalBytes, skipped, verified, warning: logWarning });
  } catch (e) {
    res.json({ success: false, error: e.message });
  } finally {
    rootBackupInProgress = false;
    finishMutation();
  }
});

app.post('/api/backups-cleanup', (req, res) => {
  const finishMutation = beginMutation();
  try {
    const rootDir = resolveRoot(req.body.root);
    const mode = String(req.body.mode || 'restored');
    const backupDir = assertWithinRoot(rootDir, path.join(rootDir, '备份文件夹'), { mustExist: false });
    if (!fs.existsSync(backupDir)) return res.json({ success: true, removed: 0, removedItems: [] });
    const removedItems = [];
    if (mode === 'old-root') {
      const rootBackups = fs.readdirSync(backupDir).filter(name => /^目录备份-\d+\.zip$/.test(name)).sort().reverse();
      rootBackups.slice(3).forEach(name => {
        try {
          fs.unlinkSync(path.join(backupDir, name));
          removedItems.push(name);
        } catch (e) {}
      });
    } else {
      for (const entry of fs.readdirSync(backupDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const manifestPath = path.join(backupDir, entry.name, 'manifest.json');
        if (!fs.existsSync(manifestPath)) continue;
        try {
          const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
          if (!Array.isArray(manifest.items) || isTaskLocked(rootDir, manifest.taskId)) continue;
          const resolved = manifest.items.every(item => item.restoredAt || ['failed', 'changed', 'missing', 'not-moved'].includes(item.status));
          if (!resolved) continue;
          fs.rmSync(path.join(backupDir, entry.name), { recursive: true, force: true });
          removedItems.push(entry.name);
        } catch (e) {}
      }
    }
    res.json({ success: true, removed: removedItems.length, removedItems });
  } catch (e) {
    res.json({ success: false, error: e.message });
  } finally {
    finishMutation();
  }
});

app.get('/api/logs-export', async (req, res) => {
  try {
    const rootDir = resolveRoot(req.query.root);
    const logDir = assertWithinRoot(rootDir, path.join(rootDir, '操作日志'), { mustExist: false });
    if (!fs.existsSync(logDir)) return res.type('text/plain; charset=utf-8').send('');
    const files = (await fs.promises.readdir(logDir)).filter(name => name.endsWith('.log')).sort().reverse();
    res.set({
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Disposition': 'attachment; filename="operation-logs.txt"',
      'Cache-Control': 'no-store'
    });
    const writeChunk = chunk => new Promise(resolve => {
      if (res.destroyed || res.writableEnded) return resolve();
      if (res.write(chunk)) return resolve();
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        res.off('drain', finish);
        res.off('close', finish);
        resolve();
      };
      res.once('drain', finish);
      res.once('close', finish);
    });
    for (const filename of files) {
      await writeChunk(`===== ${filename} =====\n`);
      const stream = fs.createReadStream(path.join(logDir, filename), { encoding: 'utf8' });
      for await (const chunk of stream) await writeChunk(chunk);
      await writeChunk('\n');
    }
    res.end();
  } catch (e) {
    if (res.headersSent) res.destroy(e);
    else res.status(400).json({ success: false, error: e.message });
  }
});

app.post('/api/logs-cleanup', async (req, res) => {
  const finishMutation = beginMutation();
  try {
    const rootDir = resolveRoot(req.body.root);
    const days = Number.parseInt(req.body.days, 10);
    if (!Number.isInteger(days) || days < 1 || days > 3650) throw new Error('保留天数必须是 1 到 3650 之间的整数');
    const logDir = assertWithinRoot(rootDir, path.join(rootDir, '操作日志'), { mustExist: false });
    if (!fs.existsSync(logDir)) return res.json({ success: true, removed: [] });
    const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toLocaleDateString('sv-SE');
    const removed = [];
    for (const filename of await fs.promises.readdir(logDir)) {
      if (!/^\d{4}-\d{2}-\d{2}\.log$/.test(filename)) continue;
      const date = filename.slice(0, 10);
      if (date >= cutoff) continue;
      try {
        await fs.promises.unlink(path.join(logDir, filename));
        removed.push(filename);
      } catch (e) {}
    }
    res.json({ success: true, removed });
  } catch (e) {
    res.json({ success: false, error: e.message });
  } finally {
    finishMutation();
  }
});

app.post('/api/client-error', (req, res) => {
  try {
    const message = String(req.body.message || '').slice(0, 1000);
    const stack = String(req.body.stack || '').slice(0, 2000);
    const source = String(req.body.source || '').slice(0, 500);
    if (!message) return res.json({ success: false, error: '错误信息为空' });
    try {
      fs.appendFileSync(ERROR_LOG, `[${new Date().toISOString()}] [前端错误] ${message}${source ? ` @ ${source}` : ''}${stack ? `\n${stack}` : ''}\n`, 'utf8');
    } catch (e) {}
    res.json({ success: true });
  } catch (e) {
    res.json({ success: false, error: e.message });
  }
});

let serverInstance = null;
let shutdownStarted = false;

function writeServerState(port) {
  const state = {
    pid: process.pid,
    port,
    host: HOST,
    nodePath: process.execPath,
    serverPath: __filename,
    projectDir: __dirname,
    shutdownToken: SHUTDOWN_TOKEN,
    startedAt: new Date().toISOString()
  };
  const tempPath = `${STATE_FILE}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tempPath, JSON.stringify(state, null, 2), 'utf8');
    fs.renameSync(tempPath, STATE_FILE);
  } finally {
    try { if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath); } catch (e) {}
  }
}

function cleanupServerState() {
  try {
    if (!fs.existsSync(STATE_FILE)) return;
    const state = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    if (state.pid === process.pid) fs.unlinkSync(STATE_FILE);
  } catch (e) {
    // State cleanup must not prevent shutdown.
  }
}

function writeStartupError(error) {
  try {
    fs.appendFileSync(ERROR_LOG, `[${new Date().toISOString()}] 服务错误：${error.stack || error.message || error}\n`, 'utf8');
  } catch (e) {}
}

function checkExistingProjectService(port, timeoutMs = 800) {
  return new Promise(resolve => {
    const request = http.get({ hostname: HOST, port, path: '/api/health', timeout: timeoutMs }, response => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', chunk => { body += chunk; });
      response.on('end', () => {
        try {
          const data = JSON.parse(body);
          resolve(Boolean(data && data.success && typeof data.projectDir === 'string' && isSamePath(data.projectDir, __dirname)));
        } catch (e) {
          resolve(false);
        }
      });
    });
    request.on('error', () => resolve(false));
    request.on('timeout', () => {
      request.destroy();
      resolve(false);
    });
  });
}

function listenOnAvailablePort(port = START_PORT) {
  return new Promise((resolve, reject) => {
    const server = app.listen(port, HOST);
    server.once('listening', () => {
      try {
        writeServerState(port);
        serverInstance = server;
        console.log(`文件管理系统已启动: http://${HOST}:${port}`);
        console.log(`管理目录: ${DEFAULT_ROOT}`);
        resolve({ server, port });
      } catch (error) {
        server.close(() => reject(error));
      }
    });
    server.once('error', async error => {
      if (error.code !== 'EADDRINUSE') return reject(error);
      const existing = await checkExistingProjectService(port);
      if (existing) {
        const alreadyRunning = new Error(`文件管理系统已在运行: http://${HOST}:${port}`);
        alreadyRunning.code = 'ALREADY_RUNNING';
        alreadyRunning.port = port;
        return reject(alreadyRunning);
      }
      if (port < MAX_PORT) resolve(listenOnAvailablePort(port + 1));
      else reject(error);
    });
  });
}

function shutdown() {
  if (shutdownStarted) return;
  shutdownStarted = true;
  if (!serverInstance) return process.exit(0);
  serverInstance.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 10000).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('exit', cleanupServerState);

if (require.main === module) {
  listenOnAvailablePort().catch(error => {
    if (error.code === 'ALREADY_RUNNING') {
      console.log(error.message);
      process.exit(0);
      return;
    }
    cleanupServerState();
    writeStartupError(error);
    console.error(`服务启动失败: ${error.message}`);
    process.exit(1);
  });
}

module.exports = { app, listenOnAvailablePort, resolveRoot, assertWithinRoot, replaceFileSafely };
