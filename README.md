<p align="center">
  <img src="assets/logo.svg" width="104" alt="Antigravity Context & Cache Monitor 图标">
</p>

<h1 align="center">Antigravity Context &amp; Cache Monitor</h1>

<p align="center">实时查看当前会话的上下文占用、缓存命中率与所选模型剩余额度，并提供全会话用量明细看板。</p>

<p align="center">
  <img src="https://img.shields.io/badge/Windows-10%201703%2B%20%2F%2011-0078D4?style=flat-square" alt="Windows 10 1703+ / 11">
  <img src="https://img.shields.io/badge/macOS-13.0%2B-000000?style=flat-square" alt="macOS 13.0+">
  <img src="https://img.shields.io/badge/version-1.2.0-8B5CF6?style=flat-square" alt="Version 1.2.0">
  <img src="https://img.shields.io/badge/Node.js-22%2B-339933?style=flat-square" alt="Node.js 22+">
  <img src="https://img.shields.io/badge/License-MIT-64748B?style=flat-square" alt="MIT License">
</p>

<p align="center">
  <a href="#功能概览">功能概览</a> ·
  <a href="#界面预览">界面预览</a> ·
  <a href="#快速安装">快速安装</a> ·
  <a href="#使用与显示设置">使用与显示设置</a> ·
  <a href="#指标口径与状态说明">指标口径与状态说明</a> ·
  <a href="#隐私与数据安全">隐私与数据安全</a> ·
  <a href="#工程架构与目录">工程架构与目录</a> ·
  <a href="#开发与验证">开发与验证</a> ·
  <a href="#许可证">许可证</a>
</p>

**Antigravity Context & Cache Monitor**（插件 ID：`context-monitor`，显示名称：**上下文与缓存监控**）是一款面向 Antigravity 的桌面原生状态栏与会话用量看板插件。

插件的数据来源分为两条独立链路：**上下文占用**与**缓存命中率**解析自本机会话日志中最近一次已记录的模型调用（同时统计全会话**累计缓存命中率**）；**剩余额度**读取宿主本机 Language Server 接口，实时跟随当前所选模型。Windows 与 macOS 的桌面原生界面独立实现，日志解析、额度同步、设置持久化与会话看板由同一套 Sidecar 后端共用。

## 功能概览

| 功能 | 说明 | Windows 原生状态栏 | macOS 原生悬浮条 | 共用看板 |
|---|---|---|---|---|
| **上下文占用** | 最近一次已记录调用的输入 Token 总量与窗口占用比例 | 单行展示，空间不足时缩为百分比 | 圆角胶囊展示，附进度条 | 核心指标卡片与明细表 |
| **缓存命中率** | 最近一次已记录调用中缓存读取 Token 占总输入的比例 | 单行同排展示，附底部进度细线 | 圆角胶囊同排展示，附进度条 | 核心指标卡片与明细表 |
| **累计缓存命中率** | 全会话缓存读取 Token 总数占全会话总输入的加权比例 | 鼠标悬停提示（ToolTip）查看 | 常规宽度下同排展示 | 核心指标卡片与明细表 |
| **剩余额度** | 按当前所选模型匹配 Gemini 或 Claude/GPT 共享额度（每周 / 5 小时剩余） | 单行同排及悬停提示展示 | 通过共用看板查看 | 独立额度卡片，附本机时区重置时间 |
| **完整模型名称** | 展示会话模型名称与当前所选模型名称，避免单行裁切丢失信息 | 鼠标悬停提示查看完整名称 | 常规宽度下尾部展示 | 顶部徽章、额度卡片与明细表换行展示 |
| **会话用量明细** | 汇总全部本地会话的名称、完整模型名、上下文占用、最近一次与累计缓存命中率、模型调用次数 | — | — | 侧边栏与辅助面板双入口，适配 360px 窄屏 |
| **主题与显示控制** | 自动适配深浅主题，支持位置预设、拖拽锁定、双击复位、精简模式与全局置顶 | 支持 | 支持 | 提供可视化配置开关 |

### Windows 单行状态栏

Windows 原生状态栏基于 C# / WinForms 实现（[src/windows_context_hud.cs](src/windows_context_hud.cs)），默认嵌入对话输入工具栏中**模型选择按钮右侧的空白区域**，固定单行高度 `24` 逻辑像素（随窗口 DPI 自动缩放），最大宽度 `480` 逻辑像素。状态栏读取宿主表面背景色透明融合，无任务栏图标且不抢夺输入焦点。

