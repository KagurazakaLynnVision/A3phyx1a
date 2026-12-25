import { useRef, useState } from 'react';
import { copyTextSafe } from '../lib/clipboard';
import { Copy, Expand, ShieldAlert, X } from 'lucide-react';

interface Props {
  onToast: (message: string, tone: 'success' | 'warning') => void;
}

const infographic = `${import.meta.env.BASE_URL}guides/pc_optimize_infographic.webp`;
const stages = [
  {
    title: '6 维系统自动体检',
    items: [
      '硬件与 BIOS 自检（CPU/主板/内存通道/PCIe/ReBAR/PBO）',
      '自启与隐藏任务',
      'C 盘空间与实时延迟',
      '系统与安全日志（WHEA / nvlddmkm / Event 219）',
      '游戏与直播配置检查（videoconfig / Steam / OBS）',
      '实时烤机与显卡监测',
    ],
    prompt: '请做一次全自动只读系统体检，暂不修改任何配置：1) 采集 CPU/主板/BIOS/内存通道/PCIe/ReBAR 状态；2) 列出开机自启、计划任务与后台常驻服务；3) 检查 C 盘剩余空间与读写延迟；4) 排查近 24–48h WHEA、nvlddmkm、崩溃日志；5) 读取 Apex videoconfig.txt / Steam 启动项 / OBS 编码配置；6) 给出按风险与收益排序的 3 个安全改进方案，等待我确认后再执行。',
  },
  {
    title: '清 4 类系统拖累',
    items: [
      '清自启防抢核，保留必备声卡/显卡驱动，排查冗余自启并禁用第三方锁核软件',
      '清理 C 盘缓存、转移大录屏，避免系统盘占用 >90% 时出现 QLC 降速',
      '消除隐性抖动，卸载或关闭「游戏优化大师」及重复的杀毒软件',
      '降低外设延迟，排查蓝牙/2.4G 冲突与 USB 节能设置',
    ],
    prompt: '请根据体检结果，只读排查冗余自启和锁核工具、C 盘缓存与大录屏、重复安全软件、无线外设冲突与 USB 节能。保留必要驱动和有效安全防护。按优先级列出清理对象、可释放空间、风险与恢复方法。删除、移动、禁用、卸载或修改任何内容前，先逐项征得我确认。',
  },
  {
    title: 'Apex 专项调优与防反锁核',
    items: [
      '核对 videoconfig.txt 显存流预算与全屏优化设置',
      <span>检查多核调度，<strong className="text-[var(--danger)]">严禁绑死 Steam/Apex 到单 CCD（防 EA AntiCheat 反锁核暴掉帧）</strong></span>,
      '低帧波动时检查 Reflex 是否开启，排查 4K/8K 高回报率鼠标抢占 CPU',
      'OBS 优先使用 NVENC，避免 x264 软编占用游戏核心',
    ],
    prompt: '请只读诊断 Apex 帧时间波动。对照显存容量检查 videoconfig.txt 流预算、全屏优化和 Reflex，核对 Steam/Apex 的 CPU 亲和性与第三方锁核规则，严禁绑定单 CCD。检查鼠标回报率与 OBS 编码负载。给出逐项对照测试和回退方案，等我确认后再修改。',
  },
  {
    title: 'CPU & 内存调优（BIOS 安全红线）',
    items: [
      '监测 AMD PBO / Intel PL1·PL2 下的温度与电压',
      '核对 EXPO/XMP 与 FCLK 同步设置，适用的 AMD 平台检查 VSOC ≤ 1.30V',
      '开启 MCR 时同步开启 Power Down Enable',
      '用 TM5 + y-cruncher + OCCT 烤机验收，要求 0 WHEA',
    ],
    prompt: '请只读核对主板、BIOS、CPU 与内存型号，按厂商规格检查 EXPO/XMP、FCLK、VSOC、MCR 与 Power Down Enable，以及 PBO 或 PL1/PL2 的温度和电压记录。先列出 Profile 备份与清 CMOS 回退步骤，再按先内存、后 CPU 制定 TM5、y-cruncher、OCCT 验证计划，注明停止条件和 WHEA 验收标准。未经我确认不要改参数或启动烤机。',
  },
  {
    title: 'GPU 调优（驱动 + 降压超频）',
    items: [
      '核验负载下的 PCIe 速率与 ReBAR 开启状态',
      '驱动控制面板零风险项（着色器缓存 ≥10 GB、电源管理最高性能、低延迟模式）',
      '核对 Afterburner V/F 曲线降压效果，用 OCCT 3D 烤机验收，要求 0 条 nvlddmkm 报错',
    ],
    prompt: '请只读核验显卡型号、驱动版本、负载下的 PCIe 速率与 ReBAR 状态。检查 Apex 驱动配置中的着色器缓存、电源管理和低延迟模式，结合 Reflex 判断适用性。对照默认频率、温度和功耗分析 Afterburner V/F 曲线，列出 OCCT 3D 验证、nvlddmkm 日志检查、停止条件与回退步骤。等我确认后再改设置或启动测试。',
  },
];

