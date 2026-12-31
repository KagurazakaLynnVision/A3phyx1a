# 小水怪实验室 · 设计规范（DESIGN.md）

小水怪实验室服务于赛前配置、对局辅助和赛后查询。玩家常在开局前改一项参数，主播要在切回游戏前确认画面，查资料的人希望立即输入选手名。Windows 桌面端用 Tauri 执行本机操作，React 网页预览只演示界面和部分浏览器能力。设计先交代当前状态、下一步与操作后果。进入游戏后，省帧优先。

## 使用这份规范

先按下表确定用户来做什么。优先沿用现有组件和主题变量。第 1–8 节保留原有工程约束与设计参考，第 9 节列出本轮实测和具体改动。冲突时优先保证安全提示、可读性、键盘操作和省帧模式。

| 场景 | 首屏应看见 | 下一层再给 | 不能藏起来 |
| --- | --- | --- | --- |
| 赛前改设置 | 当前档、可改参数、应用入口 | 参数出处和教程 | 修改范围、备份、只读、重启、失败原因 |
| 启动 Apex | 启动按钮与所选路径 | VK 与直接 Steam 的差别 | 是否已经确认、是否仍在等待、仅预览 |
| 对局中 | 静态状态、可退回的控件 | 帮助和非紧急数据 | 省帧状态、已开启的续航提示、恢复失败 |
| 查选手或赛果 | 搜索、条件、首条结果 | 直播间、完整来源、峰值和计算口径 | 数据过期、样本日期、缺测与平台差异 |
| 直播工坊 | 头像预览、上传入口、暂停 | 可选表情、OBS 步骤 | 预览模拟声音、导出和真实麦克风的边界 |

### 从参考文章到产品决策

