import { useEffect, useId, useState, type Ref } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  ShieldCheck,
} from 'lucide-react';
import { type AppSettings, bridge } from '../lib/tauriBridge';

const ALS_PORTAL_URL = 'https://portal.apexlegendsapi.com/';

interface AlsApiKeyGuideProps {
  settings: AppSettings;
  onSaveKey: (cleanKey: string) => void;
  onToast: (msg: string, tone?: 'success' | 'info' | 'warning') => void;
  compact?: boolean;
  saveLabel?: string;
  inputId?: string;
  inputRef?: Ref<HTMLInputElement>;
}

type TestState =
  | { status: 'idle' }
  | { status: 'testing' }
  | { status: 'ok'; detail: string }
  | { status: 'error'; detail: string };

const STEPS = [
  {
    num: '1',
    title: 'Discord 登录申请页',
    desc: '在 Chrome/Edge 打开 portal.apexlegendsapi.com，用 Discord 登录（官方仅支持 Discord 防滥用，无需绑卡）。',
  },
  {
    num: '2',
    title: '进入 My API Access 生成',
    desc: '填写简短用途（如 personal tracker）生成唯一 Key；若网页「复制」按钮没反应，直接双击选中整串按 Ctrl+C。',
  },
  {
    num: '3',
    title: '粘贴并验证连通',
    desc: '粘贴到下面点「保存并测试」，通过后即可查战绩、看实时轮换与自动追分。',
  },
];

const FAQ_ITEMS = [
  {
    q: '网页上点复制没反应 / 本软件里复制不了？',
    a: '网页端请用 Chrome/Edge 打开，显示明文后直接拖选按 Ctrl+C；本软件默认密码掩码屏蔽 Ctrl+C，请点右侧「眼睛」图标显示明文或点「复制」按钮。',
  },
  {
    q: '报错 401 / 403 / 无效 Key 怎么办？',
    a: '检查是否漏复制了首尾字符、混入了引号或空格；或在 portal.apexlegendsapi.com 的 My API Access 重新生成。',
  },
  {
    q: '报错 429 请求过于频繁？',
    a: '免费 Key 有频率上限（每人/项目限 1 个），等约 1 分钟再点查询，或把自动追分间隔调到 60 秒以上。',
  },
  {
    q: '有 Key 还是搜不到人 / 超时？',
    a: '别填 17 位 Steam64 ID，请改填 EA 昵称或点账号旁「打开 ALS 主页」查内部 UID。海外直连慢时可填 Worker 代理。',
  },
];

