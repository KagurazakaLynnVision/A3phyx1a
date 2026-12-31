import { useMotionDisabled } from '../hooks/useMotionDisabled';
import { workshopMascot } from '../lib/workshopMascot';
import { GlassRange } from './liquid-glass/glass-slider';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Copy, Download, ExternalLink, Gamepad2, ImagePlus, Radio, Pause, Play, ChevronDown, Upload, X } from 'lucide-react';
import { avatarPrompt, frameNames, gamepadHtml, pngtuberHtml } from '../lib/pngtuber';
import { browserInput, ObsWebSocket } from '../lib/obsWebSocket';
import { bridge } from '../lib/tauriBridge';
import { FaceTrackingPanel } from './FaceTrackingPanel';
import { MeshAvatarStudioPanel } from './avatar/MeshAvatarStudioPanel';
import { LivLivPanel } from './LivLivPanel';
import { Live2DWorkbenchPanel } from './avatar/Live2DWorkbenchPanel';
import type { FaceFrame } from '../lib/avatar/tracking/faceFrame';

type Props = { onToast?: (msg: string, tone?: 'success' | 'info' | 'warning') => void };
const panel = 'gemini-surface form-groups rounded-[26px] p-5';
const title = 'flex items-center gap-2 type-title';
const button = 'liquid-glass-btn inline-flex items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-medium disabled:opacity-45';
const primary = button.replace('glass-btn', 'glass-btn-primary') + ' primary-action';
const field = 'liquid-glass-input block mt-1 min-w-0 w-full rounded-xl px-3 py-2 text-sm';
const hint = 'type-caption reading-width text-[var(--text-muted)]';
const guides = [
  ['键鼠按键显示 · OBS 插件', 'univrsal/input-overlay', '/releases'],
  ['键鼠布局 · Windows', 'Zergatul/Zergatul.Obs.InputOverlay', ''],
  ['键鼠叠加层', 'm51v5/overlay-input', ''],
  ['摄像头眼动追踪 · 开发参考', 'ck-zhang/eyetrax', ''],
];

function AvatarPreview({ images, sensitivity, bounce }: { images: string[]; sensitivity: number; bounce: number }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [playing, setPlaying] = useState(true);
  const reduced = useMotionDisabled();
  const active = playing && !reduced;
  // srcDoc stays stable while dragging, even for four large embedded PNGs.
  const html = useMemo(() => active ? pngtuberHtml(images, 65, 45, true) : '', [images, active]);
  function sync() {
    frame.current?.contentWindow?.postMessage({ type: 'avatar-settings', sensitivity, bounce }, '*');
  }
  useEffect(sync, [sensitivity, bounce]);
  return <div className="relative flex min-h-64 flex-col items-center justify-center overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)]">
    <span className="absolute top-3 left-4 text-xs text-[var(--text-secondary)]">{images === workshopMascot() ? '小水怪示例' : '我的形象'}</span>
    {active ? <iframe ref={frame} title="模拟说话预览" sandbox="allow-scripts" srcDoc={html} onLoad={sync}
      className="pointer-events-none mt-8 size-52 max-w-full border-0"/> : <img src={images[0]} alt="静态预览" className="mt-8 h-52 w-full object-contain"/>}
    <button className={button + ' my-3'} disabled={reduced} onClick={() => setPlaying(!playing)}>
      {active ? <Pause size={13}/> : <Play size={13}/>}{reduced ? '已关闭动效' : active ? '暂停模拟说话' : '模拟说话'}
    </button>
  </div>;
}

async function readFrame(file: File) {
  if (!['image/png','image/jpeg','image/webp'].includes(file.type) || file.size > 7 * 1024 * 1024) {
    throw new Error('请使用 7 MB 以内的 PNG、JPEG 或 WebP');
  }
  const src = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('图片读取失败'));
    reader.readAsDataURL(file);
  });
  const img = new Image();
  img.src = src;
  await img.decode();
  return src;
}

