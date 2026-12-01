# 指标、交互与隐私指南

本文档说明插件的安装参数、桌面状态栏自适应逻辑、各项指标计算口径与本机数据访问范围。快速上手见项目首页。[返回项目首页](README.md)

## 安装与更新参数

安装器会在当前系统本地编译对应的原生程序（Windows 为 `bin/ContextHUDHelper.exe`，macOS 为 `bin/ContextHUDHelper.app`），并将插件同步至用户目录。

| 入口 | 平台 | 常用参数 | 默认安装位置 |
|---|---|---|---|
| `install.ps1` | Windows | `-CheckOnly`、`-DryRun`、`-PluginDir '<路径>'` | `%USERPROFILE%\.gemini\config\plugins\context-monitor` |
| `install.sh` | macOS | `--plugin-dir '<路径>'`（透传至 `install.mjs`） | `~/.gemini/config/plugins/context-monitor` |
| `scripts/install.mjs` | 两平台 | `--check-only`、`--dry-run`、`--plugin-dir <路径>`、`--project-dir <路径>` | 同上 |

安装前可先检查编译环境并预览安装计划，目标目录不会被修改：

```powershell
# Windows PowerShell
powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -CheckOnly
powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -DryRun
```

```bash
# macOS
node scripts/install.mjs --check-only
node scripts/install.mjs --dry-run
```

Windows 更新已安装版本时，请先保存工作并退出 Antigravity，再重新执行安装命令。若 Sidecar 正在运行并占用目录，安装器会中止替换并保留现有可用版本。覆盖更新会自动保留 `.runtime` 目录中的历史显示设置。

## 平台界面与状态栏交互

Windows 与 macOS 共用 Sidecar 后端与会话看板（同时注册左侧导航栏 `SIDEBAR` 与对话右侧 `AUX_PANE` 两个入口），桌面原生界面按平台独立实现。

| 能力 | Windows 单行状态栏 | macOS 胶囊悬浮条 | 共用看板 |
|---|---|---|---|
| 上下文占用与缓存命中率 | 单行展示，底部附 2px 进度细线 | 圆角胶囊展示，附进度条 | 双核心指标卡片与明细表 |
| 累计缓存命中率 | 鼠标悬停提示查看 | 常规宽度（对话列 `≥ 680` pt）同排展示 | 指标卡片副标题与明细表 |
| 所选模型剩余额度 | 单行同排与悬停提示展示 | 通过共用看板查看 | 独立卡片，附本机时区重置时间 |
| 完整模型名称 | 悬停提示展示会话模型与所选模型全称 | 常规宽度尾部展示 | 顶部徽章、额度卡片与明细表换行展示 |
| 会话用量明细 | — | — | 汇总全部本地会话，支持 360px 窄屏卡片布局 |

### Windows 状态栏自适应规则

Windows 状态栏默认使用“输入工具栏空白处”预设，位于模型选择按钮右侧，高 `24` 逻辑像素（随窗口 DPI 自动缩放），最宽 `480` 逻辑像素。其他预设（窗口底部偏左、底部偏右、顶部标题栏下方）支持在屏幕工作区内自由拖拽。

| 空间或窗口条件 | 状态栏行为 |
|---|---|
| 工具栏空间充足 | 单行展示 `上下文 已用/上限 (百分比)`、`缓存命中率` 与 `模型分组 剩余 周X% · 5hY%` |
| 工具栏空间缩小 | 先将上下文缩为 `上下文X.X%`；仍不足时将额度缩为 `周X% · 5hY%`；再不足时收起额度，仅保留两项核心指标 |
| 开启精简胶囊模式 | 固定展示 `上下文X.X%` 与 `缓存命中率`，隐藏额度文本 |
| 默认预设下空白 `< 220` 逻辑像素，或未读到模型按钮位置 | 自动收起状态栏，避免遮挡工具栏按钮；用量与额度可在共用看板继续查看 |
| 宿主切至后台（未开置顶）、最小化，或 Sidecar 超 5 秒无响应 | 自动隐藏状态栏；Sidecar 进程退出时状态栏自动退出 |

鼠标悬停在 Windows 状态栏上时，悬浮提示会完整列出：会话模型名、精确到个位的上下文 Token 数、最近一次与累计缓存命中率、最近一次新增输入与输出 Token 数，以及当前所选模型全称与剩余额度。

## 指标口径与窗口估算

上下文与缓存数据解析自本地会话目录 `.system_generated/logs/transcript.jsonl`（缺失时回退 `transcript_full.jsonl`）中包含数值型 `input_tokens` 的记录。**上下文占用**取最近一次已记录调用，**剩余额度**跟随当前所选模型。

