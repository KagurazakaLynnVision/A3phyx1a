import type { FaceFrame } from '../tracking/faceFrame';
import type { CubismParameterSpec, Live2DParameterMap } from './types';

export const CUBISM_STANDARD_PARAMETERS: readonly CubismParameterSpec[] = [
  { id: 'ParamAngleX', label: '头部左右转 (Yaw)', min: -30, max: 30, defaultValue: 0 },
  { id: 'ParamAngleY', label: '头部上下抬低 (Pitch)', min: -30, max: 30, defaultValue: 0 },
  { id: 'ParamAngleZ', label: '头部左右倾 (Roll)', min: -30, max: 30, defaultValue: 0 },
  { id: 'ParamBodyAngleX', label: '身体跟随 X', min: -10, max: 10, defaultValue: 0 },
  { id: 'ParamBodyAngleY', label: '身体跟随 Y', min: -10, max: 10, defaultValue: 0 },
  { id: 'ParamBodyAngleZ', label: '身体跟随 Z', min: -10, max: 10, defaultValue: 0 },
  { id: 'ParamEyeLOpen', label: '角色左眼开合', min: 0, max: 1, defaultValue: 1 },
  { id: 'ParamEyeROpen', label: '角色右眼开合', min: 0, max: 1, defaultValue: 1 },
  { id: 'ParamEyeBallX', label: '眼球视线 X', min: -1, max: 1, defaultValue: 0 },
  { id: 'ParamEyeBallY', label: '眼球视线 Y', min: -1, max: 1, defaultValue: 0 },
  { id: 'ParamBrowLY', label: '左眉上下', min: -1, max: 1, defaultValue: 0 },
  { id: 'ParamBrowRY', label: '右眉上下', min: -1, max: 1, defaultValue: 0 },
  { id: 'ParamMouthOpenY', label: '张嘴幅度', min: 0, max: 1, defaultValue: 0 },
  { id: 'ParamMouthForm', label: '嘴型微笑/收口', min: -1, max: 1, defaultValue: 0 },
  { id: 'ParamCheek', label: '脸颊腮红', min: 0, max: 1, defaultValue: 0 },
];

const SPEC_MAP = new Map<string, CubismParameterSpec>(
  CUBISM_STANDARD_PARAMETERS.map(spec => [spec.id, spec]),
);

const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, Number.isFinite(value) ? value : min));

export interface Live2DFaceMapOptions {
  /** Selfie mirror mode (default true): flips horizontal yaw/roll/gaze and swaps left/right eyes. */
  mirror?: boolean;
  /** Sensitivity gain (default 1, clamped 0.25..2). */
  gain?: number;
}

export function createNeutralLive2DParameters(): Live2DParameterMap {
  const out: Live2DParameterMap = {};
  for (const spec of CUBISM_STANDARD_PARAMETERS) {
    out[spec.id] = spec.defaultValue;
  }
  return out;
}

export function clampLive2DParameters(values: Live2DParameterMap): Live2DParameterMap {
  const out: Live2DParameterMap = {};
  for (const [id, raw] of Object.entries(values)) {
    const spec = SPEC_MAP.get(id);
    if (spec) {
      out[id] = clamp(raw, spec.min, spec.max);
    } else {
      out[id] = Number.isFinite(raw) ? raw : 0;
    }
  }
  return out;
}

/**
 * Pure mapping from shared ApexStudio FaceFrame (unmirrored camera coordinates, subject left/right eyes,
 * positive yaw = image right, pitch = up, roll = clockwise) to standard Live2D Cubism 5 parameters.
 * Reuses shared FaceFrame only — zero camera or microphone access.
 */
