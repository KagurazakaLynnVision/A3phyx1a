import { GlassRange } from './liquid-glass/glass-slider';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Copy, Download, ExternalLink, Gamepad2, ImagePlus, Radio } from 'lucide-react';
import { avatarPrompt, frameNames, gamepadHtml, pngtuberHtml } from '../lib/pngtuber';
import { browserInput, ObsWebSocket } from '../lib/obsWebSocket';
import { bridge } from '../lib/tauriBridge';

type Props = { onToast?: (msg: string, tone?: 'success' | 'info' | 'warning') => void };
const panel = 'gemini-surface form-groups rounded-[26px] p-5';
const title = 'flex items-center gap-2 type-title';
const button = 'liquid-glass-btn inline-flex items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-medium disabled:opacity-45';
const primary = button.replace('glass-btn', 'glass-btn-primary');
const field = 'liquid-glass-input block mt-1 min-w-0 w-full rounded-xl px-3 py-2 text-sm';
const hint = 'type-caption reading-width text-[var(--text-muted)]';
const guides = [
  ['Zergatul/Zergatul.Obs.InputOverlay', 'MIT', ''],
  ['m51v5/overlay-input', 'MIT', ''],
  ['univrsal/input-overlay', 'GPL-3.0 · 仅下载引导，不内置、不复制代码', '/releases'],
  ['ck-zhang/eyetrax', 'MIT · 摄像头眼动参考', ''],
];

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
  const preview = useMemo(() => frames[0] ? pngtuberHtml(frames, sensitivity, bounce, true) : '', [frames, sensitivity, bounce]);

  async function upload(files: File[], index: number) {
    if (!files.length) return;
    if (files.length > 4 - index) return onToast?.('最多上传四帧', 'warning');
    setReading(true);
    try {
      const images = await Promise.all(files.map(readFrame));
      setFrames(prev => {
        const next = [...prev];
        next.splice(index, images.length, ...images);
        return next;
      });
    } catch (err) { onToast?.(String(err), 'warning'); }
    finally { setReading(false); }
  }

  async function save(kind: 'avatar' | 'gamepad') {
    setExporting(true);
    try {
      const html = kind === 'avatar' ? pngtuberHtml(frames, sensitivity, bounce) : gamepadHtml();
      const file = await bridge.exportOverlay(kind, html);
      if (kind === 'avatar') setPath(file);
      onToast?.(file ? `已导出到 ${file}` : '已请求下载 HTML，请在 OBS 控台填写本地路径', 'success');
    } catch (err) { onToast?.(String(err), 'warning'); }
    finally { setExporting(false); }
  }

  async function copy(value: string) {
    try { await navigator.clipboard.writeText(value); onToast?.('已复制', 'success'); }
    catch { onToast?.('无法写入剪贴板，请检查权限', 'warning'); }
  }

  return <div className="form-groups type-body">
    <section className={panel}>
      <h2 className={title}><ImagePlus size={19}/>PNGTuber 皮套</h2>
      <div className="grid items-stretch gap-5 lg:grid-cols-[minmax(220px,1fr)_2fr]">
        <div className="liquid-glass-segment grid min-h-52 place-items-center overflow-hidden rounded-2xl">
          {preview ? <iframe title="皮套模拟说话预览" sandbox="allow-scripts" srcDoc={preview}
            className="h-60 w-full border-0"/> : <div className="space-y-2 text-center text-[var(--text-muted)]">
            <ImagePlus className="mx-auto" size={30}/><p>上传第一帧预览动作</p></div>}
        </div>
        <div className="form-groups">
          <p className={hint}>第一格可按顺序多选。单图随声音弹跳并持续呼吸，补齐帧后可张嘴、眨眼。预览模拟说话，不开启麦克风。</p>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {frameNames.map((name, i) => <div key={name} className="relative">
              <label className="liquid-glass-input flex cursor-pointer flex-col items-center gap-2 rounded-xl px-1 py-3 text-xs focus-within:ring-2">
                {frames[i] ? <img alt="" className="h-10 w-14 object-contain" src={frames[i]}/> : <ImagePlus className="h-10 opacity-50" size={21}/>}
                {name}
                <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" multiple={i === 0}
                  disabled={reading} onChange={e => { upload(Array.from(e.target.files ?? []), i); e.target.value = ''; }}/>
              </label>
              {frames[i] && <button aria-label={`清除${name}`} className="absolute right-1 top-0 px-1" disabled={reading}
                onClick={() => setFrames(prev => prev.map((f,j) => i === j ? '' : f))}>×</button>}
            </div>)}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-xs">麦克风灵敏度 · {sensitivity}
              <GlassRange value={sensitivity} onChange={e => setSensitivity(+e.target.value)}/></label>
            <label className="flex flex-col gap-1 text-xs">弹跳幅度 · {bounce}%
              <GlassRange value={bounce} onChange={e => setBounce(+e.target.value)}/></label>
          </div>
          <div className="flex flex-wrap gap-2">
            <button className={primary} disabled={!frames[0] || reading || exporting} onClick={() => save('avatar')}><Download size={15}/>导出皮套 HTML</button>
            <button className={button} onClick={() => copy(avatarPrompt)}><Copy size={14}/>复制 AI 四帧提示词</button>
          </div>
        </div>
      </div>
      <p className={hint}>导出的透明浏览器源在本地计算麦克风 RMS，不上传声音。OBS 浏览器若未授予麦克风权限，仍会呼吸和眨眼。修改参数后请重新导出。</p>
    </section>

    <section className={panel}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className={title}><Gamepad2 size={20}/>手柄、键鼠与眼动</h2>
        <button className={button} disabled={exporting} onClick={() => save('gamepad')}><Download size={15}/>导出手柄 HTML</button>
      </div>
      <p className={`${hint} type-hint`}>将手柄 HTML 添加为 800 × 420 的 OBS 本地浏览器源，按键激活。仅使用浏览器 Gamepad API，需运行环境支持。键鼠仅提供外部指引，不安装全局钩子。使用第三方工具前请自查 EAC 与赛事规则。</p>
      <div className="grid gap-2 lg:grid-cols-2">
        {guides.map(([repo, license, suffix]) => {
          const link = 'https://github.com/' + repo + suffix;
          return <div className="flex items-center justify-between gap-2 py-2" key={repo}>
            <div className="min-w-0 space-y-1">
              <a className="break-all text-xs font-semibold text-[var(--accent-text)]" href={link} target="_blank" rel="noreferrer"
                onClick={e => { e.preventDefault(); bridge.openExternalUrl(link).catch(err => onToast?.(String(err), 'warning')); }}>
                {repo} <ExternalLink size={12} className="inline"/></a>
              <p className={hint}>{license}</p>
            </div>
            <button aria-label={`复制 ${repo} 链接`} className={button} onClick={() => copy(link)}><Copy size={14}/></button>
          </div>;
        })}
      </div>
      <p className={hint}>眼动仅作指引。网页端可用 MediaPipe 提取眼部关键点，需要摄像头和一次性屏幕标定。本版不接入摄像头。</p>
    </section>
    <ObsConsole path={path} setPath={setPath} onToast={onToast}/>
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

  return <section className={panel}>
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
      <label className={hint}>皮套 HTML 路径<input className={field} placeholder="桌面端导出后自动填入" value={path} onChange={e => setPath(e.target.value)}/></label>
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