async function copyTextSafe(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

export function AlsApiKeyGuide({
  settings,
  onSaveKey,
  onToast,
  compact = false,
  saveLabel,
  inputId,
  inputRef,
}: AlsApiKeyGuideProps) {
  const generatedId = useId();
  const resolvedInputId = inputId ?? `als-api-key-${generatedId}`;
  const hintId = `${resolvedInputId}-hint`;
  const [draft, setDraft] = useState(settings.alsApiKey);
  const [showKey, setShowKey] = useState(false);
  const [showFaq, setShowFaq] = useState(false);
  const [testState, setTestState] = useState<TestState>({ status: 'idle' });

  useEffect(() => {
    setDraft(settings.alsApiKey);
  }, [settings.alsApiKey]);

  const cleanDraft = draft.trim().replace(/^['"]|['"]$/g, '').trim();
  const looksLikeSteam64 = /^7656119\d{10}$/.test(cleanDraft);
  const looksTooShort = cleanDraft.length > 0 && cleanDraft.length < 12;

  const handleCopy = async () => {
    if (!cleanDraft) {
      onToast('输入框为空，没有可复制的 Key', 'info');
      return;
    }
    const ok = await copyTextSafe(cleanDraft);
    onToast(
      ok ? '已复制 ALS API Key 到剪贴板' : '复制受限，请先点「眼睛」显示明文后手动 Ctrl+C',
      ok ? 'success' : 'warning',
    );
  };

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      const cleaned = text.trim().replace(/^['"]|['"]$/g, '').trim();
      if (!cleaned) {
        onToast('剪贴板里没有文字', 'info');
        return;
      }
      setDraft(cleaned);
      setTestState({ status: 'idle' });
      onToast('已粘贴剪贴板内容（已自动去除首尾空格/引号）', 'info');
    } catch {
      onToast('浏览器未授予剪贴板权限，请手动 Ctrl+V 粘贴', 'info');
    }
  };

  const handleVerifyAndSave = async () => {
    if (!cleanDraft) {
      onToast('请先粘贴从 portal.apexlegendsapi.com 免费获取的 API Key', 'warning');
      return;
    }
    if (looksLikeSteam64) {
      setTestState({ status: 'error', detail: '这看起来是 17 位 Steam64 ID，不是 ALS API Key，请前往官方申请页复制 Key。' });
      onToast('你粘贴的似乎是 Steam64 ID，不是 API Key', 'warning');
      return;
    }
    onSaveKey(cleanDraft);
    setTestState({ status: 'testing' });
    try {
      // Bypass custom/shared proxies so we directly verify the user's personal API Key.
      const res = await bridge.getMapAndServers({
        ...settings,
        alsApiKey: cleanDraft,
        workerUrl: '',
        sharedAlsProxyUrl: '',
      });
      if (res.live && !res.error) {
        const msg = `连通成功！已读取到实时地图（${res.maps[0]?.currentMap ?? '在线'}）`;
        setTestState({ status: 'ok', detail: msg });
        onToast('ALS API Key 验证通过，已保存', 'success');
      } else {
        const detail = res.error || 'Key 验证未通过，请检查 Key 是否正确或网络是否可达';
        setTestState({ status: 'error', detail });
        onToast('Key 已保存，但连通测试未通过（可展开下方常见报错自查）', 'warning');
      }
    } catch (err) {
      let detail = String(err);
      if (cleanDraft) {
        detail = detail.split(cleanDraft).join('[REDACTED]');
        const encodedDraft = encodeURIComponent(cleanDraft);
        if (encodedDraft && encodedDraft !== cleanDraft) {
          detail = detail.split(encodedDraft).join('[REDACTED]');
        }
      }
      setTestState({ status: 'error', detail });
      onToast('Key 已保存，但连通测试失败', 'warning');
    }
  };

  return (
    <div
      className="rounded-2xl border p-3.5 text-xs sm:p-4"
      style={{
        backgroundColor: 'var(--bg-card-subtle)',
        borderColor: 'var(--border-subtle)',
        color: 'var(--text-secondary)',
      }}
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <KeyRound className="h-4 w-4 shrink-0" style={{ color: 'var(--accent-text)' }} />
          <div className="font-semibold" style={{ color: 'var(--text-primary)' }}>
            {settings.alsApiKey.trim()
              ? 'ALS API Key 管理与连通测试'
              : '战绩查询需要 ALS API Key'}
          </div>
        </div>
        <button
          type="button"
          onClick={() => bridge.openExternalUrl(ALS_PORTAL_URL)}
          className="inline-flex cursor-pointer items-center gap-1 rounded-xl border px-2.5 py-1 text-[11px] font-medium transition-colors hover:bg-[var(--bg-hover)]"
          style={{
            borderColor: 'var(--border-subtle)',
            backgroundColor: 'var(--bg-card)',
            color: 'var(--accent-text)',
          }}
        >
          申请 Key
          <ExternalLink className="h-3 w-3" />
        </button>
      </div>

      {!compact && (
        <details className="mt-2">
          <summary className="cursor-pointer text-[var(--accent-text)]">如何获取并验证 Key？</summary>
          <ol className="reading-width mt-2 list-decimal space-y-2 pl-5">
            {STEPS.map(step => (
              <li key={step.num}>
                <strong>{step.title}</strong>
                <p className="mt-1 text-[var(--text-secondary)]">{step.desc}</p>
              </li>
            ))}
          </ol>
        </details>
      )}

      {/* Input row with persistent accessible label */}
      <div className="mt-3 space-y-1.5">
        <label
          htmlFor={resolvedInputId}
          className="block text-[11px] font-medium"
          style={{ color: 'var(--text-secondary)' }}
        >
          ALS API Key
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[220px] flex-1">
            <input
              id={resolvedInputId}
              ref={inputRef}
              type={showKey ? 'text' : 'password'}
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value);
                if (testState.status !== 'idle') setTestState({ status: 'idle' });
              }}
              onKeyDown={(e) => e.key === 'Enter' && void handleVerifyAndSave()}
              aria-describedby={looksLikeSteam64 || looksTooShort ? hintId : undefined}
              placeholder="粘贴从 portal.apexlegendsapi.com 复制的 Key"
              className="min-h-11 w-full rounded-xl border py-2 pl-3 pr-11 font-mono text-xs outline-none transition-colors focus:border-[var(--accent)]"
              style={{
                backgroundColor: 'var(--bg-input)',
                borderColor: looksLikeSteam64 ? 'var(--danger)' : 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            />
          <button
            type="button"
            onClick={() => setShowKey((v) => !v)}
            title={showKey ? '隐藏 Key' : '显示 Key（检查有无多粘空格/引号）'}
            aria-label={showKey ? '隐藏 Key' : '显示 Key'}
            className="absolute right-0 top-1/2 grid size-11 -translate-y-1/2 cursor-pointer place-items-center rounded-lg p-1 hover:bg-[var(--bg-hover)]"
            style={{ color: 'var(--text-muted)' }}
          >
            {showKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
          </button>
        </div>

        <button
          type="button"
          onClick={() => void handleCopy()}
          disabled={!cleanDraft}
          className="inline-flex cursor-pointer items-center gap-1 rounded-xl border px-3 py-2 text-xs font-medium transition-colors hover:bg-[var(--bg-hover)] disabled:cursor-not-allowed disabled:opacity-50"
          style={{
            borderColor: 'var(--border-subtle)',
            backgroundColor: 'var(--bg-card)',
            color: 'var(--text-secondary)',
          }}
        >
          <Copy className="h-3.5 w-3.5" />
          复制
        </button>

        <button
          type="button"
          onClick={() => void handlePaste()}
          className="inline-flex cursor-pointer items-center gap-1 rounded-xl border px-3 py-2 text-xs font-medium transition-colors hover:bg-[var(--bg-hover)]"
          style={{
            borderColor: 'var(--border-subtle)',
            backgroundColor: 'var(--bg-card)',
            color: 'var(--text-secondary)',
          }}
        >
          <ClipboardPaste className="h-3.5 w-3.5" />
          粘贴
        </button>

          <button
            type="button"
            disabled={testState.status === 'testing'}
            onClick={() => void handleVerifyAndSave()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-60"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
          >
            {testState.status === 'testing' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {testState.status === 'testing' ? '验证中…' : (saveLabel ?? '保存并测试连通')}
          </button>
        </div>
      </div>

      {/* Inline smart hints */}
      {looksLikeSteam64 && (
        <p id={hintId} className="mt-2 flex items-center gap-1.5 text-[11px]" style={{ color: 'var(--danger)' }}>
          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          检测到 17 位 Steam64 ID，这不是 API Key！请点右上角去官方页免费申请并复制 API Key。
        </p>
      )}
      {!looksLikeSteam64 && looksTooShort && (
        <p id={hintId} className="mt-2 text-[11px]" style={{ color: 'var(--warning)' }}>
          提示：这条字符串看起来偏短，确认是否完整复制了整串 API Key。
        </p>
      )}

      {/* Test result */}
      {testState.status === 'ok' && (
        <div
          className="mt-2 flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-[11px]"
          style={{
            borderColor: 'rgba(48,209,88,0.35)',
            backgroundColor: 'var(--success-soft)',
            color: 'var(--success)',
          }}
        >
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          {testState.detail}
        </div>
      )}
      {testState.status === 'error' && (
        <div
          className="mt-2 flex items-start gap-1.5 rounded-xl border px-2.5 py-1.5 text-[11px]"
          style={{
            borderColor: 'rgba(239,68,68,0.3)',
            backgroundColor: 'var(--danger-soft)',
            color: 'var(--danger)',
          }}
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{testState.detail}</span>
        </div>
      )}

      {/* Footer privacy + collapsible FAQ */}
      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
        <span className="inline-flex items-center gap-1">
          <ShieldCheck className="h-3 w-3 shrink-0" />
          仅保存在本机，不会上传到任何第三方服务器；ALS 网页端免 Key，但软件调接口必须自带免费 Key。
        </span>
        <button
          type="button"
          onClick={() => setShowFaq((v) => !v)}
          className="inline-flex cursor-pointer items-center gap-1 font-medium hover:underline"
          style={{ color: 'var(--text-secondary)' }}
        >
          常见报错自查
          {showFaq ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
        </button>
      </div>

      {showFaq && (
        <div
          className="mt-2.5 grid gap-2 rounded-xl border p-3 sm:grid-cols-2"
          style={{
            backgroundColor: 'var(--bg-card)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          {FAQ_ITEMS.map((item) => (
            <div key={item.q}>
              <div className="text-[11px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                {item.q}
              </div>
              <p className="mt-0.5 text-[10.5px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                {item.a}
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
