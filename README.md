# 悬笺 EdgeNote

悬笺是一款 Windows 桌面纸笺与待办应用，包含悬笺球、顶部纸笺岛、左右贴边面板、纸笺中心和独立月历。重复纸笺完成后只结清本次，后续照常提醒。

## 下载与安装

Windows x64 部署包、对应源码、发行者和整包 SHA-256 随发行页提供。下载后完整解压，双击「一键部署.cmd」，从开始菜单搜索「悬笺 EdgeNote」。便携使用时直接运行解压目录中的 EdgeNote.exe。各版变化见 [更新记录](CHANGELOG.md)。

系统需要 Microsoft Edge WebView2 Runtime。升级前先导出资料库备份并单独保存外部引用，再从托盘退出，运行新版部署入口。覆盖安装沿用旧快捷方式和资料库。程序退出后停止检查提醒，下次启动会补算仍适用的提醒。

## 使用

悬笺可以离线记事和提醒。在「设置 → 外观 → 悬笺球」选择形态和球面，再从 8 款内置动效中试播、按状态搭配，也可导入本地动效文件。「设置 → 数据与备份 → 导入球面与模板」可打开内容包，预览并保存选中的项目，内附青瓷花雨和会议行动跟进两个示例。重复导入保留个人修改。AI 功能使用自己配置的服务商和密钥。

## 从源码构建

准备 PowerShell 7、Node.js、Rust MSVC 工具链和 WebView2。在 Windows x64 的源码目录运行：

```powershell
npm ci
pwsh -NoProfile -File scripts/build.ps1
```

默认候选生成在 `dist-native`，构建脚本输出程序 SHA-256。使用「设置 → 数据与备份 → 分享悬笺」可导出当前分发构建。部署包包含程序、部署入口、使用说明、校验清单和许可。

- `src/` 为 React 界面，`src-tauri/` 为 Rust 和 Win32 实现。
- [球面格式与混搭说明](docs/ball-design/README.md)介绍如何编写和导入球面。
- 用 `pwsh -NoProfile -File scripts/build.ps1 -RustTest` 运行 Rust 单元测试。

## 许可与反馈

悬笺源码和随附的原创样例使用 [GPL-3.0-only](LICENSE)。第三方组件按[各自许可](docs/third-party/README.md)分发。独立交付的桌搭和办公成品适用其附带的内容使用说明。

请在发行页关联的项目反馈入口提交软件版本、Windows 版本和复现步骤。分享截图前可遮住私人纸笺内容。
