<div align="center">

# 悬笺 EdgeNote

**Windows 桌面纸笺、待办与边缘灵动岛**

贴边收起 · 悬停展开 · 三模 Markdown · 原生主题浮卡 · 公农历月历 · 自由画布 · 纯本地离线

[![CI](https://github.com/whywuhaoyu/EdgeNote/actions/workflows/ci.yml/badge.svg)](https://github.com/whywuhaoyu/EdgeNote/actions/workflows/ci.yml)
[![Version](https://img.shields.io/badge/version-v0.4.37-5d6b4e?style=flat-square&labelColor=252a25)](https://github.com/whywuhaoyu/EdgeNote/releases)
[![Platform](https://img.shields.io/badge/platform-Windows%20x64-3a6494?style=flat-square&labelColor=252a25)](https://github.com/whywuhaoyu/EdgeNote/releases)
[![License](https://img.shields.io/badge/license-GPL--3.0--only-765424?style=flat-square&labelColor=252a25)](LICENSE)
[![Stars](https://img.shields.io/github/stars/whywuhaoyu/EdgeNote?style=flat-square&color=c48b3b&labelColor=252a25)](https://github.com/whywuhaoyu/EdgeNote/stargazers)

[功能概览](#功能概览) · [悬笺球定制](#悬笺球三层定制) · [快捷使用](#常用场景与快捷键) · [下载与安装](#下载与安装) · [源码构建](#从源码构建) · [更新记录](CHANGELOG.md)

<br />

<img src="docs/assets/hero-showcase.png" alt="悬笺 EdgeNote 桌面纸笺岛、自由画布、纸笺面板与桌面悬笺球" width="100%" />

</div>

---

## 简介

**悬笺 EdgeNote** 是用 **Rust + Tauri 2 + React** 写的 Windows 桌面纸笺与待办工具，目标很直接：平时不占桌面、记录不切窗口、重复待办不被一勾划死、个人数据留在本地硬盘。

- **平时收在边缘，用时一晃即出**：支持顶边胶囊、左/右贴边、6px 极简细边与桌面悬笺球，支持贴边液态内凹耳翼和真实桌面毛玻璃。
- **全场景防误触**：内置鼠标穿透（`Ctrl+Alt+P`）、快捷显隐（`Ctrl+Alt+I`）、暂停悬停展开、录屏隐身和全屏应用避让。
- **完整 Markdown 与知识关联**：基于 CodeMirror 6，支持实时排版 / 左右分栏 / 纯源码三模切换、`/` 斜杠菜单、回车列表续行、交互式复选框、代码块高亮复制、`Ctrl+V` 本地截图粘贴、`[[双链]]` 反向链接与兼容 Obsidian 的标准 Markdown 文件夹导出。
- **毫秒全文检索与命令面板**：内置本地 SQLite WAL + FTS5 中文全文索引，支持窗内 `Ctrl+K` 或快搜 `>` 呼出全局命令面板。
- **重复待办按期完成**：每日、每周、每月重复事项点「完成本次」只结清当期，后续提醒继续有效。
- **纯本地离线**：数据与图片附件存放在本机目录，无账号登录，无后台遥测，解压即可便携使用。

---

## 功能概览

### 1. 多形态桌面停靠与防误触控制

在 **设置 → 停靠与展开** 与 **外观 → 纸笺岛** 中，可按日常习惯组合桌面入口形态：

- **四种停靠**：顶部中央（支持收起藏边与 6px 极简细边）、屏幕左侧、屏幕右侧、自由桌面悬笺球。
- **轮廓与材质**：支持贴边液态内凹耳翼（耳翼外侧透明区不拦截点击）与低频后台采样的真实桌面毛玻璃，静止时自动降频降低占用。
- **防误触与快捷操作**：悬停缓冲防误触、输入期间自动锁定、多屏位置记忆、顶部滚轮速切「今日待办 / 进度 / 时钟」、鼠标穿透（`Ctrl+Alt+P`）、快捷显隐（`Ctrl+Alt+I`）与录屏隐身。
- **统一排序**：纸笺面板、顶部胶囊与悬笺球共用同一排序与筛选源，在面板拖动调整顺序后，悬笺球首项即时同步。

<p align="center">
  <img src="docs/assets/dock-modes.png" alt="停靠与展开设置：顶部中央、屏幕左侧、屏幕右侧与桌面悬笺球" width="92%" />
</p>

---

### 2. 悬笺球三层定制

悬笺球分为 **球面外观 × 球体动效 × 球内动效** 三个独立层次，并内置 **15 种纸灵互动表情** 与 **原生 32 位 ARGB 主题悬浮卡**：

- **智能摘要与纸灵**：仅在专注进行中、已到期/逾期或距截止 60 分钟内锁定倒计时；常态安静显示未完成数或纸灵神态（深色主题采用琉璃光晕双眼，19 色主题含独立「纸灵瞳色」且接入 AI 配色），鼠标悬停即浮现与当前主题一致的圆角柔影卡片。
- **快捷交互**：中键直达快记，滚轮调节球径（48–96px），右键一键完成首项、切换球面方案或切显示模式，支持直接拖放网页链接与文字。

<p align="center">
  <img src="docs/assets/demo-ball-effects.gif" alt="悬笺球三层动效演示" width="76%" />
</p>

| 层级 | 内置内容 | 扩展方式 |
| --- | --- | --- |
| **球面外观** | 圆球 / 短胶囊、5 种表面材质与独立透明度、曲率高光、进度环、指针微视差、纸灵双眼 | 支持 AI 生成球面与 JSON / 内容包导入，参考 [球面文档](docs/ball-design/README.md) |
| **球体动效** | 经典反馈 + 10 款内置动作（含掠光、软着陆、洇墨、错位重组、星轨流光、水波涟漪、极光果冻） | 支持一键微调克隆、AI 辅助生成与 JSON 源码在线预览，见 [插件范例](docs/ball-design/examples/shell/一球三态.json) |
| **球内动效** | 8 款内置图案（花瓣飘落、雾蓝棱镜、极光掠影、铜墨跳格、纸鹤乘风、夏夜流萤、青池游鲤、银杏听风） | 支持随球径自动适配或手动调数量 / 大小 / 速度，可按 9 种状态分别混搭 |

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/ball-studio-shell.png" alt="球体动效设置与实时预览" width="100%" /><br />
      <sub><b>球体动效</b>：内置动作列表、微调克隆与 JSON 预览</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/ball-studio-inner.png" alt="球内动效库与参数调节" width="100%" /><br />
      <sub><b>球内动效</b>：8 款内置图案与数量 / 大小 / 速度滑杆</sub>
    </td>
  </tr>
</table>

---

### 3. 三模 Markdown 编辑器、纸笺中心与自由画布

- **完整 Markdown 正文与双链导出**：所有入口新建纸笺默认采用 Markdown。正文支持「实时排版 / 左右分栏 / 纯源码」三模切换、`/` 斜杠插入菜单、列表与待办回车续行、`Tab` 缩进、标题大纲跳转、字数与待办进度统计、代码块高亮一键复制、`Ctrl+V` 粘贴截图自动去重落盘到本地 `attachments/` 目录、`[[双链]]` 补全与反向链接，以及一键导出标准 Markdown 文件夹。
- **清单与自由画布**：同一套资料库下无缝切换分类清单、常用筛选视图、自由画布（支持网格吸附与带说明的方向连线）以及独立便签置顶窗。
- **专注计时与周回顾**：支持对任意纸笺开启番茄专注（异常退出可断点恢复），并内置本地周回顾与原纸笺回跳。

<p align="center">
  <img src="docs/assets/canvas-links.png" alt="纸笺中心自由画布与关系连线" width="92%" />
</p>

---

### 4. 公农历月历与重复提醒

- **公历 / 农历 / 干支节气**：顶部一键切换，独立月历窗支持桌面嵌入、置顶与透明度调节。
- **按期结清的重复提醒**：支持「完成本次」「推迟」「跳过」，完成记录按日期保存，不影响后续周期。

<p align="center">
  <img src="docs/assets/calendar-lunar.png" alt="公农历月历与重复待办按期完成" width="92%" />
</p>

---

### 5. 主题、AI 助手与本地设置

- **13 套内置主题**：6 套浅色纸墨（暖白 / 生宣 / 雾青 / 冰蓝 / 砂岩 / 浅绯）与 7 套深色夜幕（石墨 / 极光 / 琥珀夜 / 莓紫 / 蓝图 / 松烟 / 暮灰），支持背景图、字体与色板收藏。
- **Stitch 宽屏设置页**：支持搜索设置项、侧栏一级菜单与「外观」子菜单自由拖拽或 `Alt+↑/↓` 调序；内置时间轴式版本记录与场景化使用说明。
- **可选 AI 辅助**：配色、球面与文案起草均使用你自行配置的接口与 Key，不配置也可完整离线使用全部核心功能。

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/themes-ai.png" alt="13 套内置主题与 AI 配色" width="100%" /><br />
      <sub><b>主题与色板</b>：13 套纸墨主题与个人色板收藏</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/demo-workflow.gif" alt="月历完成与主题切换演示" width="100%" /><br />
      <sub><b>日常流转</b>：月历按期完成与主题即时切换</sub>
    </td>
  </tr>
</table>

---

## 常用场景与快捷键

### 典型搭配建议

| 场景 | 停靠方式 | 建议选项 |
| --- | --- | --- |
| **编码与写作** | 顶部中央（极简 6px 细边或自动藏边） | 开启全屏避让与贴边液态耳翼，`Ctrl+Alt+N` 随时快记，需要防挡时 `Ctrl+Alt+P` 鼠标穿透 |
| **桌搭与轻量提醒** | 桌面悬笺球（68–84px） | 开启智能摘要、纸灵双眼或磨砂玻璃，搭配原生主题浮卡与半透明独立月历 |
| **日常事务跟进** | 屏幕右侧贴边 | 配合重复待办「完成本次」、纸笺面板手动拖拽置顶与每周回顾 |

### 常用快捷键

| 快捷键 | 作用 |
| --- | --- |
| `Ctrl+Alt+N` | 全局呼出快速记录 |
| `Ctrl+Alt+F` | 打开全局快速定位（支持 `#标签` 与含归档搜索） |
| `Ctrl+Alt+I` | 一键隐藏 / 显示桌面灵动岛或悬笺球 |
| `Ctrl+Alt+P` | 一键切换鼠标穿透 |
| `Ctrl+K`（窗内）/ `>`（快搜） | 打开全局命令面板（新建、切换形态/穿透/毛玻璃/主题、导出 Markdown） |
| `[[`（编辑器内） | 插入 `[[双链]]` 关联纸笺并自动建立反向链接 |
| `/`（编辑器内） | 打开斜杠快捷插入菜单 |
| `Ctrl+B / I / K / E` | 加粗 / 斜体 / 链接 / 行内代码 |
| `Ctrl+1 / 2 / 3` | 切换一级 / 二级 / 三级标题 |
| `Ctrl+Shift+X` | 切换任务复选框 |
| `Ctrl+V`（编辑器内） | 粘贴剪贴板截图为本地附件 |

---

## 隐私与本地数据

- **零账号、零遥测**：所有纸笺、提醒记录、主题色板、球面方案与图片附件均保存在本地数据目录，不向任何服务器上传数据。
- **备份与迁移**：在 **设置 → 数据与备份** 可一键导出完整 JSON 备份，恢复前自动保存回滚副本，并检查失效的外部文件引用。
- **校验可追溯**：GitHub Release 附完整源码与可执行文件 `SHA-256` 校验值。

---

## 下载与安装

### 运行环境

- Windows 10 / Windows 11（64 位 `x64`）
- Microsoft Edge WebView2 Runtime（Windows 11 及多数 Windows 10 已预装）

### 安装步骤

1. 在 [GitHub Releases](https://github.com/whywuhaoyu/EdgeNote/releases) 下载最新的 `EdgeNote-Windows-x.x.x` 压缩包。
2. 完整解压到本地文件夹（请勿在压缩包预览中直接运行）。
3. 按需选择启动方式：
   - **常规安装**：运行目录内的 `一键部署.cmd`，随后可在开始菜单打开「悬笺 EdgeNote」。
   - **绿色便携**：直接双击 `EdgeNote.exe` 启动。

> 升级建议：升级前先在「设置 → 数据与备份」导出备份，从托盘退出旧版后再覆盖运行新版。完整变更见 [CHANGELOG.md](CHANGELOG.md)。

---

## 从源码构建

需要 Windows x64 环境、PowerShell 7 (`pwsh`)、Node.js（含 npm）与 Rust MSVC 工具链（`x86_64-pc-windows-msvc`）。

```powershell
# 安装前端依赖
npm ci

# 运行前端与 Rust 全部测试
node --test tests/*.test.cjs
pwsh -NoProfile -File scripts/build.ps1 -RustTest

# 构建便携发布版（产物输出至 dist-native/ 并打印 SHA-256）
pwsh -NoProfile -File scripts/build.ps1
```

### 目录结构

- `src/`：React + TypeScript 前端界面、CodeMirror 6 Markdown 编辑器、自由画布、月历与悬笺球视图。
- `src-tauri/`：Rust + Win32 原生窗口停靠、液态轮廓、原生 ARGB 悬浮卡、桌面采样毛玻璃、热键与本地持久化。
- `tests/`：Node 领域逻辑单元测试与 Windows 隔离桌面窗口验证脚本。
- `docs/`：设计说明、发行说明与球面/动效插件文档（[球面格式](docs/ball-design/README.md) · [球体动效格式](docs/ball-design/ball-shell-motion.md)）。

参与贡献与提交规范请阅读 [CONTRIBUTING.md](CONTRIBUTING.md)，安全问题报告见 [SECURITY.md](SECURITY.md)。

---

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=whywuhaoyu/EdgeNote&type=Date)](https://star-history.com/#whywuhaoyu/EdgeNote&Date)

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
