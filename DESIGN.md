---
version: beta
name: 大明帝国 · 文件管理
description: "宣纸米白底的古典书卷风本地文件管理界面。以暖色纸本 (#f7f3eb) 为画布，朱砂红 (#c0392b) 为主强调色，页眉、按钮、徽记统一使用印章与宋体楷体语言。界面强调可读、可恢复、可预期：所有危险操作先扫描、再确认、后执行，且支持撤销。"
---

## 1. 定位与约束

- **定位**：本地离线工具，双击即用，不联网、无账号、无后台。
- **风格**：古典书卷 / 宣纸朱印。语义命名沿用卷首、卷目、正文、牌匾等意象，但组件与令牌保持现代实现。
- **技术约束**：原生 HTML/CSS/JS，无构建步骤；`index.html` 只保留结构与 `file://` 引导脚本，样式在 `styles.css`，逻辑按职责拆分为 `app/*.js`（core / chronology / preview / features / search / tools / main）；字体只用 Windows 自带字体，不引用在线字体或 CDN；不需要移动端适配，优先保证 1366×768 与 1920×1080。

## 2. 色彩令牌

所有颜色通过 `:root` CSS 变量引用，禁止在组件中直接书写十六进制色值。

### 品牌与强调

| 令牌 | 值 | 用途 |
| --- | --- | --- |
| `--primary` | `#c0392b` | 主按钮、选中态、印章、链接 |
| `--primary-hover` | `#a93226` | 主按钮悬停 / 按下 |
| `--primary-muted` | `#f5d6d0` | 选中背景、浅色强调面 |
| `--on-primary` | `#ffffff` | 强调色上的文字 |
| `--seal-ink` | `#fff8ec` | 印章内文字 |

### 纸本与墨色

| 令牌 | 值 | 用途 |
| --- | --- | --- |
| `--canvas` | `#f7f3eb` | 页面画布、卡片内衬 |
| `--surface-1` | `#ede8dd` | 侧栏、工具栏、卡片 |
| `--surface-2` | `#e3dccf` | 悬停、表头、输入底 |
| `--surface-3` | `#d6cebf` | 按下、分隔强调 |
| `--hairline` | `#d4c9b5` | 常规描边 |
| `--hairline-strong` | `#bfb49e` | 强描边、输入框 |
| `--gold-soft` | `rgba(176,138,62,0.32)` | 卷首金线、装饰线 |
| `--ink` | `#2c1810` | 正文、标题 |
| `--ink-muted` | `#5c4033` | 次级信息 |
| `--ink-subtle` | `#755e45` | 辅助说明、占位（对纸面 ≥ 4.5:1） |
| `--ink-tertiary` | `#b0a08a` | 禁用态、弱图标 |

### 语义色

| 令牌 | 值 | 用途 |
| --- | --- | --- |
| `--success` / `--success-hover` | `#27713a` / `#1e5c2e` | 成功、恢复、正常模块 |
| `--warning` / `--warning-hover` | `#d4a017` / `#b8860b` | 警告、扫描、正常返场 |
| `--warning-bg` | `#fbf1d6` | 警告信息底 |
| `--danger` / `--danger-hover` | `#c0392b` / `#a93226` | 危险操作、错误 |
| `--overlay` | `rgba(44,24,16,0.5)` | 弹窗遮罩 |

### 文件类型徽标

| 令牌 | 值 | 类型 |
| --- | --- | --- |
| `--word-badge` | `#7b4a2e` | Word |
| `--excel-badge` | `#3a6b35` | Excel |
| `--image-badge` | `#6b4c8a` | 图片 |
| `--text-badge` | `#8b7355` | 文本 / 日志 |
| `--folder-icon` / `--folder-open` | `#c49a3c` / `#a67c2e` | 普通文件夹 |

统计模块色：normal `#8b5a2b`、backup `#6b4c8a`、revoked `#2563a8`，通过 `.module-normal / .module-backup / .module-revoked` 设置 `--module-color` 与 `--module-soft`，不在内联样式中重复。

### 主题与字号

