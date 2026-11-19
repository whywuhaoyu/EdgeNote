# 悬笺 EdgeNote

一个随时可呼出的 Windows 桌面便签与待办应用。0.3 由顶部事务岛、分类工作台、自由画布、桌面独立便签和月历组成。

项目暂定名：悬笺 / EdgeNote。创建日期：2026-11-17。名称尚未做商标或同名产品检查，仅作内部项目代号。

## 用户确认的范围

先调研敬业签、Kite 和其他便签/桌面交互产品，再设计并开发可运行原型。首版只支持 Windows；手机同步后续完善。

核心方向：一份数据，顶部中央小岛与左右贴边面板两种停靠形态。悬停用于查看，点击用于输入，编辑或固定时保持展开。左侧分类；独立月历提供农历显示、透明度和桌面嵌入；重复待办只完成本次，后续继续提醒。

## 获取与运行

Windows x64 便携版从 [GitHub Releases](https://github.com/whywuhaoyu/EdgeNote/releases) 获取。安装、旧库接续与核验方式见 [0.3.0 发布说明](docs/releases/v0.3.0.md)。各版变化见 [更新记录](CHANGELOG.md)。

从源码构建时，在配置好 Node.js、Rust MSVC 工具链及 WebView2 的 Windows 上运行 `npm ci` 和 `pwsh -File scripts/build.ps1`。

分享当前构建时，可打开「设置 → 数据与备份 → 分享试用」，导出 Windows x64 部署 ZIP。收件人解压后双击「一键部署.cmd」，可安装到当前用户并从开始菜单启动。设备需有 Microsoft Edge WebView2。ZIP 只包含程序、部署工具、试用说明和第三方许可。

## 目录

- `src/` 为 React 界面，`src-tauri/` 为 Rust 和 Win32 实现，`scripts/` 为构建入口。
- `docs/` 收录发布说明和第三方许可。调研、Stitch 原稿和运行取证另行保留在开发工作区。
- Windows 构建输出位于 `dist-native/`，隔离测试数据位于 `work/`。