const pitfalls = [
  '跳过体检直接抄 BIOS 数值 / 同时改 CPU+内存',
  '违规给游戏绑核触发 EA AntiCheat 反锁核掉帧',
  '迷信安装「游戏优化大师」或重叠杀软',
  '未稳先开 EXPO / 忘开 MCR & Power Down Enable 导致开机慢或蓝屏',
  'OBS 乱选 x264 软编抢占游戏核（应优先 NVENC）',
  '显示器线材/接口插错、未开高刷或驱动混装',
];

function InfographicPreview() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [original, setOriginal] = useState(false);

  return (
    <>
      <button type="button" onClick={() => { if (dialog.current && !dialog.current.open) dialog.current.showModal(); }}
        className="flex shrink-0 items-center gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] p-2 pr-3 text-xs text-[var(--accent-text)] hover:border-[var(--accent)]">
        <img src={infographic} alt="" className="h-14 w-12 rounded-lg object-cover object-top" />
        查看原图长图（支持放大滚动）<Expand size={16} />
      </button>
      <dialog ref={dialog} aria-label="电脑优化一图流" onClose={() => setOriginal(false)}
        onClick={event => { if (event.target === event.currentTarget) dialog.current?.close(); }}
        className="m-auto h-[96dvh] max-h-none w-[96vw] max-w-none overflow-hidden rounded-2xl bg-[var(--bg-input)] p-0 text-[var(--text-primary)] backdrop:bg-black/75">
        <div className="flex h-full flex-col">
          <div className="flex items-center gap-2 border-b border-[var(--border-subtle)] p-3">
            {['适应宽度', '原始比例'].map((label, i) => (
              <button key={label} type="button" aria-pressed={original === (i === 1)} onClick={() => setOriginal(i === 1)}
                className="rounded-lg px-3 py-2 aria-pressed:bg-[var(--accent-soft)] aria-pressed:text-[var(--accent-text)]">{label}</button>
            ))}
            <button type="button" aria-label="关闭原图" className="ml-auto rounded-lg p-2 hover:bg-[var(--bg-card-subtle)]"
              onClick={() => dialog.current?.close()}><X size={20} /></button>
          </div>
          <div className="flex-1 overflow-auto overscroll-contain" tabIndex={0}>
            <img src={infographic} alt="电脑优化一图流 · AI Agent 全自动与 Apex 游戏调优"
              className={original ? 'mx-auto w-auto max-w-none' : 'w-full'} />
          </div>
        </div>
      </dialog>
    </>
  );
}

