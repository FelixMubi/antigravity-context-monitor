<p align="center">
  <img src="assets/logo.svg" width="128" height="128" alt="Antigravity 上下文与缓存监控图标">
</p>

<h1 align="center">Antigravity Context &amp; Cache Monitor</h1>

<p align="center">实时查看当前会话的上下文占用、缓存命中率与所选模型剩余额度。</p>
<p align="center">Native context window, prompt cache &amp; model quota HUD for Antigravity on Windows and macOS.</p>

<p align="center">
  <a href="GUIDE.md#安装与更新参数"><img src="https://img.shields.io/badge/Windows-10%201703%2B%20%2F%2011-0078D4?style=flat-square" alt="Windows 10 1703+ / 11"></a>
  <a href="GUIDE.md#安装与更新参数"><img src="https://img.shields.io/badge/macOS-13.0%2B-000000?style=flat-square" alt="macOS 13.0+"></a>
  <a href="plugin.json"><img src="https://img.shields.io/badge/version-1.2.0-8B5CF6?style=flat-square" alt="Version 1.2.0"></a>
  <a href="#环境要求"><img src="https://img.shields.io/badge/Node.js-22%2B-339933?style=flat-square&logo=nodedotjs&logoColor=white" alt="Node.js 22+"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-64748B?style=flat-square" alt="MIT License"></a>
</p>

<p align="center">
  <a href="#快速安装">快速安装</a> ·
  <a href="#界面预览">界面预览</a> ·
  <a href="GUIDE.md">指标与使用指南</a> ·
  <a href="VALIDATION.md">开发与验证</a> ·
  <a href="https://github.com/FelixMubi/antigravity-context-monitor/issues">问题反馈</a>
</p>

**Antigravity 上下文与缓存监控**（`context-monitor`）在对话窗口旁提供原生桌面状态栏，并在侧边栏汇总各会话用量明细。Windows 使用工具栏单行状态栏，macOS 使用输入框下方胶囊悬浮条。

**上下文占用反映最近一次模型调用，剩余额度跟随当前所选模型。** 所有数据均在本地读取本机会话日志与宿主接口。

## 能做什么

| 功能 | 使用方式 |
|---|---|
| 查看上下文占用 | 展示最近一次模型调用的输入 Token 用量与窗口占比，达到 50% / 80% 时变色提醒 |
| 跟踪缓存命中率 | 同时统计最近一次缓存命中率与按输入总量加权的累计缓存命中率 |
| 跟随模型剩余额度 | 切换模型后自动匹配 Gemini 或 Claude/GPT 共享额度，展示每周与 5 小时剩余比例 |
| 浏览会话用量明细 | 在侧边栏或辅助面板查看全部本地会话的完整模型名、上下文占用、命中率与调用次数 |
| 调整位置与外观 | 自动适配宿主深浅主题，支持吸附预设、拖拽锁定、双击复位、精简模式与全局置顶 |

Windows 状态栏默认嵌入模型选择器右侧空白处（高 24px、最宽 480px），空间缩小时自动精简文字，空白少于 220px 时自动收起，悬停可查看完整模型名与精确 Token 数。macOS 悬浮条位于输入框正下方，剩余额度通过共用看板查看。

## 界面预览

下图为 macOS 原生胶囊悬浮条在浅色与深色主题下的界面示意。Windows 采用嵌入输入工具栏空白处的无边框单行状态栏，侧边栏共用会话用量看板。

![macOS 原生悬浮条浅色与深色主题示意](assets/hud-preview.svg)

## 快速安装

### 交给本地 AI 安装

将下面这段提示发给可操作本机终端的 AI 编码助手：

```text
请将 https://github.com/FelixMubi/antigravity-context-monitor
安装到我这台电脑的 Antigravity 中。
先阅读 README.md 与 GUIDE.md，检查 Node.js 22+ 与系统编译环境，
执行对应平台的安装脚本，完成后引导我在 Customizations → Installed 中启用“上下文与缓存监控”。
```

### Windows 安装

克隆或解压源码后，在项目根目录打开 PowerShell 运行：

```powershell
git clone https://github.com/FelixMubi/antigravity-context-monitor.git
cd antigravity-context-monitor
powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1
```

脚本会本地编译 Windows 状态栏并安装到 `%USERPROFILE%\.gemini\config\plugins\context-monitor`。更新已安装版本前，请先保存工作并退出 Antigravity，避免运行中的 Sidecar 占用插件目录。

### macOS 安装

在终端中克隆源码并运行安装脚本：

```bash
git clone https://github.com/FelixMubi/antigravity-context-monitor.git
cd antigravity-context-monitor
zsh install.sh
```

脚本会本地编译签名 macOS 悬浮条并安装到 `~/.gemini/config/plugins/context-monitor`。环境预检、安装预览与自定义目录参数见[安装与更新参数](GUIDE.md#安装与更新参数)。

### 首次使用

1. 打开 **Customizations → Installed → 上下文与缓存监控**，启用插件与 Sidecar。
2. 回到对话页面，状态栏默认出现在模型选择器右侧（Windows）或输入框下方（macOS）。
3. 点击状态栏右侧小锁可切换位置锁定，解锁后双击可复位拖拽偏移。
4. 从左侧导航栏或对话右侧辅助面板打开看板，查看所选模型剩余额度、会话用量明细与显示设置。

## 环境要求

| 项目 | 要求 |
|---|---|
| 系统 | Windows 10 1703+ / Windows 11，或 macOS 13.0+ |
| Antigravity | 支持 Plugins 与 Sidecar，当前实测版本为 `2.36.0` |
| Node.js | 终端可执行的 `22+` 版本，Sidecar 运行时由宿主提供 |
| Windows 编译组件 | 系统自带 Windows PowerShell 5.1 与 `.NET Framework 4.x`（`csc.exe`） |
| macOS 编译组件 | Xcode Command Line Tools（`xcrun swiftc` 与 `codesign`） |

## 口径、隐私与说明文档

插件完全在本地运行：上下文与缓存数据只读解析本机会话日志，模型与额度信息读取宿主本机 Language Server 接口，状态栏与 Sidecar 通过 `127.0.0.1` 回环通信，不发起外网请求。窗口上限估算、颜色阈值与平台差异见配套文档。

| 文档 | 内容 |
|---|---|
| [指标、交互与隐私指南](GUIDE.md) | 安装参数、状态栏收缩规则、指标计算公式、颜色阈值、额度异常状态与本机数据范围 |
| [开发、架构与验证记录](VALIDATION.md) | 双平台架构与目录结构、本地构建与回归命令、2026-12-01 验证结果与待验证事项 |

## 参与开发

在 Windows 仓库根目录编译状态栏并运行自动化回归测试：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\build_hud_helper.ps1
node --test tests/windows-port.test.mjs tests/usage.test.mjs
```

macOS 构建与语法检查命令见[开发、架构与验证记录](VALIDATION.md)。欢迎通过 [Issue](https://github.com/FelixMubi/antigravity-context-monitor/issues) 反馈可复现的问题，提交时请附上插件版本、系统版本、Antigravity 版本与复现步骤。[Antigravity Plugins](https://antigravity.google/docs/plugins/) · [Antigravity Sidecars](https://antigravity.google/docs/sidecars/)

## 许可证

本项目采用 MIT License 开源，版权署名为 `Copyright (c) 2026 Antigravity Context & Cache Monitor contributors`。[MIT License](LICENSE)