将鼠标悬停在状态栏上，可通过悬浮提示查看完整信息：会话模型完整名称、精确到个位的上下文 Token 数（`已用 / 上限`）、最近一次缓存命中率与累计缓存命中率、最近一次新增输入与输出 Token 数，以及当前所选模型完整名称与剩余额度详情。

| 可用空间或窗口状态 | Windows 状态栏行为 |
|---|---|
| 工具栏空间充足 | 单行完整展示 `上下文 已用/上限 (百分比)`、`缓存命中率` 与 `模型分组 剩余 周X% · 5hY%` |
| 工具栏空间缩小 | 先将上下文占用缩为 `上下文X.X%`；仍不足时将额度精简为 `周X% · 5hY%`；继续缩小时收起额度，仅保留上下文占用与缓存命中率（极窄时缩为整数百分比） |
| 开启精简胶囊模式 | 固定缩略显示 `上下文X.X%` 与 `缓存命中率`，不显示剩余额度文本 |
| 默认预设下空白宽度 `< 220` 逻辑像素，或模型按钮位置读取失败 | 自动收起隐藏状态栏，避免遮挡宿主工具栏按钮；各项指标与会话用量明细仍可在共用看板中查看 |
| Antigravity 切至后台（未开启置顶）、最小化，或 Sidecar 超过 5 秒未响应 | 自动隐藏状态栏；Sidecar 进程退出时状态栏进程随之退出 |

Windows 通过 UI Automation 只读识别输入框模型选择按钮，切换模型后无需等待发送新消息即可更新剩余额度分组。所选模型的识别优先级依次为：**UI Automation 当前模型按钮** → **宿主保存的最近所选模型** → **当前会话日志中的模型**。

### macOS 原生悬浮条

macOS 原生悬浮条基于 Swift / Cocoa 与 CoreGraphics 实现（[src/macos_context_hud.swift](src/macos_context_hud.swift)），沿用对话输入框正下方的无边框圆角胶囊布局（高度 `26` pt，无 Dock 图标）。常规宽度下展示上下文占用、缓存命中率、新增输入、输出、累计缓存命中率与模型名称；当对话列宽度小于 `680` pt 或开启精简模式时自动收起尾部附加信息。macOS 下的所选模型**剩余额度**与**会话用量明细**通过共用看板查看。

## 界面预览

下图为 **macOS 原生胶囊悬浮条**在浅色与深色主题下的界面示意图（Windows 平台采用嵌入模型选择器右侧工具栏空白处的单行状态栏样式，布局与自适应收缩规则见上一节）。

![macOS 原生悬浮条浅色与深色主题示意图](assets/hud-preview.svg)

## 快速安装

安装过程会在当前操作系统本地编译对应的原生状态栏程序，并将插件与 Sidecar 安装至用户插件目录。

### 环境要求

| 项目 | 要求 |
|---|---|
| 操作系统 | Windows 10 1703+ / Windows 11，或 macOS 13.0+ |
| Antigravity | 支持 Plugins 与 Sidecar 的客户端版本（Windows 实测版本 `2.36.0`） |
| Node.js | 终端可执行的 `node` `22+`（用于运行安装脚本；Sidecar 运行时与 `sidecar_sdk` 由宿主提供） |
| Windows 编译环境 | 系统自带 Windows PowerShell 5.1 与 `.NET Framework 4.x` C# 编译器（`csc.exe`） |
| macOS 编译环境 | Xcode Command Line Tools（提供 `xcrun swiftc` 与 `codesign`） |

### Windows 安装

下载或解压本项目源码到本地，在项目根目录（`agy-context-monitor`）打开 PowerShell 执行：

```powershell
# 1. 检查 Node.js、PowerShell 与 C# 编译器环境（可选）
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -CheckOnly

# 2. 预览安装目标路径与待复制文件（可选，不写入目标目录）
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -DryRun

# 3. 本地编译 ContextHUDHelper.exe 并安装插件
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\install.ps1
```

也可直接运行跨平台安装器 `node scripts/install.mjs`。

