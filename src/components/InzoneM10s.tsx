import { GlassRange } from './liquid-glass/glass-slider';
import { useEffect, useId, useRef, useState } from 'react';
import { isTauri } from '../lib/tauriBridge';
import {
  inRange, loadHubPicture, monitorDdc, openInzoneHub, reconcileDraft, saveHubPicture,
  type HubPicture, type MonitorDraft, type MonitorRequest, type MonitorState,
} from '../lib/monitorDdc';
import './InzoneM10s.css';

const desktop = () => isTauri() && navigator.userAgent.includes('Windows');
const button = 'liquid-glass-btn rounded-xl px-3 py-2';
const names = { 16: '亮度', 18: '对比度' };

function PendingBackup({ name, current, original, decide }: {
  name: string; current: number; original: number; decide: (kind: 'keep' | 'discard') => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  return <>
    <p role="alert">上次操作中断或未确认。核对备份前，无法写入或还原{name}。</p>
    <button type="button" className={button} aria-haspopup="dialog" onClick={() => {
      const modal = dialog.current!;
      modal.returnValue = '';
      modal.showModal();
    }}>核对{name}备份</button>
    <dialog ref={dialog} aria-labelledby={id} aria-describedby={id + '-details'}
      className="m-auto max-w-md rounded-xl bg-zinc-900 p-5 text-white backdrop:bg-black/60"
      onClose={e => {
        const choice = e.currentTarget.returnValue;
        if (choice === 'keep' || choice === 'discard') decide(choice);
      }}>
      <h2 id={id}>确认{name}备份</h2>
      <p id={id + '-details'}>当前{name}为 {current}，无法确定上次写入是否生效。
        保留后可手动还原到 {original}。丢弃会永久删除此备份，下次写入时将重新备份当时的值。
        两种选择都不会改变显示器设置。</p>
      <form method="dialog" className="mt-4 flex flex-wrap gap-2">
        <button type="submit" className={button} value="cancel">取消</button>
        <button type="submit" className={button} value="keep">保留原值 {original}</button>
        <button type="submit" className={button} value="discard">丢弃备份 {original}</button>
      </form>
    </dialog>
  </>;
}

function Hardware() {
  const [state, setState] = useState<MonitorState>();
  const [draft, setDraft] = useState<MonitorDraft>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const probe = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);

  useEffect(() => {
    // A resolved backup removes the dialog trigger. Leave user-moved focus alone.
    if (!busy && returnFocus.current) {
      returnFocus.current = false;
      if (document.activeElement === document.body) probe.current?.focus();
    }
  }, [busy]);

  async function run(request: MonitorRequest) {
    if (busy) return;
    setBusy(true);
    setError('');
    returnFocus.current = request.kind === 'keep' || request.kind === 'discard';
    setMessage(request.kind === 'probe' ? '正在只读检测…' : returnFocus.current
      ? '正在核对设备并处理本机备份…' : '正在核对设备并写入，完成前请勿断开显示器…');
    try {
      const next = await monitorDdc(request);
      setState(next);
      setDraft(reconcileDraft(draft, state, next, request));
      if (request.kind === 'probe') {
        setMessage(next.controls.length
          ? '已匹配 SNY07EE · SDM27Q10S*10。仅显示已验证可读的连续控件。'
          : '已匹配设备，但未读到可用的亮度或对比度。请检查 DDC/CI 设置。');
      } else if (request.kind === 'keep' || request.kind === 'discard') {
        setMessage(names[request.code] + '备份已' + (request.kind === 'keep' ? '保留' : '丢弃') + '，未写入显示器。');
      } else {
        const action = request.kind === 'apply' ? '写入' : '还原';
        setMessage(names[request.code] + '已' + action + '并通过回读验证。');
      }
    } catch (e) {
      setState(undefined);
      setDraft({});
      setMessage('');
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  return <section aria-label="M10S 硬件控制">
    <h2>显示器硬件 · DDC/CI</h2>
    <p>仅限 Windows 桌面版。每项首次写入前会在本机备份原值。硬件设置退出后仍保留，请按需手动还原。</p>
    <button ref={probe} type="button" className={button} disabled={busy || !desktop()}
      onClick={() => void run({ kind: 'probe' })}>只读检测 M10S</button>
    <p role="status">{message}</p>
    {error && <p role="alert">{error}</p>}
    {state && !state.identified && <p>未读取到可靠的设备序列号，仅可查看当前值。</p>}
    {state?.controls.map(({ code, current, max, original, backupError, pending }) => {
      const value = draft[code] ?? current;
      const locked = busy || !state.identified || backupError;
      const change = { device: state.device, code, current, max };
      return <fieldset key={code} disabled={locked}>
        <legend>{names[code]} · 当前 {current} / {max}{original !== null && (pending ? ' · 待确认备份 ' : ' · 原值 ') + original}</legend>
        {backupError && <p role="alert">原值备份不可读、存在冲突或与当前范围不符，此项已锁定。</p>}
        {state.identified && !backupError && pending && original !== null &&
          <PendingBackup name={names[code]} current={current} original={original}
            decide={kind => void run({ kind, ...change, original })} />}
        {state.identified && !backupError && !pending && <>
            <label>
              <span>目标{names[code]}</span>
              <GlassRange min={0} max={max} step={1} value={value}
                onChange={e => setDraft({ ...draft, [code]: e.currentTarget.valueAsNumber })} />
              <output>{value}</output>
            </label>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="liquid-glass-btn-primary rounded-xl px-3 py-2"
                disabled={!inRange(value, max) || current === value}
                onClick={() => void run({ kind: 'apply', ...change, original, value })}>写入{names[code]} {value}</button>
              <button type="button" className={button} disabled={original === null || current === original}
                onClick={() => original !== null && void run({ kind: 'restore', ...change, original })}>还原{names[code]}</button>
            </div>
        </>}
      </fieldset>;
    })}
  </section>;
}

function HubFiles() {
  const [picture, setPicture] = useState<HubPicture>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function run(action: () => Promise<string>) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      setMessage(await action());
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError')) setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  return <section aria-label="INZONE Hub 文件">
    <h2>INZONE Hub · 画质 JSON</h2>
    <p>根据 Sony 支持文章 00356842，在 INZONE Hub 中选择 M10S，从画质设置导出 JSON。导入时请在 Hub 中选择导入功能，选取该文件并按提示确认。</p>
    <p>这里只校验 UTF-8 JSON 语法和大小（最多 1 MiB），另存时保留原始字节。文件格式未经验证，能否导入以 Hub 为准。不会转换模拟预设或写入显示器。</p>
    <label>
      选择 Hub 导出的文件
      <input type="file" accept=".json,application/json" disabled={busy} onChange={e => {
        const file = e.currentTarget.files?.[0];
        e.currentTarget.value = '';
        if (!file) return;
        setPicture(undefined);
        void run(async () => {
          setPicture(await loadHubPicture(file));
          return 'JSON 语法有效。';
        });
      }} />
    </label>
    {picture && <p><bdi>{picture.name}</bdi> · {picture.blob.size} 字节</p>}
    <div className="flex flex-wrap gap-2">
      <button type="button" className={button} disabled={busy || !picture}
        onClick={() => picture && void run(() => saveHubPicture(picture))}>另存 JSON 副本</button>
      <button type="button" className={button} disabled={busy || !desktop()}
        onClick={() => void run(async () => {
          await openInzoneHub();
          return '已请求启动 INZONE Hub，请在 Hub 内手动导入。';
        })}>打开 INZONE Hub</button>
    </div>
    <p role="status">{message}</p>
    {error && <p role="alert">{error}</p>}
  </section>;
}

export function InzoneM10s() {
  return <details className="inzone-m10s gemini-surface mt-4 rounded-3xl p-4 text-xs">
    <summary className="cursor-pointer font-semibold">Sony INZONE M10S · 硬件控制与 Hub 画质文件</summary>
    <p className="mt-2">与下方 GPU 调色模拟相互独立，选择预设或拖动滑杆不会写入显示器。</p>
    <div className="mt-3 grid items-start gap-4 lg:grid-cols-2">
      <Hardware />
      <HubFiles />
    </div>
  </details>;
}