export function mapFaceFrameToLive2DParameters(
  frame: FaceFrame | null | undefined,
  options: Live2DFaceMapOptions = {},
): Live2DParameterMap {
  if (!frame || !frame.valid) {
    return createNeutralLive2DParameters();
  }
  const vals = [
    frame.yaw,
    frame.pitch,
    frame.roll,
    frame.eyeOpenLeft,
    frame.eyeOpenRight,
    frame.gazeX,
    frame.gazeY,
    frame.jaw,
    frame.smile,
  ];
  if (!vals.every(Number.isFinite)) {
    return createNeutralLive2DParameters();
  }

  const mirror = options.mirror ?? true;
  const gain = clamp(options.gain ?? 1, 0.25, 2);
  const sign = mirror ? -1 : 1;

  // Cubism standard conventions (matching live2d-from-image/scripts/tracking.mjs):
  // ParamAngleX: positive turns head toward viewer's right; mirror flips selfie yaw.
  // ParamAngleY: positive tilts chin up.
  // ParamAngleZ: positive tilts head counter-clockwise from viewer's front perspective.
  const angleX = clamp(frame.yaw * gain * sign, -30, 30);
  const angleY = clamp(frame.pitch * gain, -30, 30);
  const angleZ = clamp(-frame.roll * gain * sign, -30, 30);

  const snapBlink = (open: number) => (open <= 0.14 ? 0 : clamp(open, 0, 1));
  const eyeLOpen = snapBlink(mirror ? frame.eyeOpenRight : frame.eyeOpenLeft);
  const eyeROpen = snapBlink(mirror ? frame.eyeOpenLeft : frame.eyeOpenRight);

  const gazeX = clamp(frame.gazeX * sign * gain, -1, 1);
  const gazeY = clamp(frame.gazeY * gain, -1, 1);
  const smile = clamp(frame.smile, 0, 1);
  const mouthOpen = clamp(frame.jaw * 1.1, 0, 1);
  const browBase = clamp(frame.pitch * 0.015 + smile * 0.22, -1, 1);

  return clampLive2DParameters({
    ParamAngleX: angleX,
    ParamAngleY: angleY,
    ParamAngleZ: angleZ,
    ParamBodyAngleX: clamp(angleX * 0.28, -10, 10),
    ParamBodyAngleY: clamp(angleY * 0.3, -10, 10),
    ParamBodyAngleZ: clamp(angleZ * 0.32, -10, 10),
    ParamEyeLOpen: eyeLOpen,
    ParamEyeROpen: eyeROpen,
    ParamEyeBallX: gazeX,
    ParamEyeBallY: gazeY,
    ParamBrowLY: browBase,
    ParamBrowRY: browBase,
    ParamMouthOpenY: mouthOpen,
    ParamMouthForm: clamp(smile * 0.9 - mouthOpen * 0.15, -1, 1),
    ParamCheek: clamp(smile * 0.35, 0, 1),
  });
}

export interface Live2DSyntheticPosePreset {
  id: 'neutral' | 'blinkBoth' | 'winkLeft' | 'turnLeft' | 'turnRight' | 'speakSmile';
  label: string;
  frame: FaceFrame;
}

const makeFrame = (
  overrides: Partial<Omit<FaceFrame, 'timestampMs' | 'valid' | 'confidence'>>,
  timestampMs = 1000,
): FaceFrame => ({
  yaw: 0,
  pitch: 0,
  roll: 0,
  eyeOpenLeft: 1,
  eyeOpenRight: 1,
  gazeX: 0,
  gazeY: 0,
  jaw: 0,
  smile: 0,
  timestampMs,
  valid: true,
  confidence: 1,
  ...overrides,
});

export const LIVE2D_SYNTHETIC_POSES: readonly Live2DSyntheticPosePreset[] = [
  { id: 'neutral', label: '正脸中性', frame: makeFrame({}, 1000) },
  { id: 'blinkBoth', label: '双眼眨眼', frame: makeFrame({ eyeOpenLeft: 0, eyeOpenRight: 0 }, 1100) },
  { id: 'winkLeft', label: '单眼眨眼', frame: makeFrame({ eyeOpenLeft: 0, eyeOpenRight: 1 }, 1200) },
  { id: 'turnLeft', label: '左转头', frame: makeFrame({ yaw: 22, roll: -8, gazeX: 0.5 }, 1300) },
  { id: 'turnRight', label: '右转头', frame: makeFrame({ yaw: -22, roll: 8, gazeX: -0.5 }, 1400) },
  { id: 'speakSmile', label: '微笑张嘴', frame: makeFrame({ jaw: 0.78, smile: 0.82, pitch: 5 }, 1500) },
];
