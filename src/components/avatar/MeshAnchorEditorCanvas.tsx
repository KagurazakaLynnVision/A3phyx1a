import { useEffect, useRef, useState } from 'react';
import {
  buildEyePolygon,
  buildHeadSilhouetteOutline,
  type MeshAnchorDraft,
  type RgbaImage,
} from '../../lib/avatar/mesh';

export type EditorLayerView = 'anchors' | 'base' | 'hairmask' | 'eyes';

type DragHandle = 'eyeRight' | 'eyeLeft' | 'mouth' | 'head' | 'neck' | 'hairTop' | 'hairBottom';

interface Props {
  source: RgbaImage | null;
  basePreview: RgbaImage | null;
  hairmaskPreview: RgbaImage | null;
  eyeRects: Record<string, [number, number, number, number]>;
  draft: MeshAnchorDraft;
  layerView: EditorLayerView;
  onChangeDraft: (updater: (prev: MeshAnchorDraft) => MeshAnchorDraft) => void;
  onCommitDrag?: () => void;
}

const HANDLE_HIT_PX = 18;

function drawRgbaToCanvas(ctx: CanvasRenderingContext2D, img: RgbaImage) {
  const off = document.createElement('canvas');
  off.width = img.width;
  off.height = img.height;
  const octx = off.getContext('2d');
  if (!octx) return;
  const copy = new Uint8ClampedArray(img.data.length);
  copy.set(img.data);
  octx.putImageData(new ImageData(copy, img.width, img.height), 0, 0);
  ctx.drawImage(off, 0, 0);
}