export function StreamWorkshopCard({ onToast }: Props) {
  const [frames, setFrames] = useState(['','','','']);
  const [sensitivity, setSensitivity] = useState(65);
  const [bounce, setBounce] = useState(45);
  const [path, setPath] = useState('');
  const [reading, setReading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [instructions, setInstructions] = useState<'avatar' | 'gamepad' | ''>('');
  const [avatarMode, setAvatarMode] = useState<'none' | 'mesh' | 'livliv'>('none');
  const faceFrameRef = useRef<FaceFrame | null>(null);
  const sample = !frames[0];
  const images = sample ? workshopMascot() : frames;

  async function upload(files: File[], index: number, replaceAll = false) {
    if (!files.length) return;
    if (files.length > 4 - index) return onToast?.('最多上传四帧', 'warning');
    setReading(true);
    try {
      const images = await Promise.all(files.map(readFrame));
      setFrames(prev => {
        const next = replaceAll ? ['', '', '', ''] : [...prev];
        next.splice(index, images.length, ...images);
        return next;
      });
    } catch (err) { onToast?.(String(err), 'warning'); }
    finally { setReading(false); }
  }

  async function save(kind: 'avatar' | 'gamepad') {
    setExporting(true);
    try {
      const html = kind === 'avatar' ? pngtuberHtml(images, sensitivity, bounce) : gamepadHtml();
      const file = await bridge.exportOverlay(kind, html);
      if (kind === 'avatar') setPath(file);
      setInstructions(kind);
      onToast?.(file ? `已导出到 ${file}` : '已请求下载，请在 OBS 添加本地文件', 'success');
    } catch (err) { onToast?.(String(err), 'warning'); }
    finally { setExporting(false); }
  }

  async function copy(value: string) {
    try { await navigator.clipboard.writeText(value); onToast?.('已复制', 'success'); }
    catch { onToast?.('无法写入剪贴板，请检查权限', 'warning'); }
  }

  return <div className="form-groups type-body">
    <section className={panel}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className={title}><ImagePlus size={19}/>会说话的头像</h2>
        <span className="type-caption reading-width text-[var(--text-primary)]">预览使用模拟声音，不打开麦克风</span>
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(240px,2fr)_3fr]">
        <AvatarPreview images={images} sensitivity={sensitivity} bounce={bounce}/>
        <div className="flex min-w-0 flex-col justify-center gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <label className={button + ' cursor-pointer focus-within:ring-2'}>
              <Upload size={15}/>{reading ? '读取中…' : sample ? '上传我的头像' : '更换头像'}
              <input type="file" className="sr-only" multiple accept="image/png,image/jpeg,image/webp" disabled={reading || exporting}
                onChange={e => { void upload(Array.from(e.target.files ?? []), 0, true); e.target.value = ''; }}/>
            </label>
            {sample ? <span className={hint}>一张透明 PNG 就能跟着声音跳动</span> :
              <button className="text-xs text-[var(--accent-text)]" disabled={reading} onClick={() => setFrames(['','','',''])}>恢复示例</button>}
          </div>
          <details className="text-xs">
            <summary className="cursor-pointer text-[var(--text-secondary)]">添加张嘴和眨眼表情（可选）</summary>
            <p className={hint + ' my-2'}>先上传静止图，再按顺序补图。也可以在上方一次选好四张同尺寸图片。</p>
            <div className="grid grid-cols-4 gap-2">
              {['静止', '说话', '眨眼', '说话时眨眼'].map((name, i) => <div key={name} className="relative">
                <label className="flex cursor-pointer flex-col items-center gap-1 rounded-xl bg-[var(--bg-card-subtle)] p-2 focus-within:ring-2">
                  {images[i] ? <img alt="" className="h-10 w-14 object-contain" src={images[i]}/> : <ImagePlus className="h-10 opacity-50" size={20}/>}
                  {name}
                  <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" aria-label={frameNames[i]}
                    disabled={reading || exporting || (sample && i > 0)} onChange={e => { void upload(Array.from(e.target.files ?? []), i); e.target.value = ''; }}/>
                </label>
                {i > 0 && frames[i] && <button aria-label={`清除${name}`} className="absolute top-0 right-0 p-1" disabled={reading}
                  onClick={() => setFrames(prev => prev.map((f,j) => i === j ? '' : f))}><X size={12}/></button>}
              </div>)}
            </div>
            <button className="mt-3 inline-flex items-center gap-1 text-[var(--accent-text)]" onClick={() => copy(avatarPrompt)}><Copy size={13}/>复制四张表情图的生成提示词</button>
          </details>
          <div className="grid gap-5 sm:grid-cols-2">
            <label className="text-xs">麦克风灵敏度 <span className="float-right">{sensitivity}</span>
              <GlassRange aria-label="麦克风灵敏度" value={sensitivity} onChange={e => setSensitivity(e.target.valueAsNumber)}/></label>
            <label className="text-xs">弹跳幅度 <span className="float-right">{bounce}%</span>
              <GlassRange aria-label="弹跳幅度" value={bounce} onChange={e => setBounce(e.target.valueAsNumber)}/></label>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <button className={primary} disabled={reading || exporting} onClick={() => save('avatar')}><Download size={15}/>导出{sample ? '示例' : '头像'}给 OBS</button>
            <button className="text-xs text-[var(--accent-text)]" aria-expanded={instructions === 'avatar'}
              onClick={() => setInstructions(instructions === 'avatar' ? '' : 'avatar')}>怎么放进直播画面？</button>
          </div>
          {instructions === 'avatar' && <div className={hint} role="status">
            <p>在 OBS 的「来源」点 ＋ → 浏览器 → 勾选「本地文件」，选择导出的 HTML，宽高都填 800。</p>
            <p>授权麦克风后才会跟随人声，声音仅在本地处理。调整后需重新导出并替换文件。</p>
          </div>}
        </div>
      </div>
    </section>

    <FaceTrackingPanel onFrame={frame => { faceFrameRef.current = frame; }} />

    <section className={panel} data-avatar-mode-switcher>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className={title}>实时皮套渲染模式</h2>
        <span className={hint} role="status" data-avatar-mode-status>
          {avatarMode === 'mesh'
            ? '当前运行：Mesh 网格皮套（LivLiv 已释放）'
            : avatarMode === 'livliv'
              ? '当前运行：LivLiv 皮套（Mesh 已释放）'
              : '当前仅保留原 PNG 头像（WebGL2 实时皮套未启动）'}
        </span>
      </div>
      <p className={hint}>同一时刻最多运行一个 WebGL2 皮套渲染器，切换或关闭时自动释放前一个预览的 GPU 与动画循环。</p>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="实时皮套模式切换">
        {(
          [
            ['none', '仅原 PNG（关闭实时皮套）'],
            ['mesh', 'Mesh 网格皮套'],
            ['livliv', 'LivLiv 皮套'],
          ] as const
        ).map(([mode, label]) => (
          <button
            key={mode}
            type="button"
            data-avatar-mode={mode}
            aria-pressed={avatarMode === mode}
            className={avatarMode === mode ? primary : button}
            onClick={() => setAvatarMode(mode)}
          >
            {label}
          </button>
        ))}
      </div>
    </section>

    <MeshAvatarStudioPanel
      faceFrameRef={faceFrameRef}
      onToast={onToast}
      active={avatarMode === 'mesh'}
      onActivate={() => setAvatarMode('mesh')}
      onDeactivate={() => setAvatarMode('none')}
    />
    <LivLivPanel
      latest={faceFrameRef}
      active={avatarMode === 'livliv'}
      onActivate={() => setAvatarMode('livliv')}
      onDeactivate={() => setAvatarMode('none')}
    />
    <Live2DWorkbenchPanel faceFrameRef={faceFrameRef} onToast={onToast} />

    <details className={panel}>
      <summary className={title + ' cursor-pointer'}><Gamepad2 size={19}/>在画面中显示手柄按键 <ChevronDown size={16} className="ml-auto"/></summary>
      <p className={hint}>连接手柄后按任意键激活。OBS 浏览器需要支持手柄输入。</p>
      <button className={button} disabled={exporting} onClick={() => save('gamepad')}><Download size={15}/>导出手柄给 OBS</button>
      {instructions === 'gamepad' && <p className={hint}>OBS → 来源 → ＋ → 浏览器，勾选「本地文件」，选手柄 HTML，宽 800、高 420。</p>}
    </details>
    <details className={panel}>
      <summary className={title + ' cursor-pointer'}><Radio size={19}/>连接 OBS 并切换场景 <ChevronDown size={16} className="ml-auto"/></summary>
      <ObsConsole path={path} setPath={setPath} onToast={onToast}/>
    </details>
    <details className={panel}>
      <summary className={title + ' cursor-pointer'}>键鼠和眼动工具 <span className={hint}>第三方项目</span><ChevronDown size={16} className="ml-auto"/></summary>
      <p className={hint}>以下项目需自行安装。使用前请确认游戏反作弊和赛事规则。</p>
      {guides.map(([label, repo, suffix]) => {
        const link = 'https://github.com/' + repo + suffix;
        return <div className="flex items-center justify-between gap-2 text-xs" key={repo}>
          <a className="flex flex-wrap items-center gap-2 text-[var(--accent-text)]" href={link} target="_blank" rel="noreferrer"
            onClick={e => { e.preventDefault(); bridge.openExternalUrl(link).catch(err => onToast?.(String(err), 'warning')); }}>
            {label} <ExternalLink size={12}/><span className={hint}>{repo}</span></a>
          <button aria-label={`复制 ${repo} 链接`} className={button} onClick={() => copy(link)}><Copy size={14}/></button>
        </div>;
      })}
    </details>
  </div>;
}

