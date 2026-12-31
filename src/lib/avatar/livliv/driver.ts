import type { FaceFrame } from '../tracking/faceFrame';
import { PARAM_RANGES, type Driver, type Params } from './vendor/src/index';

function bounded(key: keyof Params, value: number) {
  const [low, high] = PARAM_RANGES[key];
  return Math.min(high, Math.max(low, value));
}

// Player starts each frame from neutral params. A missing face leaves them at rest.
export function faceDriver(latest: { current: FaceFrame | null }): Driver {
  return {
    update(frame) {
      const face = latest.current;
      if (!face?.valid) return;
      const { yaw, pitch, roll, eyeOpenLeft, eyeOpenRight, gazeX, gazeY, jaw, smile } = face;
      if (![yaw, pitch, roll, eyeOpenLeft, eyeOpenRight, gazeX, gazeY, jaw, smile].every(Number.isFinite)) return;
      frame.tracked = true;
      Object.assign(frame.params, {
        angleX: bounded('angleX', yaw),
        angleY: bounded('angleY', pitch),
        angleZ: bounded('angleZ', roll),
        // FaceFrame names the subject's eyes. LivLiv names the unmirrored image sides.
        eyeLOpen: bounded('eyeLOpen', eyeOpenRight),
        eyeROpen: bounded('eyeROpen', eyeOpenLeft),
        eyeBallX: bounded('eyeBallX', gazeX),
        eyeBallY: bounded('eyeBallY', gazeY),
        mouthOpen: bounded('mouthOpen', jaw),
        smile: bounded('smile', smile),
      });
    },
  };
}
