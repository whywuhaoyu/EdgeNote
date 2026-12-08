# 第三方依赖

交付源码没有复制竞品实现。以下是本原型使用的主要依赖，许可原文随本目录保留。

| 依赖 | 锁定版本 | 来源 | 许可 |
|---|---|---|---|
| React / React DOM | 18.3.1 | https://github.com/facebook/react | MIT |
| Tauri | 2.11.6 | https://github.com/tauri-apps/tauri | MIT / Apache-2.0 |
| Tauri single-instance | 2.4.5 | https://github.com/tauri-apps/plugins-workspace | MIT / Apache-2.0 |
| lunar-javascript | 1.7.8 | https://github.com/6tail/lunar-javascript | MIT |
| react-markdown / remark-gfm | 10.1.0 / 4.0.1 | [react-markdown](https://github.com/remarkjs/react-markdown) / [remark-gfm](https://github.com/remarkjs/remark-gfm) | [许可汇总](markdown-notices.txt) |
| CodeMirror 6 / Lezer | 6.x / 1.x | https://github.com/codemirror | MIT |
| rusqlite (bundled SQLite) | 0.32.1 | https://github.com/rusqlite/rusqlite | MIT (SQLite Public Domain) |
| Chrono | 0.4.45 | https://github.com/chronotope/chrono | MIT / Apache-2.0 |
| zip | 2.4.2 | https://github.com/zip-rs/zip2 | [MIT](zip-LICENSE.txt) |
| reqwest | 0.13.5 | https://github.com/seanmonstar/reqwest | [MIT](reqwest-LICENSE-MIT.txt) |
| Work Sans | Google Fonts v24，Latin 可变子集 | [Google Fonts](https://fonts.google.com/specimen/Work+Sans) | [SIL OFL 1.1](work-sans-OFL.txt) |
| Inter | 4.1，常规和斜体可变 WOFF2 | [Inter 官方发行](https://rsms.me/inter/) | [SIL OFL 1.1](inter-OFL.txt) |
| JetBrains Mono | Google Fonts v24，Latin 可变子集 | [Google Fonts](https://fonts.google.com/specimen/JetBrains+Mono) | [SIL OFL 1.1](jetbrains-mono-OFL.txt) |
| Newsreader | Google Fonts Latin 可变字体，正体与斜体 | [Google Fonts](https://fonts.google.com/specimen/Newsreader) | [SIL OFL 1.1](newsreader-OFL.txt) |
| Noto Sans SC | Google Fonts 可变字体，常用汉字子集 | [Google Fonts 资源](https://github.com/google/fonts/tree/main/ofl/notosanssc) | [SIL OFL 1.1](noto-sans-sc-OFL.txt) |
| Noto Serif SC | Google Fonts 可变字体，常用汉字子集 | [Google Fonts 资源](https://github.com/google/fonts/tree/main/ofl/notoserifsc) | [SIL OFL 1.1](noto-serif-sc-OFL.txt) |
| Material Symbols Outlined | Google Fonts 图标子集，20pt／400 | [Google Fonts 开发文档](https://developers.google.com/fonts/docs/material_symbols) | [Apache-2.0](material-symbols-LICENSE.txt) |

完整解析版本见 `package-lock.json` 与 `src-tauri/Cargo.lock`。Node/Vite/TypeScript 为构建工具，Windows 客户端运行时使用系统 WebView2。未将商业竞品安装包、素材或反编译结果加入交付目录。

上述 WOFF2 由 Windows 程序在本地加载。两套 Noto 可变字体从 Google Fonts 的原始 TTF 裁剪常用汉字与中文标点子集后转为 WOFF2（保留可变字重范围，脚本见 `scripts/subset-cjk-fonts.mjs`）。Work Sans、JetBrains Mono 和 Newsreader 使用原稿声明的原始 Latin 字体。图标文件包含页面实际使用的 Material Symbols Outlined 字形。
