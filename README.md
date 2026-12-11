<div align="center">

# 悬笺 EdgeNote

**Windows 桌面纸笺、待办与边缘灵动岛**

贴边灵动岛 · 三模 Markdown · `[[双链]]` 与导出 · FTS5 全文检索 · 24 种纸灵表情 · 公农历月历 · 纯本地离线

[![CI](https://github.com/whywuhaoyu/EdgeNote/actions/workflows/ci.yml/badge.svg)](https://github.com/whywuhaoyu/EdgeNote/actions/workflows/ci.yml)
[![Version](https://img.shields.io/badge/version-v0.4.40-5d6b4e?style=flat-square&labelColor=252a25)](https://github.com/whywuhaoyu/EdgeNote/releases)
[![Platform](https://img.shields.io/badge/platform-Windows%20x64-3a6494?style=flat-square&labelColor=252a25)](https://github.com/whywuhaoyu/EdgeNote/releases)
[![Package](https://img.shields.io/badge/zip-~10.4%20MB-6c5b7b?style=flat-square&labelColor=252a25)](https://github.com/whywuhaoyu/EdgeNote/releases)
[![License](https://img.shields.io/badge/license-GPL--3.0--only-765424?style=flat-square&labelColor=252a25)](LICENSE)

[功能概览](#功能概览) · [悬笺球与纸灵](#2-悬笺球纸灵表情与三层动效定制) · [Markdown 与双链](#3-三模-markdown-编辑器双链与标准导出) · [命令面板与检索](#4-全局命令面板与-fts5-全文检索) · [快捷键](#常用场景与快捷键) · [下载与安装](#下载与安装) · [更新记录](CHANGELOG.md)

<br />

<img src="docs/assets/hero-showcase.png" alt="悬笺 EdgeNote 桌面纸笺岛、自由画布、纸笺面板与桌面悬笺球" width="100%" />

</div>

---

## 简介

**悬笺 EdgeNote** 是用 **Rust + Tauri 2 + React** 写的 Windows 桌面纸笺与待办工具，围绕「平时不占桌面、记录不切窗口、整理成体系、数据留在本地」打磨日常体验：

- **贴边收起，一晃即出**：支持顶边胶囊、左/右贴边、6px 极简细边与自由桌面悬笺球，搭配贴边液态内凹耳翼与低频采样真实桌面毛玻璃。
- **全场景防误触**：内置鼠标穿透（`Ctrl+Alt+P`）、快捷显隐（`Ctrl+Alt+I`）、暂停悬停展开、录屏隐身与全屏应用自动避让。
- **三模 Markdown 与 `[[双链]]`**：基于 CodeMirror 6，支持实时排版 / 左右分栏 / 纯源码切换、`/` 斜杠菜单、`Ctrl+V` 本地截图自动去重落盘、`[[双链]]` 自动补全与反向链接，以及一键导出兼容 Obsidian 的标准 Markdown 文件夹。
- **命令面板与毫秒检索**：内置 SQLite WAL + FTS5 中文全文索引与全局命令面板（`Ctrl+K` / `>`），单字、多字与中英混合即时定位。
- **纸灵与三层悬笺球**：内置 24 种纸灵互动表情、10 款立体头饰装扮、圆球 / 圆角方 / 短胶囊三形态自适应、成长档案与拟人弯尾对话气泡、原生 32 位 ARGB 主题悬浮卡，以及「球面外观 × 球体动效 × 球内动效」三层独立定制。
- **轻量离线、按期结清**：重复待办点「完成本次」只结清当期，后续提醒继续有效；裁剪思源常用汉字子集后整包仅约 **10.4 MB**，无账号登录、无后台遥测。

---

## 功能概览

### 1. 多形态桌面停靠、贴边美学与防误触

在 **设置 → 停靠与展开** 与 **外观 → 纸笺岛 / 纸笺面板** 中，可按习惯自由组合桌面入口形态：

- **四种停靠 + 6px 极简细边**：支持顶部中央（可收起藏顶边或 6px 极简细边）、屏幕左侧、屏幕右侧与自由桌面悬笺球。
- **液态轮廓与真实毛玻璃**：支持贴边液态内凹耳翼（透明外侧不拦截鼠标点击）与低频后台采样的真实桌面毛玻璃，静止时自动降频减少资源占用。
- **防误触与快捷控制**：悬停缓冲防误触、编辑期自动防收起、多屏位置记忆、顶边滚轮速览（待办 / 进度 / 时钟）、鼠标穿透（`Ctrl+Alt+P`）、快捷显隐（`Ctrl+Alt+I`）、暂停悬停展开与录屏/共享屏幕隐身。
- **统一排序与面板尺寸管理**：纸笺面板、顶部胶囊与悬笺球共用同一排序与筛选源，面板拖拽调序即时同步悬笺球；展开面板支持贴外侧隐形细边拖拽调节宽高（带实时读数与 `Esc` 取消），预设档位与宽高滑杆统一收口至 **设置 → 外观 → 纸笺面板**。

<p align="center">
  <img src="docs/assets/dock-modes.png" alt="停靠与展开设置：顶部中央、屏幕左侧、屏幕右侧、桌面悬笺球、6px 极简细边与面板尺寸入口" width="92%" />
</p>

---

### 2. 悬笺球、纸灵表情与三层动效定制

悬笺球分为 **球面外观 × 球体动效 × 球内动效** 三个独立层次，并内置 **24 种纸灵互动表情**、**10 款头饰装扮** 与 **原生 32 位 ARGB 主题悬浮卡 / 弯尾对话气泡**：

- **24 种纸灵互动表情与成长生态**：覆盖日常、开心、眨眼、贴贴、星星眼、欢呼、得意、傲娇、害羞、倔强、偷看、哼歌、灵光、沉思、酷酷、困惑、专注、惊觉、焦急、委屈、哈欠、犯困、捏扁与眩晕；浅色呈现纸墨眼、深色呈现琉璃光晕渐变虹膜与白色高光，支持独立「纸灵瞳色」、专属昵称、成长里程碑、精准区县天气与主动提醒节律。
- **克制的智能摘要与原生浮卡**：仅在专注进行中、已到期/逾期或距截止 60 分钟内锁定倒计时；常态安静展示未完成数或纸灵神态，鼠标悬停即浮现与当前主题一致的圆角柔影原生卡片（零额外浏览器进程内存占用）。
- **高频快捷交互**：中键直达快记，滚轮调节球径（48–96px），右键一键完成首项、切换球面方案或切显示模式，支持直接拖放网页链接与文字。

<p align="center">
  <img src="docs/assets/paper-spirit-gallery.png" alt="悬笺纸灵 15 种原生互动表情：浅色生宣纸墨眼与深色琥珀夜琉璃光晕眼对比" width="94%" />
</p>

<p align="center">
  <img src="docs/assets/demo-ball-effects.gif" alt="悬笺球三层动效演示" width="74%" />
</p>

| 层级 | 内置内容 | 扩展方式 |
| --- | --- | --- |
| **球面外观** | 圆球 / 圆角方 / 短胶囊、5 种表面材质与独立透明度、曲率高光、进度环、指针微视差、24 种纸灵表情与 10 款头饰 | 支持 AI 生成球面与 JSON / 内容包导入，见 [球面文档](docs/ball-design/README.md) |
| **球体动效** | 经典反馈 + 10 款内置动作（含掠光、软着陆、洇墨、错位重组、星轨流光、水波涟漪、极光果冻） | 支持 8 套多态一键灵感、AI 详细描述生成、一键微调克隆与 JSON 源码预览，见 [插件范例](docs/ball-design/examples/shell/一球三态.json) |
| **球内动效** | 8 款内置图案（花瓣飘落、雾蓝棱镜、极光掠影、铜墨跳格、纸鹤乘风、夏夜流萤、青池游鲤、银杏听风） | 支持随球径自动适配或手动调数量 / 大小 / 速度，可按 9 种状态分别混搭 |

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/ball-studio-shell.png" alt="球体动效设置与实时预览" width="100%" /><br />
      <sub><b>球体动效</b>：内置动作列表、AI 描述生成、微调克隆与 JSON 预览</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/ball-studio-inner.png" alt="球内动效库与参数调节" width="100%" /><br />
      <sub><b>球内动效</b>：8 款内置图案与数量 / 大小 / 速度滑杆</sub>
    </td>
  </tr>
</table>

---

### 3. 三模 Markdown 编辑器、双链与标准导出

- **实时排版 / 左右分栏 / 纯源码三模**：基于 CodeMirror 6，全部入口新建纸笺默认采用 Markdown（旧纯文本纸笺保持兼容）。支持 `/` 斜杠快捷插入、列表与待办回车续行、`Tab` 缩进、标题大纲跳转、字数与待办进度统计、多语言代码块高亮与一键复制，以及阅读态直接勾选复选框。
- **本地截图与图片附件**：编辑态直接 `Ctrl+V` 粘贴剪贴板截图或拖入本地图片，自动按内容哈希去重保存至本地 `attachments/` 目录，阅读与编辑态均可预览缩略图并点击放大。
- **`[[双链]]` 知识关联与反向链接**：输入 `[[` 即弹出纸笺补全菜单，阅读与编辑态自动呈现「反向链接」列表，并在自由画布中自动绘制双链虚线关联。
- **标准 Markdown 文件夹导出**：在 **设置 → 数据与备份** 或命令面板输入 `>导出md`，按分类导出含 YAML Frontmatter、`INDEX.md`、`[[双链]]` 与相对路径附件的标准目录，可直接用 Obsidian 或其他 Markdown 工具打开。
- **纸笺中心、自由画布与独立便签**：同一套资料库下无缝切换分类清单、常用筛选视图、自由画布（支持网格吸附、手动带说明方向连线与双链自动连线）以及独立置顶便签窗。

<p align="center">
  <img src="docs/assets/markdown-editor-wikilinks.png" alt="三模 Markdown 编辑器分栏预览、Rust 代码块高亮、双链标签与底部反向链接" width="92%" />
</p>

<p align="center">
  <img src="docs/assets/canvas-links.png" alt="纸笺中心自由画布与关系连线" width="92%" />
</p>

---

### 4. 全局命令面板与 FTS5 全文检索

- **全局命令面板**：窗内按 `Ctrl+K` 或在全局快速定位中输入 `>` / `》` 进入命令模式，支持直建待办/纸笺（如 `>待办 晚上 8 点发版复盘`、`>纸笺 架构草稿`），并可一键切换停靠形态、鼠标穿透、暂停悬停展开、真实毛玻璃、录屏隐身、配色主题或执行 Markdown 导出。
- **SQLite WAL + FTS5 中文全文索引**：自动维护本地全文索引库，支持单字、双字、多字与中英混合毫秒检索，并兼容 `#标签` 筛选与含归档定位。

<p align="center">
  <img src="docs/assets/command-palette.png" alt="全局命令面板模式：支持直建事项与一键切换停靠、穿透、毛玻璃和主题" width="76%" />
</p>

---

### 5. 公农历月历、专注计时与周回顾

- **公历 / 农历 / 干支节气**：顶部一键切换，独立月历窗支持桌面嵌入、置顶与透明度调节。
- **按期结清的重复提醒**：支持每日 / 每周 / 每月重复待办「完成本次」「推迟」「跳过」，完成记录按日期保存，不影响后续周期。
- **专注计时与周回顾**：任意纸笺可开启番茄专注（异常退出可从断点文件恢复进度），并内置本地每周回顾与原纸笺回跳。

<table>
  <tr>
    <td align="center" width="52%">
      <img src="docs/assets/calendar-lunar.png" alt="公农历月历与重复待办按期完成" width="100%" /><br />
      <sub><b>公农历月历</b>：公历、农历节气与重复事项按期结清</sub>
    </td>
    <td align="center" width="48%">
      <img src="docs/assets/demo-workflow.gif" alt="月历完成与主题切换演示" width="100%" /><br />
      <sub><b>日常流转</b>：按期完成待办与主题即时切换</sub>
    </td>
  </tr>
</table>

---

### 6. 19 色纸墨主题、可选 AI 助手与轻量架构

- **13 套内置主题 × 19 项精细配色**：6 套浅色纸墨（暖白 / 生宣 / 雾青 / 冰蓝 / 砂岩 / 浅绯）与 7 套深色夜幕（石墨 / 极光 / 琥珀夜 / 莓紫 / 蓝图 / 松烟 / 暮灰），新增独立「纸灵瞳色」并自动保障可读对比度；支持背景图、字体与个人色板收藏。
- **可选 AI 助手（BYOK）**：配色（含纸灵瞳色）、球面外观、多态球体动效与模板起草均使用你自行配置的模型接口与密钥（密钥交由 Windows 凭据库本地保管，支持一键测试连接）；不配置 AI 也可完整离线使用全部核心功能。
- **Stitch 宽屏设置与时间轴更新记录**：支持设置搜索、侧栏一级菜单与「外观」子菜单自由拖拽或 `Alt+↑/↓` 调序；内置时间轴式「版本更新记录」（按新增/优化/修复筛选与搜索）和场景化「使用说明」。
- **轻量化与内存控制**：前端按窗口拆分懒加载分包，裁剪思源黑体/宋体常用汉字子集（安装包减重约 40%，压缩包约 **10.4 MB**），闲置辅助窗口自动休眠回收内存。

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/themes-ai.png" alt="19 色主题配色含纸灵瞳色、收藏色板与 AI 配色入口" width="100%" /><br />
      <sub><b>19 色主题与 AI 配色</b>：含独立「纸灵瞳色」与个人色板收藏</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/changelog-timeline.png" alt="时间轴式版本更新记录支持分类筛选与关键词搜索" width="100%" /><br />
      <sub><b>时间轴版本记录</b>：按新增 / 优化 / 修复筛选与实时检索</sub>
    </td>
  </tr>
</table>

---

## 常用场景与快捷键

### 典型搭配建议

| 场景 | 停靠方式 | 建议选项 |
| --- | --- | --- |
| **编码与写作** | 顶部中央（6px 极简细边或收起藏顶边） | 开启全屏避让与贴边液态耳翼，`Ctrl+Alt+N` 随时快记，防遮挡时 `Ctrl+Alt+P` 鼠标穿透，`Ctrl+K` 调出命令面板 |
| **桌搭与轻量提醒** | 桌面悬笺球（68–84px） | 开启 15 种纸灵表情与智能摘要，搭配原生主题浮卡、19 色「纸灵瞳色」与半透明独立月历 |
| **知识整理与跟进** | 屏幕右侧贴边 + 纸笺中心 | 三模 Markdown + `[[双链]]` 反向链接 + 自由画布连线，定期 `>导出md` 同步到 Obsidian 目录 |

### 常用快捷键

| 快捷键 | 作用 |
| --- | --- |
| `Ctrl+Alt+N` | 全局呼出快速记录 |
| `Ctrl+Alt+F` | 打开全局快速定位（SQLite FTS5 全文检索，支持 `#标签` 与含归档搜索） |
| `Ctrl+Alt+I` | 一键隐藏 / 显示桌面灵动岛或悬笺球 |
| `Ctrl+Alt+P` | 一键切换鼠标穿透 |
| `Ctrl+K`（窗内）/ `>`（快搜） | 打开全局命令面板（直建事项、切换形态/穿透/毛玻璃/隐身/主题、导出 Markdown） |
| `[[`（编辑器内） | 插入 `[[双链]]` 关联纸笺并自动建立反向链接 |
| `/`（编辑器内） | 打开斜杠快捷插入菜单 |
| `Ctrl+V`（编辑器内） | 粘贴剪贴板截图为本地去重图片附件 |
| `Ctrl+B / I / K / E` | 加粗 / 斜体 / 链接 / 行内代码 |
| `Ctrl+1 / 2 / 3` | 切换一级 / 二级 / 三级标题 |
| `Ctrl+Shift+X` | 切换任务复选框 |

---

## 隐私与本地数据

- **零账号、零遥测**：所有纸笺、提醒记录、全文索引、主题色板、球面方案与图片附件均保存在本机数据目录，不向任何服务器上传数据。
- **备份、导出与迁移**：在 **设置 → 数据与备份** 支持一键导出完整 JSON 备份（恢复前自动保留回滚副本并检查失效引用）以及标准 Markdown 文件夹导出。
- **校验可追溯**：GitHub Release 附完整 `release-manifest.json` 与 `SHA256SUMS.txt` 校验文件，安装与构建过程不写入本机绝对路径。

---

## 下载与安装

### 运行环境

- Windows 10 / Windows 11（64 位 `x64`）
- Microsoft Edge WebView2 Runtime（Windows 11 及多数 Windows 10 已预装）

### 安装步骤

1. 在 [GitHub Releases](https://github.com/whywuhaoyu/EdgeNote/releases) 下载最新的 `EdgeNote-Windows-x64-0.4.37.zip`（可对照同页 `SHA256SUMS.txt` 校验）。
2. 完整解压到本地文件夹（请勿在压缩包预览中直接运行）。
3. 按需选择启动方式：
   - **常规安装**：运行目录内的 `一键部署.cmd`，随后可在开始菜单打开「悬笺 EdgeNote」。
   - **绿色便携**：直接双击 `EdgeNote.exe` 启动（数据默认保存在同目录 `data/` 下）。

> 升级建议：升级前先在「设置 → 数据与备份」导出 JSON 备份，从托盘退出旧版后再覆盖运行新版。完整变更见 [CHANGELOG.md](CHANGELOG.md) 与 [v0.4.37 发布说明](docs/releases/v0.4.37.md)。

---

## 从源码构建

需要 Windows x64 环境、PowerShell 7 (`pwsh`)、Node.js 20+（含 npm）与 Rust MSVC 工具链（`x86_64-pc-windows-msvc`）。

```powershell
# 安装前端依赖
npm ci

# 运行前端与 Rust 全部单元测试
node --test tests/*.test.cjs
pwsh -NoProfile -File scripts/build.ps1 -RustTest

# 构建便携发布版（自动执行路径隐私校验并输出 SHA-256）
pwsh -NoProfile -File scripts/build.ps1
```

### 目录结构

- `src/`：React + TypeScript 前端界面、CodeMirror 6 三模编辑器、双链与命令面板、纸灵表情、自由画布、月历与悬笺球视图。
- `src-tauri/`：Rust + Win32 原生窗口停靠、液态内凹轮廓、原生 ARGB 悬浮卡、桌面采样毛玻璃、SQLite FTS5 全文索引、Markdown 导出、附件去重与本地持久化。
- `tests/`：Node 领域逻辑单元测试（95 项）与 Windows 隔离桌面窗口验证脚本。
- `docs/`：发行说明、第三方许可与球面/动效插件文档（[球面格式](docs/ball-design/README.md) · [球体动效格式](docs/ball-design/ball-shell-motion.md)）。

参与贡献与提交规范请阅读 [CONTRIBUTING.md](CONTRIBUTING.md)，安全问题报告见 [SECURITY.md](SECURITY.md)。

---

## 反馈与交流

- **Bug 反馈与需求建议**：请在 [GitHub Issues](https://github.com/whywuhaoyu/EdgeNote/issues) 使用对应模板提交，并附上软件版本、Windows 版本与复现步骤（截图请注意遮挡个人内容）。
- **用户交流与作品分享**：欢迎通过 Issue 分享自定义球面/动效 JSON，或扫码添加作者微信（备注「悬笺」）加入交流群：

<p align="center">
  <img src="docs/assets/wechat-qr.jpg" alt="作者微信二维码（光阴喂了喵）" width="210" /><br />
  <sub>微信扫码备注「悬笺」加入交流群</sub>
</p>

> 悬笺 EdgeNote 全部核心功能免费开源、无广告、无功能限制。如需了解作者维护的个人 AI 工具教程小店，可访问 [光阴喂了猫的小店](https://wzyp.cn/shop/8C7LQE4X)（个人副业，与本项目开源功能无关）。

---

## 开源许可

- 本项目源码及随附原创样例采用 **[GPL-3.0-only](LICENSE)** 许可。
- 第三方依赖与字体许可清单见 [docs/third-party/README.md](docs/third-party/README.md)。
