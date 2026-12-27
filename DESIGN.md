# 小水怪实验室 · 设计规范（DESIGN.md）

本项目 UI 采用 **七套官方设计规范** 分工协作，并严守打游戏低占用（`html.game-mode`）约束：
- **Apple HIG（主视觉与点击热区）**：黑白石墨 × Liquid Glass、视觉层级、同心圆角、留白与舒适点击面积。
- **Microsoft Fluent 2（间距与状态）**：严格 `4px` 间距体系、三档控件高度与完整交互状态矩阵。
- **IBM Carbon（数据密度）**：ALGS 积分表、选手百科、时间轴与转会记录的高密度排版规范。
- **Google Material Design 3（响应式与层级）**：窗口尺寸断点、色调表面层级与自适应导航。
- **W3C WCAG 2.2 AA（文字可读性）**：正文对比度 ≥ `4.5:1`，大字号/UI 边框/图标 ≥ `3:1`（已实测浅色 `--text-muted` `#6e6e73` 在 `#f5f5f7` 上为 `4.66:1`、深色 `#8e8e93` 在 `#1c1c1e` 上为 `5.22:1`）。
- **Atlassian Design（统一间距变量）**：用语义变量而非拍脑袋像素统一维护边距与留白。
- **Ant Design（24 栅格心智模型）**：三栏卡片 `8:8:8`、主从分栏 `16:8`、对称双卡 `12:12`（映射到 Tailwind CSS Grid）。

### 规则分级（避免规范冲突）
- **强制标准（Mandatory）**：WCAG 2.2 AA 对比度（≥ `4.5:1`）、`--accent` / `--accent-fg` 配对、禁止 Unicode 国旗 emoji、`html.game-mode` 零模糊降级、`<main>` 不设 `z-10`。
- **设计建议（Recommended）**：Fluent 2 `4px` 间距阶梯、同心圆角公式、Ant Design 24 栅格比例、可点击图标外扩热区。
- **项目自定义（Custom）**：默认 `mono` 石墨黑白、悬浮通透玻璃侧边栏（含「玻璃 / 悬浮 / 收起」切换）、`HomePage` 纯 CSS 单色 3×2 悬停展开。

> 全局可复用 Skill：`~/.gemini/config/skills/four-design-systems/SKILL.md`

---

## 1. 核心 Design Tokens（与 `src/index.css` 实时对齐）

### 1.1 配色与对比度铁律（Light / Dark）
默认强调色为 `mono`（Apple 中性黑白石墨），兼容 6 套主题强调色（`mono` / `crimson` / `vkg` / `amber` / `emerald` / `blue`）。

| Token | 浅色模式 (`:root`) | 深色模式 (`.dark`) | 用途 |
| :--- | :--- | :--- | :--- |
| `--bg-canvas` | `#f5f5f7` | `#000000` | 应用底层画布 |
| `--bg-sidebar` | `rgba(246, 246, 248, 0.72)` | `rgba(28, 28, 30, 0.72)` | 常规玻璃侧边栏 |
| `--bg-card` | `rgba(255, 255, 255, 0.78)` | `rgba(28, 28, 30, 0.72)` | 卡片主表面 |
| `--bg-card-subtle` | `rgba(118, 118, 128, 0.08)` | `rgba(44, 44, 46, 0.68)` | 次级内嵌块 / 表头 |
| `--bg-input` | `rgba(118, 118, 128, 0.10)` | `rgba(118, 118, 128, 0.24)` | 输入框 / 凹槽控件 |
| `--border-subtle` | `rgba(0, 0, 0, 0.08)` | `rgba(255, 255, 255, 0.10)` | 常规发丝描边 |
| `--border-strong` | `rgba(0, 0, 0, 0.16)` | `rgba(255, 255, 255, 0.20)` | 悬停 / 分隔强调描边 |
| `--text-primary` | `#1d1d1f` | `#f5f5f7` | 主标题 / 正文 |
| `--text-secondary` | `#424245` | `#c7c7cc` | 次级说明 |
| `--text-muted` | `#6e6e73` | `#8e8e93` | 弱化注脚 / 时间戳 |
| `--accent` / `--accent-fg` | `#1d1d1f` / `#ffffff` | `#f5f5f7` / `#1d1d1f` | 主按钮 / 选中态（**必须成对使用**） |
| `--success` / `--warning` / `--danger` | `#1f7a38` / `#8a5a18` / `#c92a2a` | `#30d158` / `#e5b567` / `#ff6961` | 语义状态点与文字（克制低饱和） |

- **配对铁律**：凡以 `var(--accent)` 为填充底色的元素，文字/图标必须用 `var(--accent-fg)`，**禁止写死 `text-white`**。
- **状态克制**：禁止大面积霓虹/紫靛渐变底色与渐变字；状态语义仅用于真实数据（加入/离队、冠军、告警、错误）。

