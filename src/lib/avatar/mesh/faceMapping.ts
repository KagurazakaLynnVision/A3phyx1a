import type { FaceFrame } from '../tracking/faceFrame';
import { PARAMS } from './runtime/src/index';

export interface MeshFaceMapOptions {
  /** Selfie mirror mode (default true): flips horizontal yaw/roll/gaze and swaps left/right eyes. */
  mirror?: boolean;
  /** Motion sensitivity multiplier (default 1, clamped 0.25..2). */
  gain?: number;
  /** Mouth opening amplification (default 1.15, clamped 0.4..2.2). */
  mouthGain?: number;
}

const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, Number.isFinite(value) ? value : min));

const PARAM_RANGES = new Map<string, readonly [number, number]>(
  PARAMS.map(param => [param.id, [param.min, param.max] as const]),
);
PARAM_RANGES.set('eyeSmileL', [0, 1]);

export function clampMeshParameters(parameters: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(parameters)) {
    const range = PARAM_RANGES.get(key);
    out[key] = range ? clamp(value, range[0], range[1]) : (Number.isFinite(value) ? value : 0);
  }
  return out;
}

export const MESH_NEUTRAL_PARAMETERS: Readonly<Record<string, number>> = Object.freeze({
  angleX: 0,
  angleY: 0,
  angleZ: 0,
  bodyAngleX: 0,
  bodyAngleZ: 0,
  eyeROpen: 1,
  eyeLOpen: 1,
  eyeSmile: 0,
  eyeSmileL: 0,
  gazeX: 0,
  gazeY: 0,
  browY: 0,
  mouthOpen: 0,
  mouthForm: 0,
  blush: 0,
});

/**
 * Maps ApexStudio's verified FaceFrame (unmirrored camera coordinates, subject left/right eyes,
 * positive yaw = image right, pitch = up, roll = clockwise) to official mesh-avatar runtime
 * setParameters() channels.
 */
export function mapFaceFrameToMeshParameters(
  frame: FaceFrame | null | undefined,
  options: MeshFaceMapOptions = {},
): Record<string, number> {
  if (
    !frame ||
    !frame.valid ||
    ![
      frame.yaw,
      frame.pitch,
      frame.roll,
      frame.eyeOpenLeft,
      frame.eyeOpenRight,
      frame.gazeX,
      frame.gazeY,
      frame.jaw,
      frame.smile,
    ].every(Number.isFinite)
  ) {
    return { ...MESH_NEUTRAL_PARAMETERS };
  }

  const mirror = options.mirror ?? true;
  const gain = clamp(options.gain ?? 1, 0.25, 2);
  const mouthGain = clamp(options.mouthGain ?? 1.15, 0.4, 2.2);
  const sign = mirror ? -1 : 1;

  // In rig.js:
  //   angleX > 0 shifts face right (+x)
  //   angleY > 0 shifts face up (-y)
  //   angleZ > 0 rotates counter-clockwise (-angleZ in rotateAround)
  // In faceFrame.ts (unmirrored):
  //   yaw > 0 = image right, pitch > 0 = up, roll > 0 = clockwise
  const angleX = clamp(frame.yaw * gain * sign, -30, 30);
  const angleY = clamp(frame.pitch * gain, -30, 30);
  const angleZ = clamp(-frame.roll * gain * sign, -30, 30);

  // In createMeshAvatar.js: eye0 (image-left) reads eyeROpen; eye1 (image-right) reads eyeLOpen.
  // Unmirrored: subject right eye -> eyeROpen, subject left eye -> eyeLOpen.
  // Mirrored: subject left eye -> eyeROpen (image-left), subject right eye -> eyeLOpen (image-right).
  const rawLeft = clamp(frame.eyeOpenLeft, 0, 1.25);
  const rawRight = clamp(frame.eyeOpenRight, 0, 1.25);
  const snapBlink = (open: number) => (open <= 0.14 ? 0 : open);
  const eyeROpen = snapBlink(mirror ? rawLeft : rawRight);
  const eyeLOpen = snapBlink(mirror ? rawRight : rawLeft);

  const gazeX = clamp(frame.gazeX * sign, -1, 1);
  const gazeY = clamp(frame.gazeY, -1, 1);
  const smile = clamp(frame.smile, 0, 1);
  const mouthOpen = clamp(frame.jaw * mouthGain, 0, 1);
  // renderer.js mouthForm: -1 = wide "i" smile, +1 = round "o".
  const mouthForm = clamp(mouthOpen * 0.35 - smile * 0.75, -1, 1);
  const eyeSmile = clamp(smile * 0.45, 0, 1);
  const browY = clamp(frame.pitch * 0.015 + smile * 0.25, -1, 1);
  const blush = clamp(smile * 0.4, 0, 1);

  return clampMeshParameters({
    angleX,
    angleY,
    angleZ,
    bodyAngleX: clamp(angleX * 0.24, -10, 10),
    bodyAngleZ: clamp(angleZ * 0.2, -10, 10),
    eyeROpen,
    eyeLOpen,
    eyeSmile,
    eyeSmileL: eyeSmile,
    gazeX,
    gazeY,
    browY,
    mouthOpen,
    mouthForm,
    blush,
  });
}

export interface SyntheticFacePreset {
  id: 'neutral' | 'blinkBoth' | 'blinkLeft' | 'blinkRight' | 'turnLeft' | 'turnRight' | 'lookUp' | 'mouthOpen' | 'smile';
  label: string;
  frame: FaceFrame;
}

const makeFrame = (overrides: Partial<Omit<FaceFrame, 'timestampMs' | 'valid' | 'confidence'>>, ts = 1000): FaceFrame => ({
  yaw: 0,
  pitch: 0,
  roll: 0,
  eyeOpenLeft: 1,
  eyeOpenRight: 1,
  gazeX: 0,
  gazeY: 0,
  jaw: 0,
  smile: 0,
  timestampMs: ts,
  valid: true,
  confidence: 1,
  ...overrides,
});

export const SYNTHETIC_FACE_PRESETS: readonly SyntheticFacePreset[] = [
  { id: 'neutral', label: '正脸中性', frame: makeFrame({}, 1000) },
  { id: 'blinkBoth', label: '双眼眨眼', frame: makeFrame({ eyeOpenLeft: 0, eyeOpenRight: 0 }, 1100) },
  { id: 'blinkLeft', label: '左眼单眨', frame: makeFrame({ eyeOpenLeft: 0, eyeOpenRight: 1 }, 1200) },
  { id: 'blinkRight', label: '右眼单眨', frame: makeFrame({ eyeOpenLeft: 1, eyeOpenRight: 0 }, 1300) },
  { id: 'turnLeft', label: '左转头', frame: makeFrame({ yaw: 24, roll: -8, gazeX: 0.6 }, 1400) },
  { id: 'turnRight', label: '右转头', frame: makeFrame({ yaw: -24, roll: 8, gazeX: -0.6 }, 1500) },
  { id: 'lookUp', label: '抬头看上', frame: makeFrame({ pitch: 18, gazeY: 0.7 }, 1600) },
  { id: 'mouthOpen', label: '张嘴说话', frame: makeFrame({ jaw: 0.88, pitch: -4 }, 1700) },
  { id: 'smile', label: '微笑腮红', frame: makeFrame({ smile: 0.9, jaw: 0.2, eyeOpenLeft: 0.82, eyeOpenRight: 0.82 }, 1800) },
];
