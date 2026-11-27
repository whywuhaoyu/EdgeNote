# 悬笺 EdgeNote

一个随时可呼出的 Windows 桌面纸笺与待办应用，包含顶部事务岛、事务中心、自由画布、独立正文和月历。

项目暂定名：悬笺 / EdgeNote。创建日期：2026-11-17。名称尚未做商标或同名产品检查，仅作内部项目代号。

## 用户确认的范围

先调研敬业签、Kite 和其他纸笺/桌面交互产品，再设计并开发可运行原型。首版只支持 Windows；手机同步后续完善。

顶部中央纸笺岛、左右贴边纸笺面板与纸笺中心使用同一份资料。纸笺中心内置月历，支持农历、按分类查看和快速添加。纸笺正文可用 Markdown 编辑并预览。重复纸笺完成后只结清本次，后续照常提醒。

## 获取与运行

Windows x64 便携版从 [GitHub Releases](https://github.com/whywuhaoyu/EdgeNote/releases) 获取。安装、旧库接续与核验方式见 [0.3.0 发布说明](docs/releases/v0.3.0.md)。各版变化见 [更新记录](CHANGELOG.md)。

从源码构建时，在配置好 Node.js、Rust MSVC 工具链及 WebView2 的 Windows 上运行 `npm ci` 和 `pwsh -File scripts/build.ps1`。

纸笺模板在「设置 → 纸笺模板」中管理。可设为常用，或把已有纸笺另存为模板。快记、事务中心新建和月历都能选择模板。

分享当前构建时，可打开「设置 → 数据与备份 → 分享试用」，导出 Windows x64 部署 ZIP。收件人解压后双击「一键部署.cmd」，可安装到当前用户并从开始菜单启动。使用旧一键包安装的用户先从托盘退出，再运行新版部署入口。部署成功后继续使用原快捷方式和资料库。设备需有 Microsoft Edge WebView2。ZIP 包含程序、部署工具、校验清单、试用说明和第三方许可。

请用 `pwsh -NoProfile -File scripts/build.ps1` 生成供分享的构建。正式构建会移除程序中的本机编译路径，校验通过后才输出。部署 ZIP 不包含发送者的纸笺、设置、资料库备份、日志或模型密钥。

## 目录

- `src/` 为 React 界面，`src-tauri/` 为 Rust 和 Win32 实现，`scripts/` 为构建入口。
- `docs/` 收录发布说明和第三方许可。调研、Stitch 原稿和运行取证另行保留在开发工作区。
- 执行 Rust 单元测试时给构建脚本加 `-RustTest`。本机的 Rust 缓存和候选输出位于 `F:\10_AI\Cache\PersonalBuilds\EdgeNote`，WebView2 验收临时目录在其中的 `qa` 子目录。分发构建的前端资源在项目 `work/` 下临时生成，构建结束后清理。隔离业务数据和验收记录仍位于项目 `work/`。