已通读 [tutu《到底什么才叫设计？什么才叫“AI 味”？》](https://x.com/tutumochi/status/2137183809544319305)，逐张查看配图，并抽看四段内嵌视频的关键帧。文末个人站和工具站也已打开，工具站返回 Load failed。下列取舍以正文和文中案例为依据。

- **先定阅读顺序。** 文章用奖杯海报、数字和人物示范注意力竞争。这里用一句任务描述检查页面，例如“找到 Mande 的 DPI”。让搜索、姓名、数值按顺序出现。去掉再讲一遍标题的副标题、重复身份、数字旁的装饰。把文中的比例当作强弱关系，数据表不为凑留白牺牲行数。
- **距离传达关系。** 文章里色样紧邻色值有助于核对。工具箱把数值、单位和对应滑条放在同组，把更新时间留给它描述的数据。桌面选手照片独占一列，窄屏让姓名与参数先行。长中文用自然断句，英文账号、路径要能换行或完整复制。
- **形式服从任务。** 画廊适合浏览，目录适合精确定位。主页保留六个可扫读的入口。筛选、训练赛和键位使用短标签与表格。避免把每条状态、每一列和每句帮助都做成同权的胶囊。
- **把材质用在可操作的位置。** 玩家指定的透明玻璃保留在侧栏、底坞和拖动透镜。普通卡片不采样背后像素。重要按钮用实色，红色留给异常、直播或猎杀身份等明确语义。多系列曲线允许多色，另用虚线、点形和名称提供辨识。
- **动效只回答刚刚发生了什么。** 文章的图形过渡和操作演示都有可追踪的起点与终点。滑块位置与输入同步，放大只提示握持。收起图表释放实例，切到省帧时静态显示最终值。静音、去动效后仍能看出哪个选项生效。
- **验收时先做减法。** 缩小画面看第一焦点，遮掉说明能否找到主操作，再用键盘和单手触控验证。三秒内说出主任务是后续可用性测试目标，本轮没有采集真人任务耗时。

### 原有设计参考的适用范围
- **Apple HIG（主视觉与点击热区）**：黑白石墨 × Liquid Glass、视觉层级、同心圆角、留白与舒适点击面积。
- **Microsoft Fluent 2（间距与状态）**：严格 `4px` 间距体系、三档控件高度与完整交互状态矩阵。
- **IBM Carbon（数据密度）**：ALGS 积分表、选手百科、时间轴与转会记录的高密度排版规范。
- **Google Material Design 3（响应式与层级）**：窗口尺寸断点、色调表面层级与自适应导航。
- **可读性目标** 普通文字对比度至少 4.5∶1，大字与识别控件所必需的图形至少 3∶1。透明区域要检查合成后颜色。
- **Atlassian Design（统一间距变量）**：用语义变量而非拍脑袋像素统一维护边距与留白。
- **Ant Design（24 栅格心智模型）**：三栏卡片 `8:8:8`、主从分栏 `16:8`、对称双卡 `12:12`（映射到 Tailwind CSS Grid）。

### 规则分级（避免规范冲突）
- **强制标准（Mandatory）**：WCAG 2.2 AA 对比度（≥ `4.5:1`）、`--accent` / `--accent-fg` 配对、禁止 Unicode 国旗 emoji、`html.game-mode` 零模糊降级、`<main>` 不设 `z-10`。
- **设计建议（Recommended）**：Fluent 2 `4px` 间距阶梯、同心圆角公式、Ant Design 24 栅格比例、可点击图标外扩热区。
- **项目自定义（Custom）**：默认蓝色、透明侧栏、首页整卡导航。鼠标悬停或键盘聚焦可读简短提示。

> 全局可复用 Skill：`~/.gemini/config/skills/four-design-systems/SKILL.md`

---

## 1. 核心 Design Tokens（与 `src/index.css` 实时对齐）

### 1.1 配色与对比度铁律（Light / Dark）
`src/hooks/useTheme.ts` 在没有已保存偏好时选用 `blue`。另有 `mono`、`crimson`、`vkg`、`amber`、`emerald` 和 `cobalt`。下表列默认蓝色，石墨是 CSS 回退值。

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
| `--text-muted` | `#515158` | `#bebec8` | 弱化注脚 / 时间戳 |
| `--accent` / `--accent-fg` | `#0071e3` / `#ffffff` | `#0a84ff` / `#030d18` | 主按钮 / 选中态（**必须成对使用**） |
| `--success` / `--warning` / `--danger` | `#17612d` / `#8a5a18` / `#c92a2a` | `#30d158` / `#e5b567` / `#ff6961` | 语义状态点与文字（克制低饱和） |

- **配对铁律**：凡以 `var(--accent)` 为填充底色的元素，文字/图标必须用 `var(--accent-fg)`，**禁止写死 `text-white`**。
- **状态克制**：禁止大面积霓虹/紫靛渐变底色与渐变字；状态语义仅用于真实数据（加入/离队、冠军、告警、错误）。

### 1.2 字体与排版（Apple HIG 主导 + Fluent 2 状态 + Carbon 高密度数据）
- **原生系统字体栈优先（禁止下载/分发 Apple 专有字体，不宣称 Windows 存在 SF）**：正文、导航与所有 `font-sans` 共用 `--font-sans`：
  - macOS：优先 `-apple-system, BlinkMacSystemFont`（命中系统原生 San Francisco）与 `"PingFang SC"`。
  - Windows：优先 `"Segoe UI Variable Text", "Segoe UI Variable", "Segoe UI"` 与 `"Microsoft YaHei UI", "Microsoft YaHei"`。
  - 回退：保留随包已授权的 `"Source Sans 3"`（SIL OFL 1.1，3.052R 正体可变字体，170,188 字节）以及 `"HarmonyOS Sans SC", "Noto Sans CJK SC", sans-serif`。[字体许可](THIRD_PARTY_NOTICES.md)
- **等宽栈**：`--font-mono`（`ui-monospace` → `"SF Mono"` → `"Cascadia Mono"` → `"Cascadia Code"` → `"JetBrains Mono"` → `Consolas` → `monospace`）。
- **统一光学字阶与行高节奏（对齐 `reference/original-frame-*.png` 6 帧光学比例，仅取节奏不抄背景色/聊天功能）**：
  - 页面主标题：`--type-title-size: 18px` / `--type-title-leading: 24px`（600 字重，子页与首页统一）；展示型大标题使用 `.type-display`（`24px / 1.25`）。
  - 区块标题：`--type-section-size: 14px` / `--type-section-leading: 20px`（600 字重，`.type-section`）。
  - 侧栏、子导航与单行列表项：`--type-nav-size: 13px` / `--type-nav-leading: 18px`（常规 500、选中 600；单行高度 `32px`，双行详情 `44px`），不继承多行中文正文 `1.65` 行高。
  - 状态栏、分组标签、表头与辅助元信息：`--type-meta-size: 12px`（紧凑标签 `11.5px`）/ `--type-meta-leading: 16px`（500 字重）。
  - 多行正文阅读：`.type-body`（`14px`）/ `.type-caption`（`12px`），拉丁行高 `1.5`，中文 `:lang(zh)` 行高 `1.65`、行宽上限 `42em`。
- **数字对齐与中文防裁切**：状态栏、标题栏、侧栏、子导航、表格、数值输入与 `.font-mono` 全量启用 `font-variant-numeric: tabular-nums`。所有中文标题、分组标签、KPI 数值容器（`.home-kpi-val`、`.ro-score strong`、`.tick-ring strong`）保持 `letter-spacing: normal`，避免负字距挤压或裁切中文。可选数字衬线 `[data-number-style="serif"] .metric-value` 保留原机制（仅覆盖数字与符号范围，中文与单位保持无衬线）。

---

## 2. 间距阶梯与控件尺寸（Fluent 2 `4px` 体系）
- **常用间距阶梯**：`4 / 8 / 12 / 16 / 20 / 24 / 32px`（Tailwind `gap-1 / 2 / 3 / 4 / 5 / 6 / 8`）。
- **卡片内边距**：常规 `p-4`（16px）/ `p-5`（20px）；工作台主卡 `p-5 sm:p-6`（20–24px）。
- **桌面三档控件高度**：`--ctrl-h-sm: 32px`、`--ctrl-h-md: 40px`、`--ctrl-h-lg: 48px`。
- **玻璃最小间距**：`--glass-min-gap: 8px`（相邻玻璃按钮/胶囊间距 ≥ `8px`，防粘连）。

移动端和粗指针以 44×44 CSS px 为常用操作热区。允许小图标、14px 复选框配整行标签。滑块放大输入层，轨道仍为 5px。独立定位按钮单独核验，不能用透明层遮挡相邻按钮。舒尔特格按训练棋盘尺寸分配单元，不用通用按钮尺寸硬撑。

## 3. 同心圆角公式（Apple Concentric Radii）
$$\text{外圆角} = \text{内圆角} + \text{内边距/间距}$$
- 桌面外层窗口：`rounded-[28px]`（最大化时 `rounded-none`）
- 浮空侧栏以 `ApexRail.css` 为准，透镜圆角 22px，条目圆角 13px
- 弹窗 / 大卡：`rounded-[24px]` 或 `rounded-[28px]`
- 内嵌子卡：`rounded-2xl`（16px）；按钮 / 输入框：`rounded-xl`（12px）或 `rounded-full`

---

## 4. 响应式断点与层级契约（Material Design 3 + Z-Index）

| 窗口宽度 | 类别 | 布局规则 |
| :--- | :--- | :--- |
| < 640px | 窄屏 | 边距 16px。首页快捷入口按内容宽度排两列或三列，榜单图表纵向排列。工具用原生选择框，资料来源入口为两行三列。 |
| 640–1023px | 中等 | 边距 20px。首页快捷入口按内容宽度换行。工具保留分区标签，底坞可横滚。 |
| ≥ 1024px | 桌面 | 12 项侧栏导航，收起 72px、默认展开 194–232px，尊重已保存的收起偏好。首页最多六个快捷入口并排，主区限宽 1024px。 |
| 高密度数据 | 所有宽度 | 仅表格或图例内部可独立滚动。允许名称换行，排名、分数与单位成组。 |

### 堆叠层级契约（防止弹窗被遮挡）
- 环境光晕层：`-z-10`
- `<main>` 主滚动容器：**保持 `z-index: auto`**（**禁止加 `z-10`**，以免创建层叠上下文困住内部 `fixed z-50` 弹窗）
- 浮空侧边栏 `.aq-rail` 使用 `z-index: 15`
- 底部玻璃坞 `<LiquidGlassDock>`：`z-40`
- 弹窗 / 模态框：`z-50` 或原生 `<dialog>`（Top Layer）

---

## 5. 交互状态矩阵与无障碍适配（Fluent 2 + M3）
- **交互态齐全**：`rest` · `hover` · `active`（独立属性 `scale: 0.97`、`55ms`）· `focus-visible`（`2px` `var(--focus-ring, var(--accent-text))` 外框，`offset 2px`）· `selected` · `disabled`（`cursor: not-allowed`）。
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
- `.type-display` 与子页 `h1.text-2xl` 共用 1.25 行高，拉丁字距 −0.02em，中文保持自然字距。长标题允许换行。`.type-title` 用于卡片标题。`.type-body` 和 `.type-caption` 行高 1.5，中文 1.65。`.type-label` 用于短标签，行高 1.5。表格、数值输入与等宽文本使用 `tabular-nums`。输入提示沿用 `--text-muted`，字段名称应通过可见标签或可访问名称提供。`.reading-width` 限制长文为 65ch，中文为 42em。保留按钮和徽标下伸部空间，浅色、深色和深空钴蓝的文字对比度至少为 4.5∶1。
- 复制 Magic UI 免费组件、Motion Primitives 或 Cult UI 核心前，核对仓库当前 MIT 许可，在文件顶部保留来源与版权，并更新 THIRD_PARTY_NOTICES.md。项目禁止复制 [React Bits](https://github.com/DavidHDev/react-bits/blob/main/LICENSE.md)、[Animate UI](https://github.com/imskyleen/animate-ui/blob/main/LICENSE.md)（均含 Commons Clause）、[Aceternity UI](https://ui.aceternity.com/licence)（自定义许可）或任何 Pro、付费块的代码。同类效果只可独立实现。

## 9. 设计审计与验收记录

基线为 `beta/2.5` 的 `67fefba`（v0.1.25），审计开始时没有未提交改动。对照版从该提交单独解包并构建。本轮改动仅在本地工作区。以下路径从项目根目录起算。

### 发现、原因与处理

| 位置 | 影响任务的原因 | 本轮处理及后续检查 |
| --- | --- | --- |
| `src/App.tsx`、`src/index.css` | 状态条、普通卡片和浮层都反光，边缘比内容更显眼。多张卡片同时采样背景 | 取消常规卡片渐变、滤镜、悬停上移，保留主滚动容器和浮层。窄屏让出左右空间，键盘焦点避让底坞 |
| `src/components/ApexRail.css`、`liquid-glass/glass-switch.tsx` | 闲置侧栏一直循环，开关视觉高度被直接用作触控高度 | 水波限支持悬停的指针进入。开关以透明边界留出操作面积。省帧与减少动态效果时不创建开关透镜 |
| `src/pages/HomePage.tsx`、`src/components/ApexLauncher.css` | 首页启动入口只有 34px 高。主操作和路径提示挤在一起 | 保留六个整卡快捷入口和路径提示，触屏启动及关闭按钮至少 44px。网页版可查看两条路径，Windows 客户端验证单列 |
| `src/pages/VideoConfigPage.tsx` | 方案差别只在悬停说明里，触屏选择后缺少确认依据 | 当前项保留勾选，触控时在名称下显示一行副标题。选中只载入草稿，写入仍需原按钮。桌面保持悬停与键盘提示 |
| `src/pages/LaunchOptionsPage.tsx`、`KeybindsPage.tsx`、`src/components/InGameManualChecklist.tsx` | 三页共用的手动设置行不足触控高度。参数名、值和操作都需要精确对应 | 提高共用行和滑条触控高度。保留原始参数、备份、只读及 Steam 重启提示。长参数继续在组内换行，避免删掉可核对的值 |
| `src/pages/ProDatabasePage.tsx` | 状态列表和多线图挤掉搜索。来源、角色、更新时间与姓名等重。大面积红金渐变和照片争抢视线 | 来源→搜索和排序→筛选→两个收起的入口→结果。将来源、日期与拆分数据收入资料说明，过期资料保持可见。人物移到独立栏，手机用头像。姓名可键盘打开详情，资料说明不会触发整卡跳转 |
| `src/components/LiveStreamersBar.tsx`、`StreamerTrafficPanel.tsx` | 默认加载图表，14 个图例按键在手机上占多行。直播头像扇开后可能挤压文字 | 常驻直播状态查询，只展开可见列表。曲线首次展开才加载，图在图例前。保留来源、按日范围及缺测处理，虚线区分 Twitch。触屏保留未开播名单入口 |
| `src/pages/MysteryToolsPage.tsx`、`src/components/StreamWorkshopCard.tsx` | 13 个入口在 390px 排成五行，续航和直播内容被压低。点阵抢走头像对比 | 手机共用同一列表生成原生选择框，桌面保留键盘分区标签。预览用素底方框，暂停与省帧显示静态图。OBS 导出逻辑未更改 |
| `src/components/AlsApiKeyGuide.tsx` | 战绩页每次把三张教程卡排在输入框前。图标小，明文切换容易误点 | 将步骤改成可展开的有序列表，保留获取入口、密钥遮挡与验证状态。输入框加可读名称，眼睛按钮 44px |
| `src/pages/SystemTweaksPage.tsx` | 固定毫秒收益和感叹式建议比改动范围更抢眼，用户可能当成本机实测 | 去掉无本机测量依据的收益承诺。显示修改对象和后果，延迟排查按需展开，保留开关、备份、恢复及错误提示 |
| `src/pages/NewsMetaPage.tsx` | 版本说明、来源和时间戳挤掉武器榜，资讯标签过长 | 标题对齐导航，保留赛季。三个短标签带选中语义。社区估算与日期常显，展开查看完整数据说明 |
| `src/components/ApacScrims.tsx` | 表格链接是 17px 行内文本，数字列与队名同方向，长方法说明插在数据中间 | 扩大场次链接，分数与排名右对齐。赛程区支持键盘聚焦，方法和时区可展开，保留来源、状态和样本量 |
| `src/pages/MapServerPage.tsx`、`R5CommunityPage.tsx` | 地图轮换、社区服与官方服都含时效和安全信息。删除说明容易误解演示数据或第三方启动范围 | 保留预览标识、倒计时、Mod 风险和服务器表格，使用共用表面与控件调整。后续用异常长服务器名、超时和离线样本做专项复测 |

### 可重复的检查

1. 依次执行 `git diff --check`、`npx tsc --noEmit`、`node --experimental-strip-types --test tests/*.test.ts scripts/test_*.mjs`、`npm run build`。用两个独立目录分别在 localhost 4174 和 4173 预览基线及改后构建，避免覆盖工作树。两边保持同一主题、相同视口及设备像素比。
2. 深色、DPR 2、浏览器内容区 360×800 和 1280×800。按主导航逐个进入 12 页。再用 390×844 和 1280×800 直达主页及 `?view=video|launch|prodb|battery|stream` 各页。等待字体、页面和头像实际绘制。对比搜索框与第一条结果的顶边，统计 `main` 和文档的横向溢出，检查图表与工具栏是否遮挡操作。头像曾在与宿主不一致的 1 倍截图中裁切，原生倍率对照两版都完整。
3. 输入框用 Tab 进入排序，Enter 展开更多筛选。切海外搜索 Mande，清空，开合直播间，切换海内外和 7 天。检查网络资源与图表懒加载。触摸启动预览、关闭、切换视频预设、暂停与恢复头像。选择鼠标续航页。省帧和系统减少动效各试一次。
4. 用 FPS 上限 0–300 在 23%、55%、82%、61%、37% 五处发触摸移动，逐点核对滑块中心和状态，松手恢复初值。在省帧状态重复。检查焦点、静音可理解性、实际玻璃禁用和动效计数。

| 指标 | v0.1.25 | 本地调整后 |
| --- | ---: | ---: |
| 390px 选手库搜索框 / 首条结果距顶部 | 1210 / 1429px | 283 / 580px |
| 1280px 选手库搜索框 / 首条结果距顶部 | 1008 / 1145px | 231 / 400px |
| 360px 十二页首屏控件中任一边不足 44px | 113 / 138 | 1 / 140 |
| 390px 六页首屏同项 | 83 / 94 | 1 / 67 |
| 360px 十二页内带背景滤镜的普通卡片合计 | 25 | 0 |
| 1280px 十二页同项 | 39 | 0 |

控件统计按 `main` 中未禁用的 button、summary、select、input、a 边界框抽样，顶边位于视口且宽高均超过 3px。分母会因折叠、滚动高度和异步状态变化。唯一小框是直播复选框，实测外层 label 为 56×44px。该统计不含底坞及未展开内容，也不能证明所有命中区域互不重叠。滤镜数按首屏 `.gemini-surface` 计算，不能换算成帧率增幅。

- 两组十二页和 640、768、1024px 的六个直达页均无主区横向溢出。浅色抽查画质与选手页。14 组纯色 `--accent` / `--accent-fg` 对比度最低 4.697∶1。浅色弱文案在画布上 7.23∶1，深色弱文案在 #1c1c1e 上 9.23∶1。仍需检查自定义背景、透明叠层和照片，不据此声明整站合规。
- 6 次 Twitch 状态请求在搜索、筛选、开合直播间后仍为 6。TrafficChart 分块由 0 变 1。测试验证请求与交互，未逐项核实远端数据的时效性。
- 两轮拖动采样时中心偏差均小于 1 CSS px。普通模式宽度由 30px 变化至约 39.6px，省帧时保持 30px，采样点运行中的浏览器动画为 0。位置在两次绘制回调后读取，不能据此推断端到端输入延迟。
- TypeScript、差异检查、生产构建及 122 项前端与脚本测试通过。构建仍提示部分分块超过 500 kB。原发布版的 64 项 Rust 测试与 Windows 构建已通过。本轮无 Rust 变更。网页触控模拟不覆盖实体手机、Windows WebView2、真实 Steam/VK 启动、OBS 麦克风或游戏内听感。

## 10. 首页与数据组件

首页上方保留六个常用入口。PC 猎杀榜使用随包快照，更新时间常显。点选排名行后联动 RP 曲线、正分率、逐局色块和单局最高分。12、24、36 局范围只控制逐局图表，榜单总分、24 小时变动和 7 天正分率沿用各自的来源口径。单局时间只转换为中文 24 小时制，保留原始时区。

- 桌面主图和对局表现按主次分栏。容器宽度不足 760px 时纵排，选手切换后主图回到可视区域。侧栏沿用三组导航，折叠时保留图标与可读名称。
- 数据色只表达数值。折线使用主题强调色，青绿与珊瑚色区分正负分，旁边补数量和文字。个人战绩只统计记录，排除初始基准点。开箱环表示已记录进度，鼠标电量条优先显示低电告警色。
- 图表只在切换或首次呈现时短暂过渡，省帧模式与系统减少动效直接显示结果。空记录不计算正分率，单点不补虚构的历史走势。
