# 🍉 全自动合成大西瓜

> 这个项目只是给自己无聊的时候放松一下做的小玩具 —— 既可以自己随手玩几局，也可以一键开启全自动 AI 代打，看着水果以每秒 4+ 次疯狂滚动连击解压。

基于 **Next.js 15 + React 19 + TypeScript + Tailwind CSS v4 + Matter.js** 构建，可打包为**零外链、无音效、双击即玩**的单文件 HTML（[`watermelon.html`](watermelon.html)）。

---

## 界面展示

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/01-gameplay.png" alt="初始界面与手动模式" width="100%" />
      <br />
      <sub><b>初始界面 / 手动模式</b>（暖色果园罐子 + 11 级进化路线）</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/02-rl-autopilot.png" alt="RL 价值网络 2× 极速代打" width="100%" />
      <br />
      <sub><b>RL 价值网络 · 2× 极速代打</b>（紫粉神经光晕 · ~4.7 次/秒 · 60 FPS）</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/03-heuristic-mode.png" alt="启发式前瞻代打模式" width="100%" />
      <br />
      <sub><b>单角启发式前瞻代打</b>（靛青光晕 · 双模式随时切换）</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/04-rl-dashboard.png" alt="RL v3 训练报告看板" width="100%" />
      <br />
      <sub><b>RL v3 训练看板</b>（BC 正样本预热 + 低方差 TD(λ) 收敛曲线）</sub>
    </td>
  </tr>
</table>

---

## 直接开玩

- **离线单文件（推荐）**：直接用浏览器打开项目根目录下的 [`watermelon.html`](watermelon.html)（支持 `file://` 直接运行，无需联网、无外部字体/CDN、无音效）。
- **本地开发模式**：
  ```bash
  npm install
  npm run dev
  ```
  浏览器访问 `http://localhost:3000`。
- **查看 RL 训练报告看板**：直接打开 [`rl/report.html`](rl/report.html)（离线自包含图表）。

---

## 主要特色

- **纯前端手绘可爱画风**：11 级水果（葡萄 → 樱桃 → 橘子 → 柠檬 → 猕猴桃 → 番茄 → 桃子 → 菠萝 → 椰子 → 半个西瓜 → 大西瓜）全部使用 Canvas 2D 绘制，靠近危险线时会切换紧张冒汗表情；配合果汁粒子、冲击波与连击漂浮得分。
- **静音解压设计**：全程零音效 / 零音频权限 / 零外部资源请求，摸鱼或挂机看 AI 代打都很安静。
- **规则 100% 原汁原味**：Matter.js 固定步长物理引擎、冷却 `420ms`、连锁加分、危险线倒计时、`localStorage` 最高分记录。
- **双模式 AI 自动代打（不改任何游戏机制）**：
  - **启发式前瞻**：单角单调金字塔 + 高阶同级磁吸 + 梯队防夹心评估，靛青色云朵光环。
  - **RL 价值网络（默认）**：52 维左右镜像归一化特征 + `52 → 80 → 40 → 1` Float32 神经网络（`7,521` 参数，经专家正样本 BC 预热 + Softplus Margin Ranking + 低方差锚定 TD(λ) 训练，权重直接内嵌进单 HTML），紫粉色神经光晕。
  - 支持 **`1×`** / **`2× 极速`**（推进游戏时间倍率，实际可达 **~4.7 次/秒** 且稳住 **60 FPS**）。
- **自带本机多核 RL 训练流水线**：使用 Node `worker_threads` 并行采集轨迹、运行实时训练看板（`http://127.0.0.1:4173`）并自动导出权重重打包 `watermelon.html`。

---

## 操作说明

| 操作 | 功能 |
| --- | --- |
| 鼠标移动 / 触控拖动 | 移动云朵瞄准落点 |
| 鼠标点击 / 松手 / `Space` / `Enter` / `↓` | 投放当前水果 |
| `←` / `→` 或 `A` / `D` | 左右微调落点 |
| `I` | 一键开启 / 暂停 AI 自动代打 |
| `R` | 重新开始（保留最高分） |

---

## 常用命令

```bash
npm run dev         # 启动 Next.js 开发服务器
npm run build       # 构建 Next.js 生产版本
npm run build:html  # 重新打包单文件 watermelon.html
npm run typecheck   # TypeScript 类型检查

# 多核 RL 训练（含正样本 BC 预热 + 低方差 TD(λ) 微调 + 实时看板）
npm run train:rl

# 在已有权重基础上继续微调
npm run train:rl -- --resume --iterations 24 --episodes-per-iter 9 --eval-every 4 --eval-seeds 12 --workers 9 --rl-lr 0.0003
```

---

## 项目结构

```text
.
├── watermelon.html            # 构建产物：零外链单文件离线游戏
├── docs/screenshots/          # README 四宫格展示截图
├── rl/                        # RL 训练产出（离线报告、训练日志、最佳权重）
│   ├── report.html
│   ├── training-log.json
│   └── checkpoints/best.json
├── scripts/
│   ├── build-single-html.mjs  # PostCSS + esbuild 单文件打包脚本
│   ├── train-rl.mjs           # 多进程 BC + TD(λ) RL 训练主脚本
│   ├── rl-worker.mjs          # worker_threads 仿真采样器
│   └── rl-dashboard.html      # 实时 / 离线 RL 训练看板模板
└── src/
    ├── app/                   # Next.js App Router 入口与样式
    ├── components/            # 响应式 React + Tailwind UI 组件
    ├── game/                  # 物理引擎、水果绘制、特效、前瞻 AI 与 RL 网络/权重
    └── standalone.tsx         # 单文件 HTML 挂载入口
```

---

## 轻松免责声明

纯属个人无聊放松用的小项目，随时开一局、随时挂机看 AI 表演合成大西瓜，开心就好 😄
