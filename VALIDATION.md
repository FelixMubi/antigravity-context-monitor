# 开发、架构与验证记录

当前代码版本为 `1.2.0`，支持 Windows 10 1703+ / 11 与 macOS 13.0+。最近一次验证记录日期为 **2026-12-01**。[返回项目首页](README.md)

## 工程架构与目录

两个平台的桌面原生界面独立维护与构建，日志解析、额度同步、设置持久化与会话看板集中在 `sidecars/context_panel/` 共用。

| 模块 | 路径 | 职责 |
|---|---|---|
| 插件清单 | [plugin.json](plugin.json)、[Info.plist](Info.plist) | 插件元数据与 macOS 无 Dock 图标应用包配置 |
| Windows 状态栏 | [src/windows_context_hud.cs](src/windows_context_hud.cs)、[scripts/build_hud_helper.ps1](scripts/build_hud_helper.ps1) | WinForms 单行状态栏、Win32 窗口跟踪、UI Automation 模型识别与本地编译 |
| macOS 悬浮条 | [src/macos_context_hud.swift](src/macos_context_hud.swift)、[scripts/build_hud_helper.sh](scripts/build_hud_helper.sh) | Cocoa 圆角胶囊悬浮条、CoreGraphics 窗口定位、编译与 ad-hoc 签名 |
| Sidecar 后端 | [sidecars/context_panel/main.mjs](sidecars/context_panel/main.mjs)、[usage.mjs](sidecars/context_panel/usage.mjs)、[platform.mjs](sidecars/context_panel/platform.mjs) | 会话日志解析、所选模型与额度缓存、主题分屏同步、原生进程守护与回环 HTTP 服务 |
| 共用看板前端 | [sidecars/context_panel/index.html](sidecars/context_panel/index.html)、[styles.css](sidecars/context_panel/styles.css)、[app.js](sidecars/context_panel/app.js) | 核心双指标卡片、剩余额度展示、状态栏控制项与全会话用量明细表 |
| 安装脚本 | [install.ps1](install.ps1)、[install.sh](install.sh)、[scripts/install.mjs](scripts/install.mjs) | 环境检查、按需触发原生编译、目录占用保护与原子替换安装 |
| 自动化测试 | [tests/windows-port.test.mjs](tests/windows-port.test.mjs)、[tests/usage.test.mjs](tests/usage.test.mjs)、[tests/windows-hud-layout.cs](tests/windows-hud-layout.cs) | 跨平台路径、安装回归、日志与额度逻辑、Windows 多 DPI 布局与颜色边界测试 |

## 本地构建与回归检查

### Windows

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\build_hud_helper.ps1
node --test tests/windows-port.test.mjs tests/usage.test.mjs
node --check sidecars/context_panel/main.mjs
node --check sidecars/context_panel/usage.mjs
node --check sidecars/context_panel/platform.mjs
node --check sidecars/context_panel/app.js
node scripts/install.mjs --check-only
node scripts/install.mjs --dry-run
```

### macOS

```bash
node scripts/install.mjs --check-only
node scripts/install.mjs --dry-run
node --check sidecars/context_panel/main.mjs
node --check sidecars/context_panel/usage.mjs
node --check sidecars/context_panel/platform.mjs
node --check sidecars/context_panel/app.js
zsh -n scripts/build_hud_helper.sh
zsh -n install.sh
zsh install.sh
```

测试套件基于 Node.js `22+` 内置测试运行器，覆盖双平台路径解析、安装预演、重复安装配置保留、Windows 目录占用保护、CRLF 与残缺日志解析、超过 15 个本地会话的全量汇总、Connect 分片流帧读取、模型额度切换与旧数据降级、HTML 转义，以及 Windows 状态栏在 `100% / 125% / 150% / 200%` DPI 下的 116 组单行布局和颜色阈值校验。

## 1.2.0 验证结果

| 验证范围 | 方法与证据 | 记录日期 |
|---|---|---|
| Windows 自动化回归 | 运行 `node --test tests/windows-port.test.mjs tests/usage.test.mjs` 及脚本语法与安装预演检查，**18 项测试通过** | 2026-12-01（含文档核对复跑） |
| Windows 宿主实机 | 在 Antigravity `2.36.0` 中读取到 Gemini 所选模型与真实账户额度，检查单行状态栏渲染与模型选择菜单交互 | 2026-12-01 |
| 共用看板布局 | 检查浅色与深色主题切换，以及 `360px` 窄宽度下的会话用量明细卡片布局 | 2026-12-01 |

## 待验证事项

| 项目 | 当前状态 |
|---|---|
| Claude/GPT 原生选择器切换 | 模型分组匹配与额度切换已通过自动化逻辑测试，宿主原生模型选择器的端到端实机切换待验证 |
| macOS 构建与原生界面 | Swift 源码与构建脚本已就绪，待在 macOS 13.0+ 实机验证编译签名与胶囊悬浮条显示效果 |

## 维护与发布检查

1. 仓库 `.gitignore` 默认排除 `bin/`、`.runtime/`、`.backups/`、`.hud-build.*/`、`*.log` 与本地调试路径文件 `sidecars/context_panel/monitor-path.json`。
2. 新增或调整插件运行时文件时，同步检查 `scripts/install.mjs` 的 `ASSETS` 列表与 `tests/windows-port.test.mjs` 分发断言。
3. 分发源码或预编译产物时保留 [LICENSE](LICENSE)；Windows 与 macOS 原生程序需分别在对应操作系统本地构建。
