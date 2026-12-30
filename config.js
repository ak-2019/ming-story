const path = require('path');

// 服务监听配置
const HOST = process.env.HOST || '127.0.0.1';
const parsedStartPort = Number.parseInt(process.env.PORT || '3000', 10);
const START_PORT = Number.isInteger(parsedStartPort) && parsedStartPort > 0 && parsedStartPort < 65536 ? parsedStartPort : 3000;
const defaultMaxPort = Math.min(65535, START_PORT + 10);
const parsedMaxPort = Number.parseInt(process.env.MAX_PORT || String(defaultMaxPort), 10);
const MAX_PORT = Number.isInteger(parsedMaxPort) && parsedMaxPort >= START_PORT && parsedMaxPort < 65536 ? parsedMaxPort : defaultMaxPort;

// 状态与错误日志
const STATE_FILE = process.env.FILE_MANAGER_STATE_FILE || path.join(__dirname, '.file-manager-state.json');
const ERROR_LOG = process.env.FILE_MANAGER_ERROR_LOG || path.join(__dirname, '启动错误.log');

// 默认根目录：当前文件夹的上级目录
const DEFAULT_ROOT = path.resolve(__dirname, '..');

// 音频类型
const AUDIO_MIME_TYPES = Object.freeze({
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
  '.ogg': 'audio/ogg',
  '.wma': 'audio/x-ms-wma'
});
const AUDIO_FORMAT_DETAILS = Object.freeze({
  '.wav': {
    introduction: 'WAV 通常保存未压缩的 PCM 音频，保留完整波形，适合录音、剪辑和归档。',
    comparison: '相比 MP3、AAC、M4A，WAV 通常更大，但没有有损压缩；相比 FLAC，同为无损时 WAV 通常更大，但编辑兼容性更直接。'
  }
});
const AUDIO_EXTENSIONS = new Set(Object.keys(AUDIO_MIME_TYPES));
const WORD_EXTENSIONS = new Set(['.doc', '.docx']);

// 业务规则
const EPISODE_NAME_PATTERN = /第\s*\d+\s*集/;
const SKIPPED_DIRECTORIES = new Set(['node_modules', '撤回文件夹', '备份文件夹', '操作日志']);
const DASHBOARD_SKIPPED_DIRECTORIES = new Set(['node_modules', '操作日志']);

// 预览与扫描限制
const PREVIEW_LIMITS = {
  word: 50 * 1024 * 1024,
  excel: 25 * 1024 * 1024,
  text: 5 * 1024 * 1024,
  image: 20 * 1024 * 1024
};
const EXCEL_PREVIEW_LIMITS = {
  sheets: 50,
  rowsPerSheet: 10000,
  columnsPerSheet: 500,
  cellsTotal: 200000
};
const TREE_PAGE_SIZE = 500;
const TREE_ENTRY_LIMIT = 20000;
const TREE_CACHE_TTL_MS = 30000;
const TREE_CACHE_MAX_DIRECTORIES = 20;
const TREE_STAT_CONCURRENCY = 16;
const LOG_VIEW_LIMIT = PREVIEW_LIMITS.text;
const LOG_VIEW_MAX_LINES = 10000;
const OFFICE_ZIP_LIMITS = {
  entries: 5000,
  totalUncompressed: 200 * 1024 * 1024,
  singleEntry: 100 * 1024 * 1024
};
const PDF_PREVIEW_LIMIT = 100 * 1024 * 1024;
const ZIP_PREVIEW_LIMIT = 500 * 1024 * 1024;
const SEARCH_CONTENT_LIMIT = 10 * 1024 * 1024;

module.exports = {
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
};
