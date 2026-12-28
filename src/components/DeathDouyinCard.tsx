import { useEffect, useState } from 'react';
import {
  Camera,
  Check,
  ExternalLink,
  Play,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  Sparkles,
  X,
} from 'lucide-react';
import {
  DEATH_TARGET_PRESETS,
  type DeathDouyinConfig,
  type DeathDouyinRuntime,
  cancelPendingJump,
  executeJumpNow,
  isValidTargetUrl,
  resetDeathDouyinStats,
  resolveDeathTargetUrl,
  subscribeDeathDouyin,
  triggerDeathJump,
  updateDeathDouyinConfig,
} from '../lib/deathDouyin';
import { bridge, isTauri } from '../lib/tauriBridge';

const COUNTDOWN_OPTIONS = [0, 3, 5, 8];
const COOLDOWN_OPTIONS = [30, 60, 120, 180];

export function DeathDouyinCard({
  onToast,
}: {
  onToast?: (msg: string, tone?: 'success' | 'info' | 'warning') => void;
}) {
  const [config, setConfig] = useState<DeathDouyinConfig | null>(null);
  const [runtime, setRuntime] = useState<DeathDouyinRuntime | null>(null);
  const [customDraft, setCustomDraft] = useState('');
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    const unsub = subscribeDeathDouyin((cfg, rt) => {
      setConfig(cfg);
      setRuntime(rt);
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (config) setCustomDraft(config.customUrl);
  }, [config?.customUrl]);

  if (!config || !runtime) return null;

  const isWinDesktop = isTauri() && navigator.userAgent.includes('Windows');
  const activePreset = DEATH_TARGET_PRESETS.find((p) => p.id === config.presetId) ?? DEATH_TARGET_PRESETS[0];
  const targetUrl = resolveDeathTargetUrl(config);
  const estMinutes = config.stats.todayCount * 3;

  const handleSaveCustomUrl = () => {
    const clean = customDraft.trim();
    if (!clean) {
      updateDeathDouyinConfig({ customUrl: '' });
      onToast?.('已清空自定义网址，将使用抖音推荐流', 'info');
      return;
    }
    if (!isValidTargetUrl(clean)) {
      onToast?.('仅支持以 https:// 或 http:// 开头的安全链接', 'warning');
      return;
    }
    updateDeathDouyinConfig({ presetId: 'custom', customUrl: clean });
    onToast?.('已保存自定义跳转地址', 'success');
  };

  const handleExportShareCard = async () => {
    setExporting(true);
    try {
      const dark = document.documentElement.classList.contains('dark');
      const canvas = document.createElement('canvas');
      canvas.width = 1200;
      canvas.height = 630;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('无法创建画布');

      // Background gradient (Apple Liquid Glass Monochrome)
      const bg = ctx.createLinearGradient(0, 0, 1200, 630);
      if (dark) {
        bg.addColorStop(0, '#09090b');
        bg.addColorStop(0.5, '#18181b');
        bg.addColorStop(1, '#09090b');
      } else {
        bg.addColorStop(0, '#f5f5f7');
        bg.addColorStop(0.55, '#ffffff');
        bg.addColorStop(1, '#ebebf0');
      }
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, 1200, 630);

      // Soft ambient highlight
      const glow = ctx.createRadialGradient(1020, 110, 40, 1020, 110, 420);
      glow.addColorStop(0, dark ? 'rgba(255,255,255,0.09)' : 'rgba(0,0,0,0.045)');
      glow.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, 1200, 630);

      // Card panel
      const drawRoundRect = (x: number, y: number, w: number, h: number, r: number) => {
        ctx.beginPath();
        ctx.roundRect(x, y, w, h, r);
      };
      drawRoundRect(56, 52, 1088, 526, 36);
      ctx.fillStyle = dark ? 'rgba(28,28,30,0.88)' : 'rgba(255,255,255,0.86)';
      ctx.fill();
      ctx.strokeStyle = dark ? 'rgba(255,255,255,0.14)' : 'rgba(0,0,0,0.08)';
      ctx.lineWidth = 2;
      ctx.stroke();

      const ink = dark ? '#f5f5f7' : '#1d1d1f';
      const muted = dark ? '#a1a1aa' : '#6e6e73';
      const pillBg = dark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.06)';

      // Top brand badge
      ctx.font = '600 22px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
      ctx.fillStyle = muted;
      ctx.fillText('小水怪实验室 · 神秘小工具', 104, 122);

      drawRoundRect(838, 92, 258, 42, 21);
      ctx.fillStyle = pillBg;
      ctx.fill();
      ctx.font = '600 18px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
      ctx.fillStyle = ink;
      ctx.fillText('社区许愿 · @yngzgung4', 862, 120);

      // Title
      ctx.font = '700 58px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
      ctx.fillStyle = ink;
      ctx.fillText('死后自动刷抖音', 104, 210);

      ctx.font = '400 25px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
      ctx.fillStyle = muted;
      ctx.fillText('零注入 WinRT OCR 侦测阵亡 / 观战 / 结算页，倒计时自动无缝续命情绪价值', 104, 260);

      // 3 KPI tiles
      const tiles = [
        { label: '今日白给跳转', value: `${config.stats.todayCount} 次`, sub: '今天也稳稳接住了' },
        { label: '预计摸鱼时长', value: `${estMinutes} min`, sub: '按每次 3 分钟估算' },
        { label: '累计触发次数', value: `${config.stats.totalCount} 次`, sub: `目标：${activePreset.shortName}` },
      ];
      tiles.forEach((t, idx) => {
        const x = 104 + idx * 338;
        drawRoundRect(x, 314, 316, 152, 24);
        ctx.fillStyle = dark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.035)';
        ctx.fill();
        ctx.font = '500 20px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
        ctx.fillStyle = muted;
        ctx.fillText(t.label, x + 28, 358);
        ctx.font = '700 48px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillStyle = ink;
        ctx.fillText(t.value, x + 28, 418);
        ctx.font = '400 17px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
        ctx.fillStyle = muted;
        ctx.fillText(t.sub, x + 28, 448);
      });

      // Bottom footer bar
      ctx.font = '500 20px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
      ctx.fillStyle = muted;
      const rules = `规则：缓冲 ${config.countdownSec}s · 冷却 ${config.cooldownSec}s · ${config.enabled ? '已开启' : '待机中'} · 零注入不碰内存`;
      ctx.fillText(rules, 104, 534);
      ctx.font = '600 19px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillStyle = ink;
      ctx.fillText('MIT 开源 · github.com/KagurazakaLynnVision/A3phyx1a', 590, 534);

      const dataUrl = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = `小水怪实验室_死后自动刷抖音_${new Date().toISOString().slice(0, 10)}.png`;
      a.click();
      onToast?.('已生成高清分享截图 PNG，可直接发 X / B 站！', 'success');
    } catch (e) {
      onToast?.(`生成截图失败：${String(e)}`, 'warning');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Main hero card — crafted to look super crisp in direct screenshots too */}
      <div className="gemini-surface rounded-[28px] p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl"
              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
            >
              <Smartphone className="h-6 w-6" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-semibold tracking-tight" style={{ color: 'var(--text-primary)' }}>
                  死后自动刷抖音
                </h2>
                <span
                  className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10.5px] font-medium"
                  style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-secondary)' }}
                >
                  <Sparkles className="h-3 w-3" />
                  社区许愿 · @yngzgung4
                </span>
                <span
                  className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold"
                  style={{
                    backgroundColor: config.enabled ? 'var(--success-soft)' : 'var(--bg-card-subtle)',
                    color: config.enabled ? 'var(--success)' : 'var(--text-muted)',
                  }}
                >
                  <span
                    className="h-1.5 w-1.5 rounded-full"
                    style={{ backgroundColor: config.enabled ? 'var(--success)' : 'var(--text-muted)' }}
                  />
                  {config.enabled ? (runtime.sharedWithSummary ? '共享监听中' : '自动侦测中') : '已暂停'}
                </span>
              </div>
              <p className="mt-1 text-xs leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                白给不要内耗：零注入 OCR 侦测「你已被淘汰 / 观战 / 对局结算页」，缓冲倒计时结束后自动用默认浏览器打开抖音续命情绪价值。
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => updateDeathDouyinConfig({ enabled: !config.enabled })}
            className="inline-flex shrink-0 cursor-pointer items-center gap-2 rounded-2xl px-4 py-2.5 text-xs font-semibold shadow-sm transition-opacity hover:opacity-90"
            style={{
              backgroundColor: config.enabled ? 'var(--bg-card-subtle)' : 'var(--accent)',
              color: config.enabled ? 'var(--text-primary)' : 'var(--accent-fg)',
            }}
          >
            {config.enabled ? '关闭自动跳转' : '开启死后刷抖音'}
          </button>
        </div>

        {/* Waiting for match summary screenshot banner */}
        {runtime.waitingForSummary && runtime.countdownRemaining === null && (
          <div
            className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3"
            style={{
              borderColor: 'var(--border-strong)',
              backgroundColor: 'var(--bg-card-subtle)',
              color: 'var(--text-primary)',
            }}
          >
            <div className="text-xs font-medium">
              检测到「{runtime.pendingReason || '阵亡画面'}」· 正在等待结算页自动截图完成（最多等 12s，防抢前台漏图）
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void executeJumpNow()}
                className="cursor-pointer rounded-xl px-3 py-1.5 text-xs font-semibold"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                不等了，立即刷
              </button>
              <button
                type="button"
                onClick={cancelPendingJump}
                className="inline-flex cursor-pointer items-center gap-1 rounded-xl border px-3 py-1.5 text-xs font-medium"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-primary)' }}
              >
                <X className="h-3.5 w-3.5" />
                取消
              </button>
            </div>
          </div>
        )}

        {/* Countdown live banner */}
        {runtime.countdownRemaining !== null && (
          <div
            className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3"
            style={{
              borderColor: 'var(--accent)',
              backgroundColor: 'var(--accent-soft)',
              color: 'var(--accent-text)',
            }}
          >
            <div className="flex items-center gap-2.5 text-sm font-semibold">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-full font-mono text-base" style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}>
                {runtime.countdownRemaining}
              </span>
              <span>
                检测到「{runtime.pendingReason}」· 即将打开 {activePreset.shortName}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void executeJumpNow()}
                className="cursor-pointer rounded-xl px-3 py-1.5 text-xs font-semibold"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                现在就刷
              </button>
              <button
                type="button"
                onClick={cancelPendingJump}
                className="inline-flex cursor-pointer items-center gap-1 rounded-xl border px-3 py-1.5 text-xs font-medium"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-primary)' }}
              >
                <X className="h-3.5 w-3.5" />
                取消（看回放）
              </button>
            </div>
          </div>
        )}

        {/* Stats KPI strip — built for clean screenshots */}
        <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-2xl p-3.5" style={{ backgroundColor: 'var(--bg-card-subtle)' }}>
            <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>今日白给跳转</div>
            <div className="mt-1 font-mono text-2xl font-semibold tabular-nums" style={{ color: 'var(--text-primary)' }}>
              {config.stats.todayCount}
            </div>
            <div className="mt-0.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>次</div>
          </div>
          <div className="rounded-2xl p-3.5" style={{ backgroundColor: 'var(--bg-card-subtle)' }}>
            <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>预计摸鱼时长</div>
            <div className="mt-1 font-mono text-2xl font-semibold tabular-nums" style={{ color: 'var(--text-primary)' }}>
              {estMinutes}
            </div>
            <div className="mt-0.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>分钟（约 3 分/次）</div>
          </div>
          <div className="rounded-2xl p-3.5" style={{ backgroundColor: 'var(--bg-card-subtle)' }}>
            <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>累计跳转次数</div>
            <div className="mt-1 font-mono text-2xl font-semibold tabular-nums" style={{ color: 'var(--text-primary)' }}>
              {config.stats.totalCount}
            </div>
            <div className="mt-0.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>目标：{activePreset.shortName}</div>
          </div>
          <div className="rounded-2xl p-3.5" style={{ backgroundColor: 'var(--bg-card-subtle)' }}>
            <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>最近触发</div>
            <div className="mt-1 font-mono text-base font-semibold tabular-nums" style={{ color: 'var(--text-primary)' }}>
              {config.stats.lastTriggeredAt || '—'}
            </div>
            <div className="mt-0.5 truncate text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
              {config.stats.lastReason || '尚未触发'}
            </div>
          </div>
        </div>

        {/* Action bar */}
        <div className="mt-5 flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => triggerDeathJump('模拟白给测试', true)}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-2xl px-4 py-2 text-xs font-semibold shadow-sm transition-opacity hover:opacity-90"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
          >
            <Play className="h-3.5 w-3.5" />
            立即试一次（模拟阵亡）
          </button>
          <button
            type="button"
            onClick={() => void handleExportShareCard()}
            disabled={exporting}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-2xl border px-3.5 py-2 text-xs font-medium transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-60"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-primary)' }}
          >
            <Camera className="h-3.5 w-3.5" />
            {exporting ? '生成中…' : '保存分享截图 (PNG)'}
          </button>
          <button
            type="button"
            onClick={() => void bridge.openExternalUrl(targetUrl)}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-2xl border px-3.5 py-2 text-xs font-medium transition-colors hover:bg-[var(--bg-hover)]"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}
          >
            打开目标页
            <ExternalLink className="h-3 w-3" />
          </button>
          {config.stats.totalCount > 0 && (
            <button
              type="button"
              onClick={() => {
                resetDeathDouyinStats();
                onToast?.('已清零摸鱼统计', 'info');
              }}
              className="ml-auto inline-flex cursor-pointer items-center gap-1 rounded-xl px-2.5 py-1.5 text-[11px] transition-colors hover:bg-[var(--bg-hover)]"
              style={{ color: 'var(--text-muted)' }}
            >
              <RotateCcw className="h-3 w-3" />
              清零统计
            </button>
          )}
        </div>

        {/* Status line */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
          <span role="status">{runtime.statusText}</span>
          <span>{isWinDesktop ? 'Windows 桌面版 · 切到其它页面也会持续监听' : '当前为预览环境：倒计时与截图可用，自动 OCR 侦测仅在 Windows 版生效'}</span>
        </div>
      </div>

      {/* Rules panel */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="gemini-surface space-y-4 rounded-[28px] p-5">
          <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
            触发规则
          </h3>
          <div className="space-y-2 text-xs">
            <label className="flex cursor-pointer items-center gap-2.5 rounded-2xl p-2.5 transition-colors hover:bg-[var(--bg-hover)]" style={{ backgroundColor: 'var(--bg-card-subtle)' }}>
              <input
                type="checkbox"
                checked={config.triggerOnEliminated}
                onChange={(e) => updateDeathDouyinConfig({ triggerOnEliminated: e.target.checked })}
                className="h-4 w-4 accent-[var(--accent)]"
              />
              <div>
                <div className="font-medium" style={{ color: 'var(--text-primary)' }}>阵亡 / 小队淘汰 / 观战画面</div>
                <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>识别「你已被淘汰 / 小队已被淘汰 / ELIMINATED / 击杀回放 / 观战中」</div>
              </div>
            </label>
            <label className="flex cursor-pointer items-center gap-2.5 rounded-2xl p-2.5 transition-colors hover:bg-[var(--bg-hover)]" style={{ backgroundColor: 'var(--bg-card-subtle)' }}>
              <input
                type="checkbox"
                checked={config.triggerOnSummary}
                onChange={(e) => updateDeathDouyinConfig({ triggerOnSummary: e.target.checked })}
                className="h-4 w-4 accent-[var(--accent)]"
              />
              <div>
                <div className="font-medium" style={{ color: 'var(--text-primary)' }}>对局总结页（MATCH SUMMARY）</div>
                <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>整队出局回到伤害结算页时触发，可配合倒计时看清数据</div>
              </div>
            </label>
            <label className="flex cursor-pointer items-center gap-2.5 rounded-2xl p-2.5 transition-colors hover:bg-[var(--bg-hover)]" style={{ backgroundColor: 'var(--bg-card-subtle)' }}>
              <input
                type="checkbox"
                checked={config.waitForSummaryScreenshot}
                onChange={(e) => updateDeathDouyinConfig({ waitForSummaryScreenshot: e.target.checked })}
                className="h-4 w-4 accent-[var(--accent)]"
              />
              <div>
                <div className="font-medium" style={{ color: 'var(--text-primary)' }}>等待结算截图完成后再跳转（推荐）</div>
                <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>同时开启自动截图时，阵亡后先等结算页落盘再弹浏览器，最多等 12s 超时兜底</div>
              </div>
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div>
              <div className="mb-1.5 text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>缓冲倒计时（可取消看回放）</div>
              <div className="flex gap-1.5">
                {COUNTDOWN_OPTIONS.map((sec) => {
                  const active = config.countdownSec === sec;
                  return (
                    <button
                      key={sec}
                      type="button"
                      onClick={() => updateDeathDouyinConfig({ countdownSec: sec })}
                      className="cursor-pointer rounded-xl px-2.5 py-1 font-mono text-xs font-medium transition-colors"
                      style={{
                        backgroundColor: active ? 'var(--accent)' : 'var(--bg-card-subtle)',
                        color: active ? 'var(--accent-fg)' : 'var(--text-secondary)',
                      }}
                    >
                      {sec === 0 ? '秒开' : `${sec}s`}
                    </button>
                  );
                })}
              </div>
            </div>
            <div>
              <div className="mb-1.5 text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>冷却防连跳</div>
              <div className="flex gap-1.5">
                {COOLDOWN_OPTIONS.map((sec) => {
                  const active = config.cooldownSec === sec;
                  return (
                    <button
                      key={sec}
                      type="button"
                      onClick={() => updateDeathDouyinConfig({ cooldownSec: sec })}
                      className="cursor-pointer rounded-xl px-2.5 py-1 font-mono text-xs font-medium transition-colors"
                      style={{
                        backgroundColor: active ? 'var(--accent)' : 'var(--bg-card-subtle)',
                        color: active ? 'var(--accent-fg)' : 'var(--text-secondary)',
                      }}
                    >
                      {sec}s
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        <div className="gemini-surface space-y-4 rounded-[28px] p-5">
          <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
            跳转目的地
          </h3>
          <div className="flex flex-wrap gap-2">
            {DEATH_TARGET_PRESETS.map((preset) => {
              const active = config.presetId === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => updateDeathDouyinConfig({ presetId: preset.id })}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors"
                  style={{
                    borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                    backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-card-subtle)',
                    color: active ? 'var(--accent-text)' : 'var(--text-secondary)',
                  }}
                >
                  {active && <Check className="h-3 w-3" />}
                  {preset.label}
                </button>
              );
            })}
          </div>

          <div className="flex gap-2">
            <input
              type="url"
              value={customDraft}
              onChange={(e) => setCustomDraft(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleSaveCustomUrl()}
              placeholder="自定义网址（如 https://www.douyin.com/follow）"
              className="min-w-0 flex-1 rounded-xl border px-3 py-2 font-mono text-xs outline-none focus:border-[var(--accent)]"
              style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
            />
            <button
              type="button"
              onClick={handleSaveCustomUrl}
              className="shrink-0 cursor-pointer rounded-xl px-3.5 py-2 text-xs font-semibold"
              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
            >
              保存
            </button>
          </div>

          <div
            className="flex items-start gap-2 rounded-2xl p-3 text-[11px] leading-relaxed"
            style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-secondary)' }}
          >
            <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" style={{ color: 'var(--success)' }} />
            <span>
              完全零注入：仅复用 Windows 原生前台截屏 + WinRT OCR 文字识别（不读内存、不挂钩进程），跳转仅调用系统默认浏览器打开 <code className="font-mono">https://</code> 网页。与「战绩页 → 结算识别」共用同一 OCR 线程，互不抢热键。
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
