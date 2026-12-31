import { useLayoutEffect, useRef, useState } from 'react';
import { FaceTracker, type TrackingState } from '../lib/avatar/tracking/faceTracker';
import { loadLocalModel, unavailableReason } from '../lib/avatar/tracking/mediapipe';
import type { FaceFrame } from '../lib/avatar/tracking/faceFrame';

const button = 'liquid-glass-btn inline-flex rounded-xl px-3 py-2 text-xs font-medium disabled:opacity-45';
const messages = {
  off: '摄像头已关闭',
  loading: '正在加载本地模型…',
  requesting: '正在请求摄像头权限…',
  running: '未检测到人脸，请正对摄像头',
  denied: '摄像头权限被拒绝',
  error: '面捕启动失败或已中断，请检查摄像头和本地模型',
};

export function FaceTrackingPanel({ onFrame }: { onFrame?: (frame: FaceFrame) => void }) {
  const [state, setState] = useState<TrackingState>('off');
  const [visible, setVisible] = useState(false);
  const [feedback, setFeedback] = useState('');
  const consumer = useRef(onFrame);
  useLayoutEffect(() => { consumer.current = onFrame; }, [onFrame]);
  const [tracker] = useState(() => new FaceTracker(loadLocalModel, setState, frame => {
    setVisible(frame.valid);
    consumer.current?.(frame);
  }));
  useLayoutEffect(() => () => tracker.stop(), [tracker]);
  const unavailable = unavailableReason();
  const active = state === 'loading' || state === 'requesting' || state === 'running';

  return <section className="gemini-surface form-groups rounded-[26px] p-5">
    <h2 className="type-title">本地面捕检测</h2>
    <p className="type-caption text-[var(--text-muted)]">仅在本机处理摄像头画面，不使用麦克风。面捕动作可驱动下方的 Mesh 和 LivLiv 预览。</p>
    <div className="flex flex-wrap items-center gap-3">
      <button type="button" className={button} disabled={!!unavailable} onClick={() => {
        setFeedback('');
        if (active) tracker.stop();
        else void tracker.start();
      }}>{active ? '停止面捕' : '打开摄像头'}</button>
      {state === 'running' && <button type="button" className={button} disabled={!visible}
        onClick={() => setFeedback(tracker.calibrate() ? '已校准' : '请睁眼、放松嘴部后重试')}>校准正脸</button>}
      <span className="text-xs" role="status">{unavailable || (visible ? feedback || '已检测到人脸' : messages[state])}</span>
    </div>
  </section>;
}
