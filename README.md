# Aemeath — 桌宠 Coding Agent

一个 Live2D 桌宠角色，常驻桌面，既能自主活动（走/爬/睡/互动），又能实时感知 OpenCode coding agent 的工作状态，成为一个"活的"编程伙伴。

## 功能

- 🎨 **Live2D / 像素精灵图** 双模式渲染（自动降级）
- 🔗 **OpenCode 插件** 实时同步 Agent 状态 → 角色动画
- 💬 **LLM 聊天** 接入 OpenCode Go API，支持拖文件/文件夹注入上下文
- 🎭 **情绪系统** 心情积累 + 表情变化 + 主动搭话
- 📜 **聊天历史** 双击查看 + 好感度系统
- 🖱️ **拖拽移动** 窗口，点戳交互
- 🪟 **透明无框** Tauri 2 窗口，macOS/Windows 跨平台

## 快速开始

```bash
# 1. 安装依赖
cd aemeath
npm install

# 2. 下载 Cubism 4 Core（放入 public/js/）
#    live2dcubismcore.min.js
#    live2d.min.js

# 3. 注册 OpenCode 插件
cd ..
node install.js

# 4. 启动（开发模式）
cd aemeath
npm run tauri dev

# 5. 打包
npm run tauri build
```

## 配置

```bash
# 设置 OpenCode Go API Key（聊天功能）
export OPENCODE_API_KEY="你的key"

# Live2D 模型路径（可选，没有则自动用像素精灵图）
export VITE_LIVE2D_MODEL_PATH=/path/to/model.model3.json
```

## 技术栈

| 层 | 技术 |
|---|------|
| 桌面框架 | Tauri 2 |
| 前端 | TypeScript + PixiJS 6 |
| Live2D | pixi-live2d-display + Cubism 4 Core |
| Agent 通信 | OpenCode Plugin Hook |
| LLM | OpenCode Go API |
| 状态管理 | Zustand |

## 架构

```
aemeath/
├── hooks/aemeath-plugin.mjs   # OpenCode 插件
├── install.js                   # 插件注册脚本
├── src/                         # 前端
│   ├── main.ts                  # 入口：事件循环 + 主动引擎
│   ├── sprite-renderer.ts       # 像素精灵图渲染
│   ├── live2d/                  # Live2D 渲染层
│   ├── engine/                  # 行为引擎
│   │   ├── physics.ts           # Shimeji 物理
│   │   ├── behavior.ts          # 行为选择
│   │   ├── proactive.ts         # 主动空闲行为
│   │   ├── emotion.ts           # 情绪系统
│   │   └── interaction.ts       # 拖拽/点击/触摸
│   └── components/              # UI 组件
│       ├── Bubble.ts            # 对话气泡
│       └── ToolCard.ts          # 工具进度卡片
└── src-tauri/                   # Rust 后端
    └── src/
        ├── server.rs            # HTTP Server (127.0.0.1:23333)
        └── state.rs             # 状态机
```

## 素材来源

- **像素精灵图**: [aemeath-mini-codex-pet](https://github.com/cuNuo/aemeath-mini-codex-pet) (MIT License)
  - 基于 [lzy-buaa-jdi/ameath](https://gitee.com/lzy-buaa-jdi/ameath) 的 MIT 像素小人素材
  - 《鸣潮》爱弥斯角色形象归其权利方所有
- **Cubism 4 Core**: [Live2D Cubism SDK for Web](https://www.live2d.com/sdk/download/web/)
- **参考项目**: [bongo-cat-next](https://github.com/kunkunsh/bongo-cat-next) | [copiwaifu](https://github.com/copi143/copiwaifu) | [clawd-on-desk](https://github.com/anomalyco/clawd-on-desk) | [doraemon](https://github.com/anomalyco/doraemon)

## License

MIT
