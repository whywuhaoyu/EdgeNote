# 纸笺模板 Markdown 与编辑体验重构

## 已确认的产品行为

- 模板名称和单行纸笺标题分开，正文采用 Markdown。旧模板通过显式操作转为副本，保留原件。
- 连续浏览、搜索、预览或改回原值可以直接切换。实际修改时选择保存并切换、放弃修改或继续编辑。
- 空白纸笺套用完整模板。已有正文只插入模板正文。已有旧富文本正文接收可读文本，保留原正文样式及已有属性。
- 个人与内置模板统一搜索，次要字段放入可展开的纸笺属性。按项目采用的模板稿检查实际布局。

## 实现与边界

- `TemplateLibrary` 的选择状态与持久化草稿分开。内置模板点击后只浏览，可直接添加到我的模板。已保存模板和内置原稿作为修改比较基线。
- `template-edit` 按实际保存文本和文字样式比较修改，复用于快速定位和纸笺另存入口。保留 Markdown 空行、缩进和硬换行语义。
- `templates` 及 `template-markdown` 使用现有 Markdown 解析依赖完成转换。粗体与斜体转为语法标记，自定义字色保留在旧原件。转换超过资料格式允许的长度时就地提示，原文和草稿继续保留。
- 编辑、阅读、模板预览共用 GFM 渲染，补充插入表格工具。普通软换行按 Markdown 排版，显式硬换行由解析器处理。
- 模板列表、旧稿阅读和 Markdown 预览使用项目已有的圆角滚动条；高对比模式继续由系统绘制。
- 保存与草稿交接复用已有 `saveTemplate(finishDraft:true)` 原子操作，原件冲突时可另存副本。数据结构及后端操作接口沿用现有版本。
- 参照 `docs/design/stitch/paid-ui/悬笺-偏好设置与模板三态.png` 的左右分栏、纸色层级、输入边缘和主操作。属性折叠及 Markdown 工具依据本轮已确认的计划调整。

## 验证记录

2026-11-30 完成最终 Release 候选构建和 Windows 隔离验收。

- 候选 SHA256 为 `F763DA429CF9B5F2E611B6F50BFD07B5E14A04A2F7E6CD951BEFE5E64B6F1A56`，构建日志位于 `work/template-quality-final-build.log`。
- 同一 EXE 通过 16 组检查，取得 10 组实拍，错误 0。报告位于 `work/paid-v3-ssfm93md/results.json`。
- 四个实际套用入口、个人与内置模板浏览、预览、表格工具和选区、改回原值、三种离开操作、旧模板转换副本、旧纸笺可读插入均已验证。
- 保存请求延迟期间离开设置页，回执正确清除全局草稿。真实文件占用导致写盘失败时保持草稿，重试后原子保存；重开、原模板更新或删除、另存副本和整库备份恢复均已验证。
- 正文源码回读保留空行、硬换行和代码缩进，预览显示 GFM 表格和只读任务清单。9300 字符合法旧稿转义超限时就地提示，原件及草稿状态保持。
- 实际查看了 `template-markdown-readback-hwnd.png`、`template-library-management-hwnd.png`、`template-library-narrow-dark-hwnd.png` 及 `template-properties-narrow-dark-hwnd.png`，核对常规、700×520 窄窗、120% 字号下的内容和控件。
- 隔离桌面为 `EdgeNoteQA58284`，输入桌面前后均为 `Default`，候选进程正常退出。
- 本轮 AI 起草核对展开、收起及浏览不产生草稿，云端生成调用未重测。正式安装和资料库未参与测试。

本轮涉及 `src/TemplateLibrary.tsx`、`src/template-edit.ts`、`src/templates.ts`、`src/template-markdown.ts`、`src/PaperMarkdown.tsx`、`src/Workbench.tsx`、`src/templates.css`、`src/paper-markdown.css`、`src/main-panel.css` 的模板滚动条选择器、`package.json`、`package-lock.json` 和 `tests/windows/verify-v4-templates.cjs`。依赖声明使用锁文件中已有的 Markdown 解析及类型包。

静态审查已覆盖修改比较、原件版本冲突、旧格式转换及长度膨胀、异步保存后离开设置页、待添加字段和键盘焦点。通用自动门禁的变更数量统计包含前轮尚未提交的改动及无关未跟踪目录，且套用了后端注释检查，原始失败记录保存在 `work/template-quality-review-full.json`。本轮声明文件由独立代理及主任务按实际 TypeScript/React 调用链审查。

## 提交描述

```text
重构纸笺模板编辑流程，完善 Markdown 转换和套用体验
```