| 指标项 | 计算公式或来源 | 说明 |
|---|---|---|
| 上下文占用 | `cache_read_tokens + input_tokens` | 最近一次调用的总输入 Token 数，占比为该值除以模型窗口上限 |
| 缓存命中率 | `cache_read_tokens / (cache_read_tokens + input_tokens) × 100%` | 最近一次调用从缓存读取的比例，分母为 `0` 时记为 `0%` |
| 累计缓存命中率 | `∑ cache_read_tokens / ∑ (cache_read_tokens + input_tokens) × 100%` | 按全会话输入 Token 总量加权计算，分母为 `0` 时记为 `0%` |
| 新增输入与输出 | `input_tokens`、`output_tokens` | 最近一次调用未命中缓存的新增输入与模型输出 Token 数 |
| 模型调用次数 | 含数值型 `input_tokens` 的日志行数 | 反映累计统计覆盖的模型调用轮数 |
| 剩余额度 | 本机 `RetrieveUserQuotaSummary` 接口 | 账户在当前模型分组下的每周（`weekly`）与 5 小时（`5h`）剩余百分比 |

模型窗口上限由 [sidecars/context_panel/main.mjs](sidecars/context_panel/main.mjs) 的 `resolveModelMeta` 按模型名称规则估算：含 `claude` 默认为 `200,000`（同时含 `1m` 时为 `1,000,000`）；含 `gpt-4`、`o1` 或 `o3` 为 `200,000`；Gemini 及其他模型默认为 `1,048,576`。调用方可通过 `POST /api/settings` 传入正整数 `customContextLimit` 全局覆盖上限，传入 `0` 恢复自动估算。

## 颜色阈值与额度状态

### 颜色阈值

| 指标 | 常规 / 良好 | 黄色提醒 | 红色预警 | 适用位置 |
|---|---|---|---|---|
| 缓存命中率 | `≥ 70%`（绿色） | `35% ≤ 命中率 < 70%` | `< 35%` | Windows 状态栏、共用看板（macOS 悬浮条使用绿 / 蓝 / 灰白） |
| 上下文占用比例 | `< 50%`（常规主色 / 蓝色） | `50% ≤ 占用比例 < 80%` | `≥ 80%` | Windows 状态栏、macOS 悬浮条、共用看板 |
| 剩余额度 | `≥ 25%`（绿色） | `10% ≤ 剩余额度 < 25%` | `< 10%` | 共用看板 |

### 所选模型识别与额度异常状态

所选模型按以下优先级识别：Windows 优先采用 **UI Automation 读取的当前模型按钮**，其次读取宿主 `JetboxSubscribeToState` 保存的 **最近所选模型**，最后回退到 **会话日志中的模型**。名称匹配 `gemini` 或 `orchestrator` 归入 **Gemini** 额度组，匹配 `claude`、`gpt`、`sonnet` 或 `opus` 归入 **Claude/GPT** 共享额度组（见 [sidecars/context_panel/usage.mjs](sidecars/context_panel/usage.mjs)）。

额度读取成功后缓存 **60 秒**，失败后按 **10 秒**间隔重试。

| 数据状态 | 界面显示 |
|---|---|
| 成功读取额度 | 显示每周与 5 小时剩余比例，看板附本机时区重置时间 |
| 刷新失败且有历史读数 | 保留上次读数并标注旧数据：看板提示“上次读取的额度，正在重试”，Windows 状态栏标注 `（旧）` |
| 首次读取失败或模型分组未知 | 显示“额度暂不可用” |
| 单项额度百分比缺失 | 显示 `—` |
| 宿主标记额度停用（`disabled`） | 百分比显示 `—`，看板显示“该额度当前不可用” |

## 本机数据与隐私说明

| 类别 | 访问对象与行为 |
|---|---|
| 会话日志（只读） | 读取 `<Antigravity 数据目录>/brain/<会话ID>/.system_generated/logs/transcript.jsonl`（或 `transcript_full.jsonl`）统计 Token 与会话标题 |
| 宿主配置（只读） | 读取 `%APPDATA%\Antigravity\app_storage.json`（Windows）或 `~/Library/Application Support/Antigravity/app_storage.json`（macOS）同步主题表面色与分屏宽度 |
| 本机接口（只读） | 通过宿主环境变量请求本机 Language Server 的 `RetrieveUserQuotaSummary`、`GetCascadeModelConfigData`、`JetboxSubscribeToState` 与 `ListConversations` |
| 窗口检测（只读） | Windows 通过 Win32 API 获取窗口客户区与 DPI，通过 UI Automation 读取模型按钮及 `127.0.0.1` 会话路径；macOS 通过 `CGWindowListCopyWindowInfo` 获取窗口外框 |
| 进程通信与存储 | 状态栏与 Sidecar 仅通过 `127.0.0.1` 随机端口通信；显示设置保存在宿主分配目录下的 `context_monitor_state.json`，无外网连接或遥测上报 |
