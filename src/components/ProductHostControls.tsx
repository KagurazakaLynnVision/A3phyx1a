import type { HostPreset } from '../lib/productHost';

const presets = [
  ['实底', '关闭桌面透视'],
  ['1 轻透', '模糊 8 DIP，染色 3%，压暗 10%，主区再压暗 5%'],
  ['2 柔雾', '模糊 18 DIP，染色 6%，压暗 26%，主区再压暗 11%'],
] as const;

export function ProductHostControls({ allowed, active, select }: {
  allowed: boolean;
  active: HostPreset;
  select: (id: HostPreset) => void;
}) {
  return (
    <div role="group" aria-label="内部测试 · 桌面透视" className="host-presets flex items-center gap-1">
      <span className="px-1 font-medium" title={allowed ? '本次窗口有效，隐藏后回到实底' : '需开启自动玻璃和透明圆角，退出省帧模式，并允许系统透明效果'}>
        {allowed ? '桌面 QA' : '透视暂停'}
      </span>
      {([0, 1, 2] as const).map(id => (
        <button key={id} type="button" aria-pressed={active === id} disabled={id !== 0 && !allowed}
          className="min-h-[28px] rounded-md px-2 py-1 font-medium disabled:opacity-60 hover:bg-[var(--bg-hover)]"
          title={presets[id][1]} onClick={() => select(id)}>
          {presets[id][0]}
        </button>
      ))}
    </div>
  );
}