- **默认安装目录**：`%USERPROFILE%\.gemini\config\plugins\context-monitor`（内置编译产物 `bin\ContextHUDHelper.exe`）。
- **自定义安装目录**：为 `install.ps1` 追加 `-PluginDir '<目标路径>'`，或为 `node scripts/install.mjs` 追加 `--plugin-dir '<目标路径>'`。
- **更新已安装版本**：Windows 下更新插件前，请**先保存工作并退出 Antigravity**，再重新运行安装命令。运行中的 Sidecar 会占用插件目录；若宿主未退出，安装器会保留当前已安装版本并提示先退出 Antigravity。覆盖更新时会自动保留 `.runtime` 中的历史显示设置。

### macOS 安装

下载或解压本项目源码到本地，在项目根目录打开终端执行：

```bash
# 1. 检查 Node.js 与 swiftc 编译环境（可选）
node scripts/install.mjs --check-only

# 2. 预览安装目标路径与构建状态（可选，不写入目标目录）
node scripts/install.mjs --dry-run

# 3. 本地编译签名 ContextHUDHelper.app 并安装插件
zsh install.sh
```

- **默认安装目录**：`~/.gemini/config/plugins/context-monitor`（内置编译与 ad-hoc 签名产物 `bin/ContextHUDHelper.app`）。
- **自定义安装目录**：执行 `zsh install.sh --plugin-dir '<目标路径>'`（或 `node scripts/install.mjs --plugin-dir '<目标路径>'`）。

## 使用与显示设置

1. **启用插件**：安装完成后打开 Antigravity，进入 **Customizations → Installed → 上下文与缓存监控**，开启插件与 Sidecar。若列表尚未刷新，可重新打开 Customizations 页面，或保存工作后重启 Antigravity。
2. **查看桌面状态栏**：进入对话界面后，Windows 单行状态栏默认显示在模型选择器右侧工具栏空白处，macOS 胶囊悬浮条默认显示在对话输入框正下方。
3. **打开共用看板**：可通过对话右侧辅助面板（**上下文与缓存**）或左侧导航栏入口（**上下文与缓存监控**）打开看板，查看当前指标卡片、所选模型剩余额度与全部本地会话的会话用量明细。
4. **拖拽、锁定与复位**：
   - 点击状态栏右侧的小锁图标（或切换看板中的“固定锁定位置”）可锁定或解锁拖拽。
   - 解锁状态下，双击状态栏或点击看板中的“复位拖拽偏移”即可恢复预设初始位置。
   - Windows 在默认“输入工具栏空白处”预设下，拖拽范围限制在工具栏空白区间内以保持单行对齐；切换到“窗口底部偏左”“窗口底部偏右”或“窗口顶部标题栏下方”预设后支持在屏幕工作区内自由拖拽。
5. **切换显示模式与监控目标**：可在看板中开关状态栏显示、开启精简胶囊模式、开启“切换到其他软件时依然置顶显示”，或将监控目标从“自动跟随当前活跃对话”固定到指定本地会话。

## 指标口径与状态说明

上下文与缓存数据解析自本地会话目录下的 `.system_generated/logs/transcript.jsonl`（若不存在则回退读取同目录的 `transcript_full.jsonl`），仅统计包含数值型 `input_tokens` 的模型调用记录。**上下文占用**反映最近一次已记录的模型调用，**剩余额度**跟随当前所选模型。

| 指标项 | 计算公式或数据来源 | 口径说明 |
|---|---|---|
| **上下文占用** | `cache_read_tokens + input_tokens` | 最近一次模型调用的输入 Token 总量；占用比例为 `上下文占用 / 模型窗口上限 × 100%` |
| **缓存命中率** | `cache_read_tokens / (cache_read_tokens + input_tokens) × 100%` | 最近一次模型调用中缓存读取 Token 占总输入的比例；分母为 `0` 时记为 `0%` |
| **累计缓存命中率** | `∑ cache_read_tokens / ∑ (cache_read_tokens + input_tokens) × 100%` | 全会话缓存读取 Token 总数除以全会话输入 Token 总数，**按输入 Token 总量加权**；分母为 `0` 时记为 `0%` |
| **新增输入与输出** | 日志中的 `input_tokens`、`output_tokens` | 最近一次模型调用未命中缓存的新增输入 Token 数与输出 Token 数 |
| **模型调用次数** | 包含数值型 `input_tokens` 的日志行数 | 表示累计统计所覆盖的模型调用轮数 |
| **剩余额度** | 宿主本机 `RetrieveUserQuotaSummary` 接口 | 读取账户在当前模型分组下的每周（`weekly`）与 5 小时（`5h`）剩余百分比及重置时间 |

