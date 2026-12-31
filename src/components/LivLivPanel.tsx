import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { faceDriver } from '../lib/avatar/livliv/driver';
import { readLivLiv } from '../lib/avatar/livliv/package';
import { Player } from '../lib/avatar/livliv/vendor/src/index';
import example from '../lib/avatar/livliv/drop.livliv?url&inline';
import type { FaceFrame } from '../lib/avatar/tracking/faceFrame';

const button = 'liquid-glass-btn inline-flex rounded-xl px-3 py-2 text-xs font-medium';
type Source = { archive: Blob; label: string; key: number };

function Preview({ source, latest }: { source: Source; latest: RefObject<FaceFrame | null> }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [status, setStatus] = useState('正在读取皮套…');

  useLayoutEffect(() => {
    const element = canvas.current!;
    const controller = new AbortController();
    const { signal } = controller;
    let player: Player | undefined;

    function release() {
      controller.abort();
      player?.dispose({ release: true });
      player = undefined;
    }

    async function start() {
      const files = await readLivLiv(source.archive, signal);
      signal.throwIfAborted();
      player = new Player(element, {
        autoplay: false, idle: false, followPointer: false, maxFrameRate: 30, maxPixelRatio: 2,
      });
      player.onContextLost = () => {
        release();
        setStatus('WebGL2 已中断，请重新选择皮套。');
      };
      player.use(faceDriver(latest));
      await player.load(files, { signal });
      signal.throwIfAborted();
      player.play();
      setStatus(source.label);
    }

    void start().catch(error => {
      if (signal.aborted) return;
      if (error?.code === 'no-webgl') element.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext();
      release();
      setStatus(error?.code === 'no-webgl' ? '当前环境无法启动 WebGL2。' : '皮套加载失败，请检查 LivLiv v4 文件和贴图。');
    });
    return release;
  }, [source, latest]);

  return <>
    <p role="status" className="break-all text-sm">{status}</p>
    <canvas ref={canvas} aria-label="LivLiv 皮套预览" className="mx-auto aspect-square w-full max-w-80" />
  </>;
}

export function LivLivPanel({
  latest,
  active = true,
  onActivate,
  onDeactivate,
}: {
  latest: RefObject<FaceFrame | null>;
  active?: boolean;
  onActivate?: () => void;
  onDeactivate?: () => void;
}) {
  const [source, setSource] = useState<Source | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const serial = useRef(0);

  useLayoutEffect(() => {
    if (!active) setSource(null);
  }, [active]);

  function select(archive: Blob, label: string) {
    onActivate?.();
    setSource({ archive, label, key: ++serial.current });
  }

  return <section className="gemini-surface form-groups rounded-[26px] p-5" data-livliv-panel data-livliv-active={active && !!source ? 'true' : 'false'}>
    <h2 className="type-title">LivLiv 皮套</h2>
    <p className="type-caption text-[var(--text-muted)]">
      导入本地 v4 .livliv 文件（最大 32 MiB），或选择手制几何测试皮套。打开上方的面捕后，预览会跟随表情和头部动作。
    </p>
    <div className="flex flex-wrap items-center gap-3">
      <button type="button" className={button} onClick={() => {
        const bytes = Uint8Array.from(atob(example.split(',')[1]), char => char.charCodeAt(0));
        select(new Blob([bytes]), '小水滴 · 手制几何测试皮套');
      }}>选择测试皮套</button>
      <button type="button" className={button} onClick={() => input.current?.click()}>导入 .livliv</button>
      <input ref={input} hidden type="file" accept=".livliv" onChange={event => {
        const file = event.currentTarget.files?.[0];
        if (file) select(file, file.name);
        event.currentTarget.value = '';
      }} />
      {active && source && <button type="button" className={button} onClick={() => {
        setSource(null);
        onDeactivate?.();
      }}>关闭预览</button>}
    </div>
    {active && source && <Preview key={source.key} source={source} latest={latest} />}
  </section>;
}
