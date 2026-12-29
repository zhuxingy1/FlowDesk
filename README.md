# FlowDesk

一个基于 Electron + React + TypeScript 的 Windows 桌面外壳，把剪贴板历史、便签、虚拟桌面、硬件监控和 Dock 整合到一层可自定义的全屏/窗口界面里。

> English summary: A customizable Windows desktop shell built with Electron, React and TypeScript — clipboard history, sticky notes, 3 virtual desktops, hardware metrics and an app dock.

## 功能

| 模块 | 说明 |
| --- | --- |
| 桌面图标 | 读取真实 Windows 桌面项目，支持拖拽排布、网格吸附（按住 Alt 自由微调）、4 种排布预设与多种排序、选中对齐、撤销、隐藏/移除、添加自定义文件或文件夹、双击打开与「在资源管理器中显示」 |
| 剪贴板历史 | 监听文本 / 图片 / 文件剪贴板，支持搜索、置顶、删除、清空、一键粘贴、复制到剪贴板、图片预览与另存为 PNG，数据持久化到 `userData` |
| 桌面便签 | 多色便签，可拖动、缩放、隐藏，按虚拟桌面分组，保存在 `localStorage` |
| 3 个虚拟桌面 | 每个桌面独立图标位置与便签，支持快捷键切换 |
| 硬件状态 | CPU / GPU 占用率、温度、功耗实时展示，附近 60 秒占用率趋势图 |
| 外观设置 | 跟随系统壁纸或纯色背景，支持自定义壁纸 |
| Dock | 剪贴板历史、硬件状态、文件资源管理器、Edge、终端、记事本 |
| 窗口模式 | 全屏 / 窗口切换，记住窗口位置与最大化状态 |

## 快捷键

| 快捷键 | 功能 |
| --- | --- |
| `Alt + D` | 显示 / 隐藏 FlowDesk 窗口 |
| `Alt + Enter` | 切换全屏 / 窗口模式 |
| `Ctrl + Shift + V` | 打开 / 关闭剪贴板历史 |
| `Alt + 1` / `Alt + 2` / `Alt + 3` | 切换到第 1 / 2 / 3 个桌面 |
| `Alt + G` | 切换桌面图标网格吸附（关闭后自由摆放，拖拽时按住 Alt 可临时微调） |
| `Alt + Shift + A` | 将所有图标对齐到最近网格 |
| `Alt + Shift + R` | 按当前排布预设与排序方式整理桌面图标 |

## 技术栈

- Electron 45 + electron-vite 6
- React 19 + TypeScript 7 + Vite 8
- lucide-react 图标
- `clipboard-event` / `clipboard-files` 剪贴板监听

## 快速开始

需要 Node.js 22+ 与 npm。

```bash
npm install
npm run dev
```

Windows 下也可以直接双击 `启动 FlowDesk.bat`（自动安装依赖并启动）或 `start-flowdesk.bat`。

### 构建与打包

```bash
npm run typecheck   # 类型检查
npm run build       # 构建主进程 / 预加载 / 渲染进程到 out/
npm run dist        # 用 electron-builder 打包便携版 FlowDesk.exe 到 release/
npm run start       # 预览构建产物
```

## 项目结构

```text
src/
  main/        Electron 主进程：窗口、全局快捷键、桌面文件、剪贴板监听、硬件指标、图标提取
  preload/     contextBridge 暴露的 desktopShell API
  renderer/    React 界面（App.tsx、styles.css、DesktopIconButton.tsx、icon-layout.ts 图标网格布局引擎）
assets/        应用图标（ico / png / svg）
```

## 已知限制

- 仅支持 Windows（依赖 Windows Shell 图标、系统壁纸与注册表相关能力）。
- 虚拟桌面为应用层实现（3 个分组），不等同于 Windows 原生多桌面。

## 许可证

[MIT](./LICENSE)