**模型窗口上限估算与覆盖**：模型窗口上限由 [sidecars/context_panel/main.mjs](sidecars/context_panel/main.mjs) 中的 `resolveModelMeta` 按模型名称规则估算——名称含 `claude` 默认为 `200,000`（同时含 `1m` 时为 `1,000,000`）；名称含 `gpt-4`、`o1` 或 `o3` 为 `200,000`；Gemini 系列及其他模型默认为 `1,048,576`（1M）。如需自定义全局上限，可通过 Sidecar 接口 `POST /api/settings` 传入正整数 `customContextLimit` 覆盖，传入 `0` 恢复自动估算。

**模型名称展示规则**：Windows 悬停提示同时展示会话模型名与当前所选模型的完整名称；共用看板在额度卡片展示所选模型完整名称，在会话用量明细展示各会话模型名（内置规则命中时映射为易读名称，如 `Claude Sonnet`、`Gemini 4 Argon (Medium)`，其余保留完整原始模型标识并支持自动换行）。

### 颜色阈值

| 指标 | 常规 / 良好 | 黄色提醒 | 红色预警 | 适用位置 |
|---|---|---|---|---|
| **缓存命中率** | `≥ 70%`（绿色） | `35% ≤ 命中率 < 70%` | `< 35%` | Windows 状态栏、共用看板（macOS 悬浮条对应使用绿 / 蓝 / 灰白配色） |
| **上下文占用比例** | `< 50%`（常规主色 / 蓝色进度条） | `50% ≤ 占用比例 < 80%` | `≥ 80%` | Windows 状态栏、macOS 悬浮条、共用看板 |
| **剩余额度** | `≥ 25%`（绿色） | `10% ≤ 剩余额度 < 25%` | `< 10%` | 共用看板（Windows 状态栏额度文本使用次要前景色） |

### 额度跟随与异常状态

模型分组规则见 [sidecars/context_panel/usage.mjs](sidecars/context_panel/usage.mjs)：模型名匹配 `gemini` 或 `orchestrator` 时归入 **Gemini** 额度组，匹配 `claude`、`gpt`、`sonnet` 或 `opus` 时归入 **Claude/GPT** 共享额度组。成功获取的额度结果在内存中缓存 **60 秒**；请求失败时按 **10 秒**间隔自动重试。切换所选模型时直接从已缓存的分组数据中即时切换，看板中的重置时间按本机时区格式化展示。

| 额度状态 | 显示方式 |
|---|---|
| 成功获取对应分组额度 | 展示每周与 5 小时剩余百分比；共用看板状态显示“跟随当前所选模型”并附重置时间 |
| 刷新失败但已有历史读数 | 保留上次成功读数并标注旧数据：共用看板提示“上次读取的额度，正在重试”，Windows 状态栏标注 `（旧）`，悬停提示标注 `（上次读取）` |
| 首次读取失败，或所选模型分组未知 | 共用看板、Windows 状态栏及悬停提示均显示“额度暂不可用” |
| 单项额度百分比缺失 | 对应百分比位置显示 `—` |
| 宿主标记该项额度停用（`disabled`） | 百分比位置显示 `—`，共用看板重置时间处显示“该额度当前不可用” |

## 隐私与数据安全

插件所有数据读取、进程通信与状态存储均在用户本机完成，可通过仓库源码逐项核查：