export function MeshAnchorEditorCanvas({
  source,
  basePreview,
  hairmaskPreview,
  eyeRects,
  draft,
  layerView,
  onChangeDraft,
  onCommitDrag,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [activeHandle, setActiveHandle] = useState<DragHandle | null>(null);

  const width = source?.width ?? draft.imageWidth;
  const height = source?.height ?? draft.imageHeight;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, width, height);

    // Subtle checkerboard backdrop for transparent single images.
    const cell = Math.max(12, Math.round(Math.min(width, height) / 24));
    for (let y = 0; y < height; y += cell) {
      for (let x = 0; x < width; x += cell) {
        ctx.fillStyle = ((x / cell + y / cell) & 1) === 0 ? 'rgba(148,163,184,0.12)' : 'rgba(148,163,184,0.04)';
        ctx.fillRect(x, y, cell, cell);
      }
    }

    if (layerView === 'base' && basePreview) {
      drawRgbaToCanvas(ctx, basePreview);
    } else if (source) {
      drawRgbaToCanvas(ctx, source);
    }

    if (layerView === 'hairmask' && hairmaskPreview) {
      // Tint red hairmask pixels on top of source so coverage is immediately legible.
      const tint = new Uint8ClampedArray(hairmaskPreview.data.length);
      for (let i = 0; i < hairmaskPreview.data.length; i += 4) {
        const v = hairmaskPreview.data[i];
        if (v > 8) {
          tint[i] = 244;
          tint[i + 1] = 63;
          tint[i + 2] = 94;
          tint[i + 3] = Math.round(v * 0.55);
        }
      }
      drawRgbaToCanvas(ctx, { width: hairmaskPreview.width, height: hairmaskPreview.height, data: tint });
    }

    if (layerView === 'eyes') {
      const palette: Record<string, string> = {
        ball: '#38bdf8',
        lash: '#f43f5e',
        low: '#fbbf24',
        crease: '#a855f7',
      };
      ctx.save();
      ctx.lineWidth = Math.max(1.5, width / 260);
      ctx.font = `${Math.max(11, Math.round(width / 42))}px ui-monospace, monospace`;
      for (const [name, [rx, ry, rw, rh]] of Object.entries(eyeRects)) {
        const kind = name.split('_')[1] ?? 'ball';
        ctx.strokeStyle = palette[kind] ?? '#38bdf8';
        ctx.strokeRect(rx, ry, rw, rh);
        if (rw > 4 && rh > 4) {
          ctx.fillStyle = palette[kind] ?? '#38bdf8';
          ctx.fillText(name, rx + 2, Math.max(12, ry - 3));
        }
      }
      ctx.restore();
    }

    if (layerView === 'anchors' || layerView === 'hairmask') {
      ctx.save();
      const lineW = Math.max(1.5, width / 280);

      // Head silhouette outline (weightOutline)
      const silhouette = buildHeadSilhouetteOutline(draft.head, width, height);
      ctx.beginPath();
      silhouette.forEach(([px, py], i) => (i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
      ctx.closePath();
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.85)';
      ctx.lineWidth = lineW;
      ctx.setLineDash([6, 4]);
      ctx.stroke();

      // Neck weight band line
      ctx.beginPath();
      ctx.moveTo(Math.max(12, draft.head.cx - draft.head.rx * 1.1), draft.head.neckY);
      ctx.lineTo(Math.min(width - 12, draft.head.cx + draft.head.rx * 1.1), draft.head.neckY);
      ctx.strokeStyle = 'rgba(251, 191, 36, 0.9)';
      ctx.stroke();

      // Hair crown / bottom guides
      if (draft.hair.enabled) {
        ctx.strokeStyle = 'rgba(244, 63, 94, 0.72)';
        ctx.beginPath();
        ctx.moveTo(Math.max(12, draft.head.cx - draft.head.rx * draft.hair.widthScale), draft.hair.crownTopY);
        ctx.lineTo(Math.min(width - 12, draft.head.cx + draft.head.rx * draft.hair.widthScale), draft.hair.crownTopY);
        ctx.moveTo(Math.max(12, draft.head.cx - draft.head.rx * draft.hair.widthScale), draft.hair.bottomY);
        ctx.lineTo(Math.min(width - 12, draft.head.cx + draft.head.rx * draft.hair.widthScale), draft.hair.bottomY);
        ctx.stroke();
      }
      ctx.setLineDash([]);

      // Eye opening & ROI polygons
      for (const [eye, label] of [
        [draft.eyeRight, 'R(eye0)'],
        [draft.eyeLeft, 'L(eye1)'],
      ] as const) {
        const roi = buildEyePolygon(eye, draft.skinning.eyeRoiScaleX, draft.skinning.eyeRoiScaleY, width, height, 18);
        ctx.beginPath();
        roi.forEach(([px, py], i) => (i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
        ctx.closePath();
        ctx.strokeStyle = 'rgba(52, 211, 153, 0.55)';
        ctx.lineWidth = lineW * 0.9;
        ctx.stroke();

        const opening = buildEyePolygon(eye, 1, 1, width, height, 18);
        ctx.beginPath();
        opening.forEach(([px, py], i) => (i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
        ctx.closePath();
        ctx.strokeStyle = '#10b981';
        ctx.lineWidth = lineW * 1.25;
        ctx.stroke();

        ctx.fillStyle = '#10b981';
        ctx.font = `${Math.max(10, Math.round(width / 46))}px ui-monospace, monospace`;
        ctx.fillText(label, eye.cx - eye.rx, Math.max(12, eye.cy - eye.ry - 6));
      }

      // Mouth line
      const rad = (draft.mouth.angleDeg * Math.PI) / 180;
      const dx = Math.cos(rad) * draft.mouth.halfLen;
      const dy = Math.sin(rad) * draft.mouth.halfLen;
      const nx = -Math.sin(rad);
      const ny = Math.cos(rad);
      ctx.beginPath();
      ctx.moveTo(draft.mouth.cx - dx, draft.mouth.cy - dy);
      ctx.quadraticCurveTo(
        draft.mouth.cx + nx * draft.mouth.bow * 2,
        draft.mouth.cy + ny * draft.mouth.bow * 2,
        draft.mouth.cx + dx,
        draft.mouth.cy + dy,
      );
      ctx.strokeStyle = '#f43f5e';
      ctx.lineWidth = lineW * 1.4;
      ctx.stroke();

      // Interactive drag handles
      const handles: { id: DragHandle; x: number; y: number; color: string }[] = [
        { id: 'head', x: draft.head.cx, y: draft.head.cy, color: '#38bdf8' },
        { id: 'neck', x: draft.head.cx, y: draft.head.neckY, color: '#fbbf24' },
        { id: 'eyeRight', x: draft.eyeRight.cx, y: draft.eyeRight.cy, color: '#10b981' },
        { id: 'eyeLeft', x: draft.eyeLeft.cx, y: draft.eyeLeft.cy, color: '#10b981' },
        { id: 'mouth', x: draft.mouth.cx, y: draft.mouth.cy, color: '#f43f5e' },
      ];
      if (draft.hair.enabled) {
        handles.push(
          { id: 'hairTop', x: draft.head.cx, y: draft.hair.crownTopY, color: '#fb7185' },
          { id: 'hairBottom', x: draft.head.cx + draft.head.rx * 0.9, y: draft.hair.bottomY, color: '#fb7185' },
        );
      }
      const r = Math.max(5.5, width / 76);
      for (const h of handles) {
        ctx.beginPath();
        ctx.arc(h.x, h.y, activeHandle === h.id ? r * 1.35 : r, 0, Math.PI * 2);
        ctx.fillStyle = h.color;
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();
      }
      ctx.restore();
    }
  }, [source, basePreview, hairmaskPreview, eyeRects, draft, layerView, width, height, activeHandle]);

  function pointerToImage(clientX: number, clientY: number): [number, number] | null {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = ((clientX - rect.left) / rect.width) * width;
    const y = ((clientY - rect.top) / rect.height) * height;
    return [Math.max(0, Math.min(width - 1, x)), Math.max(0, Math.min(height - 1, y))];
  }

  function findHandle(x: number, y: number): DragHandle | null {
    const candidates: { id: DragHandle; x: number; y: number }[] = [
      { id: 'eyeRight', x: draft.eyeRight.cx, y: draft.eyeRight.cy },
      { id: 'eyeLeft', x: draft.eyeLeft.cx, y: draft.eyeLeft.cy },
      { id: 'mouth', x: draft.mouth.cx, y: draft.mouth.cy },
      { id: 'neck', x: draft.head.cx, y: draft.head.neckY },
      { id: 'head', x: draft.head.cx, y: draft.head.cy },
      ...(draft.hair.enabled
        ? [
            { id: 'hairTop' as const, x: draft.head.cx, y: draft.hair.crownTopY },
            { id: 'hairBottom' as const, x: draft.head.cx + draft.head.rx * 0.9, y: draft.hair.bottomY },
          ]
        : []),
    ];
    let best: DragHandle | null = null;
    let bestDist = HANDLE_HIT_PX * (width / 420);
    for (const c of candidates) {
      const d = Math.hypot(c.x - x, c.y - y);
      if (d < bestDist) {
        bestDist = d;
        best = c.id;
      }
    }
    return best;
  }

  function applyDrag(handle: DragHandle, x: number, y: number) {
    const rx = Math.round(x * 10) / 10;
    const ry = Math.round(y * 10) / 10;
    onChangeDraft(prev => {
      if (handle === 'eyeRight') return { ...prev, eyeRight: { ...prev.eyeRight, cx: rx, cy: ry } };
      if (handle === 'eyeLeft') return { ...prev, eyeLeft: { ...prev.eyeLeft, cx: rx, cy: ry } };
      if (handle === 'mouth') return { ...prev, mouth: { ...prev.mouth, cx: rx, cy: ry } };
      if (handle === 'head') return { ...prev, head: { ...prev.head, cx: rx, cy: ry } };
      if (handle === 'neck') return { ...prev, head: { ...prev.head, neckY: ry } };
      if (handle === 'hairTop') return { ...prev, hair: { ...prev.hair, crownTopY: ry } };
      return { ...prev, hair: { ...prev.hair, bottomY: ry } };
    });
  }

  return (
    <div className="relative flex aspect-square w-full max-w-full items-center justify-center overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)]">
      <canvas
        ref={canvasRef}
        data-mesh-editor-canvas
        className="h-full w-full touch-none object-contain cursor-crosshair"
        onPointerDown={e => {
          if (layerView !== 'anchors' && layerView !== 'hairmask') return;
          const pt = pointerToImage(e.clientX, e.clientY);
          if (!pt) return;
          const hit = findHandle(pt[0], pt[1]);
          if (!hit) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          setActiveHandle(hit);
          applyDrag(hit, pt[0], pt[1]);
        }}
        onPointerMove={e => {
          if (!activeHandle) return;
          const pt = pointerToImage(e.clientX, e.clientY);
          if (pt) applyDrag(activeHandle, pt[0], pt[1]);
        }}
        onPointerUp={e => {
          if (!activeHandle) return;
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            e.currentTarget.releasePointerCapture(e.pointerId);
          }
          setActiveHandle(null);
          onCommitDrag?.();
        }}
        onPointerCancel={() => {
          if (activeHandle) {
            setActiveHandle(null);
            onCommitDrag?.();
          }
        }}
      />
      <span className="pointer-events-none absolute top-2.5 left-3 rounded-lg bg-black/55 px-2 py-0.5 text-[11px] text-white backdrop-blur-sm">
        {layerView === 'anchors'
          ? '拖拽绿/红/蓝/黄圆点调整眼嘴与轮廓锚点'
          : layerView === 'base'
            ? 'built/base.png · 眼区皮肤自动补全预览'
            : layerView === 'hairmask'
              ? 'built/hairmask.png · 红通道发丝摆动区'
              : 'built/eye0~1 切层边界矩形'}
      </span>
    </div>
  );
}
