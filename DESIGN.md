# 小水怪实验室 · 设计规范（DESIGN.md）

本项目 UI 以 **Apple HIG（黑白石墨 × Liquid Glass）** 为主视觉，结合 **Fluent 2 / IBM Carbon** 的 `4px` 间距阶梯与 **Ant Design** 的数据表格规范，同时严守打游戏低占用约束。

## 1. 配色与对比度铁律
- **默认主题**：`mono`（Apple 原生中性黑白石墨）+ 跟随日夜/系统明暗。
- **前景/背景配对**：任何使用 `var(--accent)` 作为填充底色的按钮、角标、圆点，文字/图标颜色**必须**使用 `var(--accent-fg)`（禁止写死 `text-white`）。
- **状态语义**：仅在真实语义处使用克制彩点（`--success` / `--warning` / `--danger`），禁止大面积高饱和荧光底色。

## 2. 间距阶梯（Fluent 2 / Carbon `4px` 体系）
- 基础单位 `4px`：`4 / 8 / 12 / 16 / 20 / 24 / 32px`（Tailwind `gap-1 / 2 / 3 / 4 / 5 / 6 / 8`）。
- 卡片内边距：常规 `p-4`（16px）或 `p-5`（20px），主工作台大卡 `p-5 sm:p-6`（20–24px）。
- 控件高度：主操作按钮 / 输入框统一 `h-9`（36px）或 `py-2 / py-2.5`，紧凑胶囊 `px-2.5 py-0.5`。

## 3. 同心圆角公式（Apple Concentric Radii）
$$\text{外圆角} = \text{内圆角} + \text{内边距/间距}$$
- 桌面外层窗口：`rounded-[28px]`（最大化时 `rounded-none`）
- 侧边栏（外距 `10px`）：`rounded-[18px]`
- 常规卡片：`rounded-[24px]` 或 `rounded-[28px]`；内部子卡：`rounded-2xl`（16px）；按钮/输入框：`rounded-xl`（12px）或 `rounded-full`

## 4. 数据与排版（Ant Design）
- 数值、帧率、分贝、倒计时、金额、RP **必须**使用 `font-mono tabular-nums`，避免跳动抖眼。
- 表格数值列右对齐，状态徽章短促不换行。

## 5. 性能铁律（`html.game-mode` 低占用省帧）
- 检测到 `r5apex` / `r5apex_dx12` 运行或手动开启省帧模式时，`html.game-mode` 生效：
  - 关闭 `backdrop-filter`、环境光晕、阴影与非必要位移动画。
  - 所有新建动效必须服从 `MotionConfig` 及 `game-mode` 降级（例如 `@number-flow/react` 传入 `animated={!gameMode}`）。
- **禁止**引入重型 WebGL/粒子库；优先复用已有底座：`framer-motion`、`lucide-react`、`sonner`、`cmdk`、`@number-flow/react`。

## 6. 复用组件清单
- **全局消息弹窗**：`src/components/ui/Toast.tsx`（基于 `sonner`）
- **数字滚动 / 倒计时**：`src/components/ui/SlidingNumber.tsx`（基于 `@number-flow/react`）
- **全局命令面板**：`src/components/CommandPalette.tsx`（基于 `cmdk`，`Ctrl+K` / `⌘K`）
- **量化弹簧与尺寸常量**：`src/lib/motion.ts`（`MOTION_SPRINGS` / `CONTROL_HEIGHTS` / `GLASS_MIN_GAP_PX`）

## 7. Liquid Glass 动效与「不要清单」（量化规范）
参考 Apple Liquid Glass 动效拆解与 `@VaneAILab` 5 步法（**给参考 → 写成数字 → 说不要什么 → 先截帧检查 → 短反馈迭代**）：

- **纯白基准参考色**：浅色对照基准为 `#FFFFFF` 与 `#EFEFF4` 交替、正文 `#1D1D1F`、可选强调蓝 `#3291FF`（本项目默认保持 `mono` 并兼容 6 强调色与深色模式）。
- **控件三档高度与最小间距**：高度 `32 / 40 / 48 px`；相邻玻璃按钮 / 胶囊间距 **≥ `8px`**（避免 `< 6px` 视觉粘连）。
- **量化弹簧参数（`mass = 1`；`k = ω²`, `c = 2ζω`）**：
  - 按压反馈：`ω = 16, ζ = 0.60` → `stiffness: 256, damping: 19.2`（`MOTION_SPRINGS.press`）
  - 液态悬停异频双轴：X 轴 `ω = 17, ζ = 0.42`（`k=289, c=14.3`）/ Y 轴 `ω = 12, ζ = 0.34`（`k=144, c=8.2`）——错拍更像液体而非硬橡皮
  - 分段滑块 / 导航透镜：`ω = 21, ζ = 0.76` → `stiffness: 441, damping: 32`（`MOTION_SPRINGS.slide`）
  - 开关翻动：`ω = 25, ζ = 0.72` → `stiffness: 625, damping: 36`（`MOTION_SPRINGS.switchFlip`）
  - 搜索清除捏出：`ω = 22, ζ = 0.68` → `stiffness: 484, damping: 30`（`MOTION_SPRINGS.pinch`）
- **单组件单动词原则**：按钮（按下去）、分段选项卡（滑过去）、开关（翻过去）、滑块（按住放大成透镜）、搜索框（有字时捏出 `×` 清除）。
- **不要清单（Anti-Clutter）**：禁止无意义的深黑霓虹光晕、装饰性背景网格线、四角十字准星、角落虚构技术读数、强塞彩色折射条纹与多余说明文字；改动动效后先看关键帧再提交。