### 1.2 字体与排版（Apple HIG + Carbon）
- 无衬线栈：`--font-sans`（`Inter` → `SF Pro` → `PingFang SC` → `Microsoft YaHei UI` → `HarmonyOS Sans SC`）
- 等宽栈：`--font-mono`（`JetBrains Mono` → `SF Mono` → `Cascadia Code` → `Consolas`）
- 字距：`h1 / h2` 使用 `-0.022em`；`body` 使用 `-0.008em`。
- **数字铁律**：帧率、RP、灵敏度、倒计时、奖金、排名、分贝、日期**必须**加 `font-mono tabular-nums`，杜绝抖动。

---

## 2. 间距阶梯与控件尺寸（Fluent 2 `4px` 体系）
- **唯一间距阶梯**：`4 / 8 / 12 / 16 / 20 / 24 / 32px`（Tailwind `gap-1 / 2 / 3 / 4 / 5 / 6 / 8`）。
- **卡片内边距**：常规 `p-4`（16px）/ `p-5`（20px）；工作台主卡 `p-5 sm:p-6`（20–24px）。
- **三档控件高度**：`--ctrl-h-sm: 32px`、`--ctrl-h-md: 40px`、`--ctrl-h-lg: 48px`。
- **玻璃最小间距**：`--glass-min-gap: 8px`（相邻玻璃按钮/胶囊间距 ≥ `8px`，防粘连）。

## 3. 同心圆角公式（Apple Concentric Radii）
$$\text{外圆角} = \text{内圆角} + \text{内边距/间距}$$
- 桌面外层窗口：`rounded-[28px]`（最大化时 `rounded-none`）
- 浮空侧边栏（外距 `10px`）：`rounded-[18px]`
- 弹窗 / 大卡：`rounded-[24px]` 或 `rounded-[28px]`
- 内嵌子卡：`rounded-2xl`（16px）；按钮 / 输入框：`rounded-xl`（12px）或 `rounded-full`

---

## 4. 响应式断点与层级契约（Material Design 3 + Z-Index）

| 窗口宽度 | 类别 | 布局规则 |
| :--- | :--- | :--- |
| `< 600px` | Compact | 单列流式，底部导航/抽屉，边距 `16px` |
| `600–839px` | Medium | 2 列卡片，收折侧边栏，边距 `20–24px` |
| `840–1023px` | Expanded | 自适应多栏，主内容避免超宽行长 |
| `>= 1024px` | Large | 浮动玻璃侧边栏 `.sidebar-floating`（`z-30`），在 `1240×820` 基准下 **11 项主导航全部免滚动可见** |
| `>= 1600px` | Extra-large | 正文限宽易读，表格与数据看板可舒展铺开 |

### 堆叠层级契约（防止弹窗被遮挡）
- 环境光晕层：`-z-10`
- `<main>` 主滚动容器：**保持 `z-index: auto`**（**禁止加 `z-10`**，以免创建层叠上下文困住内部 `fixed z-50` 弹窗）
- 浮空侧边栏 `<Sidebar>`：`z-30`
- 底部玻璃坞 `<LiquidGlassDock>`：`z-40`
- 弹窗 / 模态框：`z-50` 或原生 `<dialog>`（Top Layer）

---

## 5. 交互状态矩阵与无障碍适配（Fluent 2 + M3）
- **交互态齐全**：`rest` · `hover` · `active`（独立属性 `scale: 0.97`、`55ms`）· `focus-visible`（`2px` `var(--accent)` 外框，`offset 2px`）· `selected` · `disabled`（`cursor: not-allowed`）。
- **无障碍媒体查询（已在 `src/index.css` 全局生效）**：
  - `@media (prefers-reduced-motion: reduce)`：关闭非必要动画与位移。
  - `@media (prefers-reduced-transparency: reduce)`：撤除 `backdrop-filter`，回落至纯实色 `--bg-canvas`。
  - `@media (prefers-contrast: more)`：强化 `--border-strong` 描边并移除低对比半透明雾化。

---

## 6. 高密度数据、图片与国旗规范（IBM Carbon + 实战坑位）
- **表格对齐**：名称/文本列左对齐；数值/排名/胜率/奖金/日期列右对齐 + `font-mono tabular-nums`；长列表使用发丝分隔而非多层嵌套圆角框。
- **人像与战队头图**：禁止用矮条 `object-center` + 下半部深色渐变遮挡人脸与奖杯；统一采用纯净高比例头图（如 `h-64 sm:h-80 md:h-[360px]`）+ 每张图独立 `photoPosition`，标题/队徽/荣誉放照片正下方。
- **国旗显示**：禁止依赖 Unicode 国旗 emoji（Windows WebView2 会退化成 `CN` / `US` 字母）；统一使用 `public/flags/*.svg` 离线 SVG，`Chinese Taipei` 保留奥会合规 SVG。
- **名单严谨性**：战队成员必须按 `canonicalPlayerKey` 去重、按 `algs.ea.com` 官方转会核对，并分为「现役首发 / 替补与教练 / 已离队或退役」三组。

---

## 7. 性能铁律（`html.game-mode` 低占用省帧）
- 检测到 `r5apex` / `r5apex_dx12` 运行或手动开启省帧模式时，`html.game-mode` 生效：
  - 关闭所有 `backdrop-filter`、环境光晕、阴影与非必要位移动画。
  - 新建动效必须服从 `MotionConfig` 与 `game-mode` 降级（如 `@number-flow/react` 传入 `animated={!gameMode}`）。
