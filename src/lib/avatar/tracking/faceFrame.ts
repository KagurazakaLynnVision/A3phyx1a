// Unmirrored camera coordinates. Left/right eyes belong to the subject.
// Degrees: positive yaw = image right, pitch = up, roll = clockwise.
// Gaze uses the same x/y directions in [-1, 1]. Other controls use [0, 1].
const neutral = {
  yaw: 0, pitch: 0, roll: 0, eyeOpenLeft: 1, eyeOpenRight: 1,
  gazeX: 0, gazeY: 0, jaw: 0, smile: 0,
};
type Motion = typeof neutral;
export type FaceFrame = Readonly<Motion & {
  timestampMs: number;
  valid: boolean;
  // VIDEO mode exposes thresholded presence, not a per-face probability.
  confidence: 0 | 1;
}>;

export type Detection = {
  matrix: number[];
  categories: { categoryName: string; score: number }[];
} | null;

const clamp = (x: number, min = 0, max = 1) => Math.max(min, Math.min(max, x));
const deg = 180 / Math.PI;

function motion(input: Detection): Motion | null {
  if (!input) return null;
  const m = input.matrix;
  if (m.length !== 16 || !m.every(Number.isFinite) ||
      Math.hypot(m[0], m[1], m[2]) < 1e-6 || Math.hypot(m[6], m[10]) < 1e-6) return null;
  const scores = new Map(input.categories.map(c => [c.categoryName, clamp(c.score)]));
  const score = (name: string) => scores.get(name) ?? NaN;
  const pair = (name: string) => (score(name + 'Left') + score(name + 'Right')) / 2;
  const sample = {
    // MediaPipe MatrixData is column-major. Decompose Rz * Ry * Rx.
    yaw: deg * Math.atan2(-m[2], Math.hypot(m[0], m[1])),
    pitch: -deg * Math.atan2(m[6], m[10]),
    roll: -deg * Math.atan2(m[1], m[0]),
    eyeOpenLeft: 1 - score('eyeBlinkLeft'),
    eyeOpenRight: 1 - score('eyeBlinkRight'),
    gazeX: (score('eyeLookOutLeft') - score('eyeLookInLeft') +
      score('eyeLookInRight') - score('eyeLookOutRight')) / 2,
    gazeY: pair('eyeLookUp') - pair('eyeLookDown'),
    jaw: score('jawOpen'),
    smile: pair('mouthSmile'),
  };
  return Object.values(sample).every(Number.isFinite) ? sample : null;
}

function relative(sample: Motion, base: Motion): Motion {
  const angle = (value: number) => clamp((value + 540) % 360 - 180, -90, 90);
  return {
    yaw: angle(sample.yaw - base.yaw),
    pitch: angle(sample.pitch - base.pitch),
    roll: angle(sample.roll - base.roll),
    eyeOpenLeft: clamp(sample.eyeOpenLeft / base.eyeOpenLeft),
    eyeOpenRight: clamp(sample.eyeOpenRight / base.eyeOpenRight),
    gazeX: clamp(sample.gazeX - base.gazeX, -1, 1),
    gazeY: clamp(sample.gazeY - base.gazeY, -1, 1),
    jaw: clamp((sample.jaw - base.jaw) / (1 - base.jaw)),
    smile: clamp((sample.smile - base.smile) / (1 - base.smile)),
  };
}

const nextTimestamp = (now: number, prevMs: number) => {
  const floor = Number.isFinite(prevMs) ? prevMs + 1 : 0;
  return Number.isFinite(now) ? Math.max(now, floor) : floor;
};

export class FaceFilter {
  private baseline = neutral;
  private raw: Motion | null = null;
  private current: FaceFrame = { ...neutral, timestampMs: -1, valid: false, confidence: 0 };

  get frame() { return this.current; }

  calibrate() {
    const s = this.raw;
    if (!s || Math.min(s.eyeOpenLeft, s.eyeOpenRight) < 0.5 || Math.max(s.jaw, s.smile) > 0.5) return false;
    this.baseline = s;
    this.current = { ...this.current, ...neutral, timestampMs: nextTimestamp(this.current.timestampMs + 1, this.current.timestampMs) };
    return true;
  }

  reset(now: number) {
    this.raw = null;
    this.baseline = neutral;
    this.current = { ...neutral, timestampMs: nextTimestamp(now, this.current.timestampMs), valid: false, confidence: 0 };
    return this.current;
  }

  update(input: Detection, now: number) {
    const prev = this.current;
    const timestampMs = nextTimestamp(now, prev.timestampMs);
    this.raw = motion(input);
    const valid = this.raw !== null;
    const target = this.raw ? relative(this.raw, this.baseline) : neutral;
    // Time-based damping keeps blink response fast and eases missing faces to rest.
    const dt = timestampMs - prev.timestampMs;
    const alpha = prev.timestampMs < 0 ? 1 : 1 - Math.exp(-dt / (valid ? 42 : 110));
    const next = { ...target };
    for (const key of Object.keys(target) as (keyof Motion)[]) {
      next[key] = prev[key] + alpha * (target[key] - prev[key]);
    }
    this.current = { ...next, timestampMs, valid, confidence: valid ? 1 : 0 };
    return this.current;
  }
}