- 默认 `paper`（宣纸）使用上述令牌；`html[data-theme="eye"]`（护眼）与 `html[data-theme="dark"]`（暗色）在样式末尾整组覆盖同一批令牌（`--canvas`、`--surface-*`、`--hairline*`、`--ink*`、`--primary-muted`、`--overlay` 等），组件本身不写主题分支。
- 字号档位通过 `html[data-font-size="small"|"large"] .preview-area { zoom }` 缩放预览区，不逐组件改字号。
- 选择结果保存在 `fileManager_appearance_v1`，多标签页通过 `storage` 事件同步。

## 3. 字体与排版

- 界面字体：`'Microsoft YaHei', sans-serif`。
- 标题 / 卷毛笔意：`'SimSun', serif`（预览标题、统计标题、弹窗标题）。
- 印章 / 牌匾：`var(--seal-font)`，即 `'STKaiti', 'KaiTi', 'FangSong', 'SimSun', serif`。
- 等宽：`Consolas, monospace`（日志时间、快捷键）。

| 层级 | 字号 | 字重 | 用途 |
| --- | --- | --- | --- |
| 展示标题 | 20–22px | 700 | 顶栏品牌、统计标题 |
| 区块标题 | 15–17px | 700 | 预览标题、面板标题 |
| 正文 | 13–14px | 400 | 内容、列表 |
| 辅助 | 11–12px | 400–500 | 元信息、标签、提示 |
| 印章字 | 14–30px | 700 | 徽记、确认印 |

## 4. 布局与间距

- 结构：顶栏（54px）→ 主体两栏（可拖动侧栏默认 280px，范围 200–600px + 4px 拖柄 + 右侧内容区）。
- 内容区：工具栏（操作按钮）+ 预览区（`#previewArea`，自适应滚动）。
- 间距梯度：4 / 6 / 8 / 10 / 12 / 16 / 20 / 24 / 32px。
- 圆角：小控件 3–5px，卡片 6–8px，胶囊 `999px`，印章 4–6px 并带 -4°~-6° 旋转。
- 阴影三级：`--shadow-sm`（卡片）、`--shadow-md`（悬停 / 浮层）、`--shadow-lg`（弹窗）。

## 5. 组件规范

- **按钮**：`.btn` 基础态 + `.btn-primary` / `.btn-danger` / `.btn-warning` / `.btn-success` / `.btn-outline` 变体；图标按钮统一 `.btn-icon` 或 `.icon-btn`。必须覆盖 hover / active / focus-visible / disabled / `.is-busy` 状态，按下位移不超过 1px。
- **图标**：统一 24×24 线性图标，使用 `currentColor` 描边；优先复用 `<symbol>` 雪碧图（`<svg class="icon"><use href="#i-xxx"></use></svg>`），不在模板中重复内联路径。
- **表单**：输入框使用 `--canvas` 底色 + `--hairline-strong` 描边，聚焦时描边变 `--primary` 并带 3px 柔光。
- **弹窗**：`.modal-overlay > .modal`，顶部 3px 朱砂线；打开时 0.2s 淡入 + 0.28s 上移；确认框危险操作在勾选确认前禁用提交。
- **Toast**：右上角浮层，左侧 3px 语义色条 + 印章字，3s（错误 5s）自动消失，悬停暂停，点击可关闭。
- **状态**：空状态用牌匾/卷封意象；加载中用旋转 `.loading` 或进度条；错误信息统一「标题 + 原因 + 下一步」。
- **目录树**：选中项左侧 3px 朱砂竖条 + 渐变底；筛选命中用 `<mark>` 金色底；特殊文件夹（撤回 / 备份 / 日志）有专属颜色与徽标。
- **纪年时间轴**：吸顶年号条与比例刻度概览条组合为 `.chronology-sticky`；刻度分段宽度由 `--era-years` 控制，位置游标由 `--chronology-progress` 控制，完成进度由 `.chronology-scale-fill` 的 `--era-progress` 控制；三档视图通过 `.chronology[data-view]` 切换；年份详情使用右侧抽屉 `.chronology-drawer-overlay > .chronology-drawer`，与弹窗共用遮罩、Esc 关闭与焦点陷阱；大事记分类使用 `.cat-politics / .cat-military / .cat-culture / .cat-disaster` 语义类；创作状态使用 `.chronology-status-btn.status-todo/writing/done/proof` 与年份徽标同色系。
- **全局搜索**：`.global-search-overlay > .global-search-panel`，顶部朱砂线，`z-index` 位于抽屉之上、确认框之下；结果按来源分组（文件与全文、本地剧集、纪年与大事、日志），当前项 `.global-search-item.active` 使用朱砂柔底；顶部筛选条 `.global-search-filter` 复用胶囊标签样式，空状态分组带 `role="group" aria-label`。
- **音频播放列表**：`.audio-playlist` 复用纸面卡片样式，当前曲目使用 `.audio-playlist-item.active` 朱砂底与加粗文字；书签与范围切换使用 `.audio-*` 次级按钮，倍速按钮组含 1.25× / 1.5× 快捷项。
- **批量重命名与重复检测**：`.rename-row` 中 `.changed` 标出将被改名的行，`.conflict` 标出重名冲突；结果弹窗复用 `.result-item success/info/error` 与“撤回本次重命名”主按钮；`.duplicate-group` 按组展示重复音频，操作按钮为 `.btn-xs`。
- **维护面板**：`.maintenance-modal > .maintenance-section` 分“目录备份与校验 / 恢复任务批量处理 / 操作日志”三块，结果回显在顶部 `.maintenance-result`；所有清理与批量恢复操作先经确认框并勾选确认。
- **PDF / ZIP 预览**：PDF 直接内嵌 `/api/pdf`；ZIP 使用 `#zipPreview` 列出条目并支持文本条目预览。
- **打印模板**：`body` 追加 `is-printing-chronology` / `is-printing-year` 与 `print-template-view|landscape|cards|events` 类切换版式，模板选择保存在 `fileManager_chronology_print_template_v1`。