- **本地文件只读解析**：仅读取本机会话目录下的 `.system_generated/logs/transcript.jsonl`（或 `transcript_full.jsonl`）以统计 Token 用量与提取会话标题，并只读读取宿主配置文件 `%APPDATA%\Antigravity\app_storage.json`（Windows）或 `~/Library/Application Support/Antigravity/app_storage.json`（macOS）以同步深浅主题背景色、侧边栏宽度与辅助面板分屏比例。
- **本机宿主接口访问**：Sidecar 通过宿主注入的环境变量 `ANTIGRAVITY_LS_ADDRESS` 与 `ANTIGRAVITY_CSRF_TOKEN` 请求本机 Language Server 接口（`RetrieveUserQuotaSummary`、`GetCascadeModelConfigData`、`JetboxSubscribeToState`、`ListConversations`），不发起任何外网连接，不包含遥测或第三方上报。
- **本地回环通信与配置存储**：Sidecar 与原生状态栏进程仅通过 `http://127.0.0.1` 随机端口通信，原生程序启动时校验回环地址并绑定父进程生命周期。用户显示配置仅保存在宿主分配的数据目录 `context_monitor_state.json`（独立调试模式下保存在项目 `.runtime/sidecar_state/`）。
- **窗口与无障碍只读检测**：Windows 原生状态栏通过 Win32 API 获取宿主窗口客户区边界、前台状态与窗口 DPI，并通过 UI Automation 只读读取模型选择按钮文本/坐标及 `127.0.0.1` 会话文档路径；macOS 原生悬浮条通过 `NSWorkspace` 与 `CGWindowListCopyWindowInfo` 读取宿主窗口外框与前台状态，不模拟输入或修改宿主控件。

## 工程架构与目录

两个平台的原生桌面界面彼此独立，可单独修改与编译；Sidecar 后端与看板前端跨平台共用，安装器按当前操作系统自动选择并打包对应的原生程序。

| 平台 | 原生源码 | 本地构建脚本 | 构建产物 |
|---|---|---|---|
| Windows | [src/windows_context_hud.cs](src/windows_context_hud.cs) | [scripts/build_hud_helper.ps1](scripts/build_hud_helper.ps1) | `bin/ContextHUDHelper.exe` |
| macOS | [src/macos_context_hud.swift](src/macos_context_hud.swift) | [scripts/build_hud_helper.sh](scripts/build_hud_helper.sh) | `bin/ContextHUDHelper.app` |

```text
agy-context-monitor/
├── plugin.json                         # Antigravity 插件清单（ID: context-monitor，版本 1.2.0）
├── Info.plist                          # macOS ContextHUDHelper.app 包配置（LSUIElement 无 Dock 图标）
├── install.ps1                         # Windows 环境检查、编译与安装入口
├── install.sh                          # macOS 编译签名与安装入口
├── README.md                           # 项目说明文档
├── LICENSE                             # MIT 开源许可证
├── assets/
│   ├── logo.svg                        # 插件图标
│   └── hud-preview.svg                 # macOS 原生悬浮条浅色/深色主题示意图
├── src/
│   ├── windows_context_hud.cs          # Windows 单行状态栏源码（WinForms + Win32 + UI Automation）
│   └── macos_context_hud.swift         # macOS 圆角胶囊悬浮条源码（Cocoa + CoreGraphics）
├── sidecars/
│   └── context_panel/
│       ├── sidecar.json                # Sidecar 声明（注册 AUX_PANE 与 SIDEBAR 双视图入口）
│       ├── package.json                # ESM 模块配置
│       ├── main.mjs                    # Sidecar 后端：日志解析、主题/分屏同步、HUD 守护与 HTTP 接口
│       ├── platform.mjs                # 跨平台宿主配置路径与原生可执行文件解析
│       ├── usage.mjs                   # 所选模型识别、额度分组归一化与缓存重试逻辑
│       ├── index.html                  # 共用看板与显示控制页面结构
│       ├── styles.css                  # 自适应深浅主题与窄屏响应式样式
│       └── app.js                      # 指标渲染、额度状态展示、设置同步与会话用量明细交互
├── scripts/
│   ├── build_hud_helper.ps1            # 调用 .NET Framework csc.exe 编译 ContextHUDHelper.exe
│   ├── build_hud_helper.sh             # 调用 swiftc 编译并 ad-hoc 签名 ContextHUDHelper.app
│   └── install.mjs                     # 跨平台安装器（支持 --check-only / --dry-run / --plugin-dir）
└── tests/
    ├── windows-port.test.mjs           # 路径解析、安装保护、CRLF 日志解析、全会话扫描与进程生命周期测试
    ├── usage.test.mjs                  # Connect 帧解析、模型分组、额度缓存降级与看板阈值渲染测试
    └── windows-hud-layout.cs           # Windows 单行布局、DPI 缩放、悬停提示与阈值着色测试辅助程序
```

