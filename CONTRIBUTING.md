# 参与贡献与开发约定

欢迎为悬笺 EdgeNote 提交 Bug 报告、文档改进、球面/动效作品或代码 Pull Request。

## 本地开发环境

- Windows 10 / 11 (x64)
- PowerShell 7 (`pwsh`)
- Node.js 20+ 与 npm
- Rust MSVC 工具链 (`x86_64-pc-windows-msvc`)
- Microsoft Edge WebView2 Runtime

## 构建与自检

提交代码前请确认以下检查全部通过：

```powershell
# 1. 前端单元测试
node --test tests/*.test.cjs

# 2. TypeScript 校验、前端打包与 Rust 单元测试
pwsh -NoProfile -File scripts/build.ps1 -RustTest

# 3. 本地调试构建（用于真机窗口验证）
pwsh -NoProfile -File scripts/build.ps1 -DebugBuild
```

## 代码与文件规范

- 所有文本与源码文件使用 **UTF-8（无 BOM）** 编码。
- 涉及 Windows 桌面窗口、停靠、DPI、鼠标穿透或原生绘制的改动，需在真实窗口环境下实拍核对视觉与交互，不能仅靠静态构建放行。
- 避免将个人数据、本机编译路径或临时调试截图提交到仓库。

## 中文提交说明规范

提交说明面向未来排查问题和查看项目历史的人，请保持简短、直白、具体，避免空洞套话和堆砌内部实现黑话：

- **格式**：`<type>: <一句话说清变化>` 或 `<type>(<scope>): <一句话说清变化>`
- **常用类型**：`feat`（新功能）、`fix`（修复问题）、`refactor`（结构整理）、`perf`（性能优化）、`docs`（文档）、`chore`（构建与杂项）
- **长度建议**：标题控制在 **36 个汉字以内**，一次提交只说清楚一件事。
- **写作对比**：
  - 避免：`feat: 全面优化 AI 个性化动效生成容错与原语并完善插件扩展功能`
  - 推荐：`feat(ball-ai): 补齐 v3 动效编译容错与预览编辑`
  - 避免：`fix(shell-ai): 补齐 v3 全字段容错归一化与诊断门禁，解决手写分片薄光生成字段报错`
  - 推荐：`fix(ball-ai): 兼容手写 v3 动效缺省字段并修正分片校验`
  - 推荐：`fix(settings): 修复设置主菜单与外观子菜单无法拖拽排序`
  - 推荐：`feat(markdown): 接入 CodeMirror 6 三模编辑器与本地截图粘贴`
