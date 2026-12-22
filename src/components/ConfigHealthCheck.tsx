import { useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { CheckCircle2, AlertTriangle, ShieldAlert, ChevronDown, ChevronUp, Stethoscope } from 'lucide-react';
import { VideoConfigState } from '../lib/tauriBridge';

interface ConfigHealthCheckProps {
  cfgState: VideoConfigState | null;
  launchOptions: string;
}

interface HealthItem {
  id: string;
  label: string;
  status: 'ok' | 'warn';
  detail: string;
}

const PLACEBO_FLAGS = ['-threads', '+cl_forcepreload', '-noforcemaccel', '+miles_channels', '-dxlevel'];

export function ConfigHealthCheck({ cfgState, launchOptions }: ConfigHealthCheckProps) {
  const [open, setOpen] = useState(false);

  const items = useMemo<HealthItem[]>(() => {
    const out: HealthItem[] = [];
    const ro = Boolean(cfgState?.readOnly);
    out.push({
      id: 'readonly',
      label: 'videoconfig.txt 只读保护',
      status: ro ? 'ok' : 'warn',
      detail: ro ? '已锁定只读，进游戏不会被自动重置。' : '未锁定只读，建议保存时勾选「保存后锁定只读」。',
    });

    const hasBackup = Boolean(cfgState?.hasInitialBackup);
    out.push({
      id: 'backup',
      label: '原始画质备份快照',
      status: hasBackup ? 'ok' : 'warn',
      detail: hasBackup ? '已存在受保护的初始备份，可随时还原。' : '尚未生成初始备份，点击一次「备份当前画质」或应用预设即可生成。',
    });

    const sm = cfgState?.config?.['setting.stream_memory'] ?? '';
    const smOk = sm === '0' || sm === '160000' || sm === '';
    out.push({
      id: 'stream_mem',
      label: '纹理串流预算上限',
      status: smOk ? 'ok' : 'warn',
      detail: smOk
        ? `当前值 ${sm || '160000'}（符合竞技推荐上限 ≤ 160000）。`
        : `当前值 ${sm} 高于推荐上限（160000），可切回「极低·清晰皮肤」或「无名同款」。`,
    });

    const foundPlacebo = PLACEBO_FLAGS.filter((f) => launchOptions.includes(f));
    out.push({
      id: 'placebo',
      label: 'Steam 启动项避坑检测',
      status: foundPlacebo.length === 0 ? 'ok' : 'warn',
      detail:
        foundPlacebo.length === 0
          ? '未检测到已知失效/安慰剂参数。'
          : `检测到已失效或可能引起顿卡的参数：${foundPlacebo.join('、')}`,
    });

    const mFps = launchOptions.match(/\+fps_max\s+(\d+)/);
    const fpsVal = mFps ? parseInt(mFps[1], 10) : null;
    const fpsWarn = fpsVal !== null && fpsVal >= 279 && fpsVal <= 300;
    out.push({
      id: 'fps_max',
      label: 'fps_max 兔子跳地震区间检查',
      status: fpsWarn ? 'warn' : 'ok',
      detail: fpsWarn
        ? `当前 +fps_max ${fpsVal} 位于 279–300 区间，超过该帧数会导致兔子跳地震，建议按需调整。`
        : '当前 fps_max 设置安全。',
    });

    const w = parseInt(cfgState?.config?.['setting.defaultres'] ?? '0', 10);
    const h = parseInt(cfgState?.config?.['setting.defaultresheight'] ?? '0', 10);
    const isStretched = w > 0 && h > 0 && Math.abs(w / h - 16 / 9) > 0.1;
    const hasLetterbox = launchOptions.includes('+mat_letterbox_aspect_min');
    if (isStretched) {
      out.push({
        id: 'stretched',
        label: '拉伸分辨率去黑边联动',
        status: hasLetterbox ? 'ok' : 'warn',
        detail: hasLetterbox
          ? '已配合 +mat_letterbox_aspect_min 1.0 消除黑边。'
          : `当前分辨率 ${w}×${h} 非 16:9，建议在启动项勾选 +mat_letterbox_aspect_min 1.0。`,
      });
    }

    return out;
  }, [cfgState, launchOptions]);

  const warnCount = items.filter((i) => i.status === 'warn').length;

  return (
    <div className="gemini-surface overflow-hidden rounded-3xl">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full cursor-pointer items-center justify-between px-5 py-3.5 text-left transition-colors hover:bg-[var(--bg-hover)]"
      >
        <div className="flex flex-wrap items-center gap-2.5">
          <Stethoscope className="h-4 w-4" style={{ color: warnCount > 0 ? 'var(--warning)' : 'var(--success)' }} />
          <span className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
            一键配置体检
          </span>
          <span
            className="rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold"
            style={{
              backgroundColor: warnCount > 0 ? 'var(--warning-soft)' : 'var(--success-soft)',
              color: warnCount > 0 ? 'var(--warning)' : 'var(--success)',
            }}
          >
            {warnCount > 0 ? `发现 ${warnCount} 项待优化` : '全部健康 ✓'}
          </span>
        </div>
        {open ? (
          <ChevronUp className="h-4 w-4" style={{ color: 'var(--text-secondary)' }} />
        ) : (
          <ChevronDown className="h-4 w-4" style={{ color: 'var(--text-secondary)' }} />
        )}
      </button>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="overflow-hidden border-t"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <div className="grid grid-cols-1 gap-2 p-4 sm:grid-cols-2">
              {items.map((it) => {
                const Icon = it.status === 'ok' ? CheckCircle2 : it.id === 'placebo' ? ShieldAlert : AlertTriangle;
                const color = it.status === 'ok' ? 'var(--success)' : 'var(--warning)';
                return (
                  <div
                    key={it.id}
                    className="flex items-start gap-2.5 rounded-2xl border p-3 text-xs"
                    style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}
                  >
                    <Icon className="mt-0.5 h-4 w-4 shrink-0" style={{ color }} />
                    <div>
                      <div className="font-semibold" style={{ color: 'var(--text-primary)' }}>{it.label}</div>
                      <div className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>{it.detail}</div>
                    </div>
                  </div>
                );
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