## 开发与验证

### Windows 构建与测试命令

在项目根目录打开 PowerShell 可执行完整构建、自动化测试与语法检查：

```powershell
# 编译 Windows 原生状态栏
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts\build_hud_helper.ps1

# 运行全部 18 项自动化测试（含 C# 单行布局与颜色阈值测试）
node --test tests/windows-port.test.mjs tests/usage.test.mjs

# 检查 Sidecar 与前端脚本语法
node --check sidecars/context_panel/main.mjs
node --check sidecars/context_panel/usage.mjs
node --check sidecars/context_panel/platform.mjs
node --check sidecars/context_panel/app.js

# 验证安装环境与无副作用安装预演
node scripts/install.mjs --check-only
node scripts/install.mjs --dry-run
```

### macOS 检查与构建命令

在 macOS 项目根目录可执行语法检查、环境预检与重新编译安装：

```bash
# 检查安装环境、JavaScript 与 Zsh 脚本语法
node scripts/install.mjs --check-only
node scripts/install.mjs --dry-run
node --check sidecars/context_panel/main.mjs
node --check sidecars/context_panel/usage.mjs
node --check sidecars/context_panel/platform.mjs
node --check sidecars/context_panel/app.js
zsh -n scripts/build_hud_helper.sh
zsh -n install.sh

# 编译签名 macOS 悬浮条并安装至插件目录
zsh install.sh
```

### 测试覆盖与验证记录

自动化测试套件（[tests/windows-port.test.mjs](tests/windows-port.test.mjs)、[tests/usage.test.mjs](tests/usage.test.mjs)、[tests/windows-hud-layout.cs](tests/windows-hud-layout.cs)）覆盖双平台路径解析、安装预演、重复安装配置保留、Windows 目录占用保护、CRLF 与残缺日志容错、全量本地会话扫描（超过 15 个会话）、Connect 分片流帧解析、所选模型额度分组切换、旧数据缓存降级与恢复、看板 HTML 转义，以及 Windows 状态栏在 `100% / 125% / 150% / 200%` DPI 下的 116 组布局尺寸与颜色阈值边界校验。

| 验证范围 | 验证结果与证据 | 记录日期 |
|---|---|---|
| Windows 自动化测试与安装预检 | `node --test tests/windows-port.test.mjs tests/usage.test.mjs` 共 18 项全部通过；脚本语法检查、`--check-only` 与 `--dry-run` 预演通过 | 2026-12-01（历史记录及文档核对时复跑确认） |
| Windows 宿主实机联调 | 在 Antigravity `2.36.0` 实机读取到 Gemini 所选模型与真实账户额度，检查了工具栏单行状态栏渲染与模型选择菜单交互 | 2026-12-01（历史实机记录） |
| 共用看板界面 | 已检查浅色与深色主题表现，以及 `360px` 窄宽度下的会话用量明细响应式卡片布局 | 2026-12-01（历史实机记录） |

**当前待实机验证项**：

- **Claude/GPT 原生选择器端到端切换**：模型分组识别与额度切换已通过自动化逻辑测试，待在宿主原生模型选择器中完成端到端实机切换验证。
- **macOS 编译构建与原生悬浮条实机表现**：Swift 源码与构建脚本已包含在仓库中，待在 macOS 13.0+ 环境执行编译签名与宿主窗口实机验证。

### 源码发布与问题反馈

仓库 `.gitignore` 默认排除 `bin/`、`.runtime/`、临时构建目录、日志文件以及本地开发路径配置 `sidecars/context_panel/monitor-path.json`。如需分发预编译包，Windows（`ContextHUDHelper.exe`）与 macOS（`ContextHUDHelper.app`）原生程序需分别在对应操作系统构建并随 [LICENSE](LICENSE) 一同打包。

提交问题反馈时，建议附上插件版本（`1.2.0`）、操作系统版本、Antigravity 客户端版本及复现步骤。宿主扩展机制参考文档：[Antigravity Plugins](https://antigravity.google/docs/plugins/)、[Antigravity Sidecars](https://antigravity.google/docs/sidecars/)。

## 许可证

本项目采用 [MIT License](LICENSE) 开源，许可证署名为 `Copyright (c) 2026 Antigravity Context & Cache Monitor contributors`。