function ObsConsole({ path, setPath, onToast }: Props & { path: string; setPath: (value: string) => void }) {
  const [host, setHost] = useState('127.0.0.1');
  const [port, setPort] = useState('4455');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('PNGTuber');
  const [connecting, setConnecting] = useState(false);
  const [version, setVersion] = useState('');
  const [scenes, setScenes] = useState<string[]>([]);
  const [current, setCurrent] = useState('');
  const [stream, setStream] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const socket = useRef<ObsWebSocket | null>(null);

  function disconnect(reason = '') {
    const client = socket.current;
    socket.current = null;
    client?.close();
    setConnecting(false);
    setVersion('');
    setScenes([]);
    setCurrent('');
    setStream('');
    setError(reason);
  }

  useEffect(() => () => {
    const client = socket.current;
    socket.current = null;
    client?.close();
  }, []);

  async function refresh(client: ObsWebSocket) {
    const [list, output] = await Promise.all([client.request('GetSceneList'), client.request('GetStreamStatus')]);
    if (client !== socket.current) return;
    setScenes(list.scenes.map(s => s.sceneName));
    setCurrent(list.currentProgramSceneName);
    setStream(output.outputReconnecting ? '重连中' : output.outputActive ? '正在推流' : '未推流');
  }

  async function connect() {
    const client = new ObsWebSocket();
    socket.current = client;
    setError('');
    setConnecting(true);
    setPassword('');
    try {
      await client.connect(host, Number(port), password, reason => {
        if (socket.current === client) disconnect(reason);
      });
      const info = await client.request('GetVersion');
      await refresh(client);
      if (socket.current === client) {
        setVersion(info.obsVersion);
        setConnecting(false);
      }
    } catch (err) {
      if (socket.current === client) disconnect(String(err));
    }
  }

  async function run(action: (client: ObsWebSocket) => Promise<void>) {
    const client = socket.current;
    if (!client) return;
    setBusy(true);
    setError('');
    try { await action(client); await refresh(client); }
    catch (err) { if (socket.current === client) setError(String(err)); }
    finally { setBusy(false); }
  }

  useEffect(() => {
    if (!version || busy) return;
    const timer = window.setInterval(() => {
      const client = socket.current;
      if (client) refresh(client).catch(err => { if (socket.current === client) setError(String(err)); });
    }, 5000);
    return () => window.clearInterval(timer);
  }, [version, busy]);

  return <section className="form-groups">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className={title}><Radio size={20}/>OBS 控台</h2>
      <span className="text-xs font-semibold" role="status">{version ? `已连接 OBS ${version} · ${stream}` : connecting ? '连接中…' : '未连接'}</span>
    </div>
    <p className={`${hint} type-hint`}>在 OBS 的「工具 → WebSocket 服务器设置」启用 v5 服务。仅在本机或可信网络使用，密码不保存。添加来源时请填写 OBS 所在电脑的本地路径，移动文件会使来源失效。</p>
    <div className="grid items-end gap-2 sm:grid-cols-[1.1fr_0.6fr_1fr_auto]">
      <label className={hint}>主机<input className={field} value={host} disabled={!!version || connecting} onChange={e => setHost(e.target.value)}/></label>
      <label className={hint}>端口<input className={field} type="number" value={port} disabled={!!version || connecting} onChange={e => setPort(e.target.value)}/></label>
      <label className={hint}>密码<input className={field} type="password" autoComplete="off" value={password} disabled={!!version || connecting} onChange={e => setPassword(e.target.value)}/></label>
      <button className={primary} onClick={() => version || connecting ? disconnect() : connect()}>{version || connecting ? '断开' : '连接 OBS'}</button>
    </div>
    {!!version && <div className="flex flex-wrap items-center gap-2">
      <span className={hint}>点击切换直播场景</span>
      {scenes.map(sceneName => <button className={button} key={sceneName} aria-pressed={current === sceneName}
        disabled={busy || current === sceneName} onClick={() => run(client => client.request('SetCurrentProgramScene', { sceneName }))}>
        {sceneName}{current === sceneName && ' · 当前'}</button>)}
    </div>}
    <div className="grid items-end gap-2 sm:grid-cols-[1fr_2fr_auto]">
      <label className={hint}>来源名称<input className={field} value={name} onChange={e => setName(e.target.value)}/></label>
      <label className={hint}>头像 HTML 路径<input className={field} placeholder="桌面端导出后自动填入" value={path} onChange={e => setPath(e.target.value)}/></label>
      <button className={button} disabled={!version || !path || busy || !name.trim()} onClick={() => run(async client => {
        const list = await client.request('GetSceneList');
        const scene = list.currentProgramSceneName;
        await client.request('CreateInput', browserInput(scene, name, path));
        onToast?.(`已将 ${name} 加入场景「${scene}」`, 'success');
      })}>加入当前场景</button>
    </div>
    {error && <p className="break-words text-xs text-[var(--warning)]" role="alert">{error}</p>}
  </section>;
}