export function PcOptimizeGuideSection({ onToast }: Props) {
  const [index, setIndex] = useState(0);
  const stage = stages[index];

  async function copyPrompt() {
    const ok = await copyTextSafe(stage.prompt);
    onToast(
      ok ? `已复制阶段 ${index + 1} AI 提示词` : '复制失败，请展开「查看提示词」手动复制。',
      ok ? 'success' : 'warning',
    );
  }

  return (
    <section className="gemini-surface rounded-3xl p-5 space-y-4 text-sm text-[var(--text-primary)]">
      <div className="flex flex-wrap items-center gap-4">
        <div className="flex-1 basis-96">
          <h2 className="text-lg font-semibold">电脑优化一图流 · AI Agent 全自动与 Apex 游戏调优</h2>
          <p className="mt-1 leading-6 text-[var(--text-secondary)]">提炼自 5 阶段安全调优流程（v3.0 · 2026-12-09）：先只读体检再动配置，可一键复制各阶段 AI 提示词发给 Antigravity / Cursor / Claude Code / Codex。</p>
        </div>
        <InfographicPreview />
      </div>
      <div role="tablist" aria-label="调优阶段" className="grid grid-cols-5 gap-1 rounded-xl bg-[var(--bg-card-subtle)] p-1">
        {stages.map(({ title }, i) => (
          <button type="button" role="tab" key={title} id={`pc-stage-${i}`} aria-controls="pc-stage-panel"
            aria-selected={index === i} tabIndex={index === i ? 0 : -1} onClick={() => setIndex(i)}
            onKeyDown={event => {
              const count = stages.length;
              const next: Record<string, number> = {
                ArrowRight: (i + 1) % count, ArrowLeft: (i + count - 1) % count, Home: 0, End: count - 1,
              };
              if (!(event.key in next)) return;
              event.preventDefault();
              const target = next[event.key];
              setIndex(target);
              event.currentTarget.parentElement?.querySelectorAll('button')[target].focus();
            }}
            className="rounded-lg py-2 text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] aria-selected:bg-[var(--accent-soft)] aria-selected:text-[var(--accent-text)] sm:text-sm">
            阶段 {i + 1}
          </button>
        ))}
      </div>
      <div role="tabpanel" id="pc-stage-panel" aria-labelledby={`pc-stage-${index}`} className="liquid-glass space-y-3 rounded-2xl p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">{stage.title}</h3>
          <button type="button" onClick={copyPrompt} className="flex items-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-2 font-semibold text-[var(--accent-fg)] hover:opacity-90">
            <Copy size={15} />复制本阶段 AI 提示词
          </button>
        </div>
        {index === 3 && (
          <aside className="rounded-xl bg-[var(--warning-soft)] p-3 leading-6">
            <strong className="flex items-center gap-2 text-[var(--warning)]"><ShieldAlert size={17} />进 BIOS 前 3 条救命铁律</strong>
            <p>① 先保存原始 Profile 1 备份。</p>
            <p>② 严禁同时超 CPU + 内存（必须先内存稳 → 再 CPU）。</p>
            <p>③ 记住清 CMOS 跳线/扣电池复原法，开不了机时断电并按主板手册回退。</p>
          </aside>
        )}
        <ul className="grid list-disc gap-x-6 gap-y-1 pl-4 leading-6 text-[var(--text-secondary)] marker:text-[var(--success)] lg:grid-cols-2">
          {stage.items.map((item, i) => <li key={i}>{item}</li>)}
        </ul>
        <details className="text-xs leading-5 text-[var(--text-secondary)]">
          <summary className="cursor-pointer text-[var(--accent-text)]">查看提示词</summary>
          <p className="mt-2 select-text">{stage.prompt}</p>
        </details>
      </div>
      <div>
        <h3 className="mb-2 flex items-center gap-2 font-semibold"><ShieldAlert size={17} className="text-[var(--danger)]" />6 大实测踩坑黑名单</h3>
        <ol className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {pitfalls.map((item, i) => (
            <li key={item} className="flex gap-2 rounded-xl bg-[var(--danger-soft)] p-3 text-xs leading-5 text-[var(--text-secondary)]">
              <strong className="text-[var(--danger)]">0{i + 1}</strong>{item}
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