- 优先复用已有底座：`framer-motion`、`lucide-react`、`sonner`、`cmdk`、`@number-flow/react`、`echarts`、`@tanstack/react-table`、`vaul`、`@floating-ui/react`。
- 关键复用组件：`src/components/ui/Toast.tsx`、`src/components/ui/SlidingNumber.tsx`、`src/components/CommandPalette.tsx`、`src/lib/motion.ts`。

---

## 8. Liquid Glass 动效与「不要清单」
- **量化弹簧参数（`mass = 1`；`k = ω²`, `c = 2ζω`）**：
  - 按压反馈：`ω = 16, ζ = 0.60` → `stiffness: 256, damping: 19.2`（`MOTION_SPRINGS.press`）
  - 液态悬停异频双轴：X `ω = 17, ζ = 0.42`（`k=289, c=14.3`）/ Y `ω = 12, ζ = 0.34`（`k=144, c=8.2`）
  - 分段滑块 / 导航透镜：`ω = 21, ζ = 0.76` → `stiffness: 441, damping: 32`（`MOTION_SPRINGS.slide`）
  - 开关翻动：`ω = 25, ζ = 0.72` → `stiffness: 625, damping: 36`（`MOTION_SPRINGS.switchFlip`）
  - 搜索清除捏出：`ω = 22, ζ = 0.68` → `stiffness: 484, damping: 30`（`MOTION_SPRINGS.pinch`）
- **单组件单动词原则**：按钮（按下去）、分段选项卡（滑过去）、开关（翻过去）、滑块（按住放大成透镜）、搜索框（有字时捏出 `×` 清除）。
- **工作室动效五则（源自 `d3motion-pro` 方法论）**：
  1. **告别机械 `ease-in-out`**：物理交互统一使用量化弹簧（`MOTION_SPRINGS`），拖拽跟手无滞后，大面板柔和落位。
  2. **状态切换不硬切**：按钮/状态标签文案切换优先使用 `CrossfadeLabel`（双层叠放交叉淡入淡出），禁止在 50% 进度处瞬间换字。
  3. **先定几何再加动效**：先保证同心圆角与 `tabular-nums` 等宽数字不跳宽，再叠加弹簧与滚动动画。
  4. **拒绝四种 AI 动效模板味**：禁止满屏 `translateY(20px)` 淡入、脉冲霓虹光晕、无意义漂移 `@keyframes` 循环和抖宽计数器。
  5. **可逆与确定性**：动效由物理/数学状态驱动并服从 `html.game-mode` 与 `prefers-reduced-motion`；每拍只保留一个视觉焦点动作。
- **不要清单（Anti-Slop）**：禁止无意义的深黑霓虹光晕、装饰性背景网格线、四角十字准星、角落虚构读数、强塞彩色折射条纹、无用长说明；改动动效/布局后先截帧验证再提交。

## 动效与排版准则

- 新动效放在 `src/components/fx/`，只改变 transform 和 opacity。用 `useMotionDisabled()` 响应 `.game-mode` 和 `prefers-reduced-motion`，切换时取消正在播放的动画，静态状态直接显示信息。避免常驻渲染循环、粒子、额外的 backdrop-filter 和重复入场。
- 标题每页首次显示才逐词淡入。列表每项错开 36ms，最多等待 180ms。仅在支持悬停的设备上追踪光斑、扫过边缘或按压回弹。键盘聚焦同样可读到卡片详情，标签条支持左右方向键、Home 和 End。首页整卡负责导航，不另设展开动作。
- 参照 [Cuvii 排版笔记](https://cuvii.dev/notes/typography/)，用 `.type-hint` 把说明放在标签下方 4px，用 `.form-groups` 分隔相距 24px 的组。保留控件、选中和焦点边界，避免逐行画线。
- `.type-display` 大标题行高 1.12，拉丁字距 −0.03em，中文保持自然字距。`.type-title` 用于卡片标题。`.type-body` 和 `.type-caption` 行高 1.5，中文 1.65。`.type-label` 用于 11px 大写标签，字距 0.075em。数值用 tabular-nums。`.reading-width` 限制长文为 65ch，中文为 42em。保留按钮和徽标下伸部空间，浅色、深色和深空钴蓝的文字对比度至少为 4.5∶1。
- 复制 Magic UI 免费组件、Motion Primitives 或 Cult UI 核心前，核对仓库当前 MIT 许可，在文件顶部保留来源与版权，并更新 THIRD_PARTY_NOTICES.md。项目禁止复制 [React Bits](https://github.com/DavidHDev/react-bits/blob/main/LICENSE.md)、[Animate UI](https://github.com/imskyleen/animate-ui/blob/main/LICENSE.md)（均含 Commons Clause）、[Aceternity UI](https://ui.aceternity.com/licence)（自定义许可）或任何 Pro、付费块的代码。同类效果只可独立实现。