## 6. 动效

- 缓动：`--ease-out: cubic-bezier(0.22, 0.8, 0.24, 1)`。
- 时长令牌：`--duration-fast: 0.15s`、`--duration-base: 0.22s`、`--duration-slow: 0.32s`。
- 时长：控件反馈 0.15–0.2s，弹窗 0.28s，进度条流光 1.6s，牌匾火花 0.68s / 主题词 2.4s，骨架屏 1.4s。
- 必须遵守 `prefers-reduced-motion: reduce`：关闭位移、旋转、火花动画。

## 7. 交互与可访问性

- 所有可点击元素可键盘到达，`:focus-visible` 使用 `--focus-ring`。
- 图标按钮带 `aria-label` / `title`；对话框 `role="dialog" aria-modal="true"`；统计标签使用 `role="tablist/tab/tabpanel"`。
- 快捷键：`Esc` 按“全局搜索 → 牌匾 → 确认框 → 弹窗 → 抽屉”顺序关闭最上层浮层；`Ctrl+K` 全局搜索；`/` 聚焦侧栏筛选；`?` 快捷键帮助；`Ctrl+F` 聚焦 Word 搜索；目录树支持方向键与 Home/End；音频预览下 `Space` 播放/暂停、`←` `→` 快退/快进 5 秒、`[` `]` 降低/提高倍速。
- 破坏性操作（移动音频、删除段落、恢复覆盖、批量重命名、批量恢复、清理备份与日志、拖拽移动）统一使用二次确认弹层，先列清单、再勾选确认。
- 焦点陷阱优先级：确认框 > 弹窗 > 全局搜索面板 > 年份抽屉；关闭后焦点回到触发元素。

## 8. 代码约定

- HTML 中不出现内联 `onclick` / `oninput` / `onchange`，统一通过 `data-action` 与事件委托绑定。
- HTML 模板中不写内联 `style="..."`，样式落到语义 class；动态尺寸（进度宽度、饼图角度、树缩进）通过 CSS 自定义属性传入。
- 所有拼接进 HTML 的动态文本必须经过 `escapeHtml`；用户可控值不得拼进 JS 事件字符串。
- CSS 分层：基础重置 → 令牌 → 布局 → 组件 → 弹层 → 响应式 / 动效降级 / 打印；重复选择器必须合并，不靠后写规则覆盖前写规则。
- 前端资源：`index.html` 仅保留页面结构与 `file://` 引导脚本，样式在 `styles.css`，逻辑按职责拆分为 `app/core.js`、`app/chronology.js`、`app/preview.js`、`app/features.js`、`app/search.js`、`app/tools.js`、`app/main.js`（共享全局作用域，按加载顺序初始化）；纪年数据与剧集映射在 `data/`，通过 `/data/*` 读取；新增前端文件需同步 `build/build-portable.js`、`package.json` 检查脚本、`launcher.js` 必需文件清单与测试。
