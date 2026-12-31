import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { FaceFilter, type Detection, type FaceFrame } from '../src/lib/avatar/tracking/faceFrame.ts';
import { FaceTracker, type FaceModel } from '../src/lib/avatar/tracking/faceTracker.ts';

function face(scores: Record<string, number> = {}, yaw = 0, pitch = 0, roll = 0) {
  const [x, y, z] = [-pitch, yaw, -roll].map(n => n * Math.PI / 180);
  const [a, b, c] = [x, y, z].map(Math.cos);
  const [s, t, u] = [x, y, z].map(Math.sin);
  const names = ['eyeBlink', 'mouthSmile', 'eyeLookUp', 'eyeLookDown', 'eyeLookOut', 'eyeLookIn']
    .flatMap(k => [k + 'Left', k + 'Right']).concat('jawOpen');
  return {
    matrix: [c*b,u*b,-t,0, c*t*s-u*a,u*t*s+c*a,b*s,0, c*t*a+u*s,u*t*a-c*s,b*a,0, 1,2,3,1],
    categories: names.map(categoryName => ({ categoryName, score: scores[categoryName] ?? 0 })),
  };
}

test('column-major pose, subject eyes, binocular gaze and bounded blendshapes', () => {
  const filter = new FaceFilter();
  assert.equal(filter.calibrate(), false);
  const f = filter.update(face({
    jawOpen: 2, mouthSmileLeft: 0.6, mouthSmileRight: 0.4, eyeBlinkLeft: 1,
    eyeLookInRight: 1, eyeLookOutLeft: 0.5, eyeLookDownLeft: 0.5,
  }, 30, 15, -10), 50);
  assert.deepEqual(f, {
    timestampMs: 50, valid: true, confidence: 1, yaw: 30, pitch: 15, roll: -10,
    eyeOpenLeft: 0, eyeOpenRight: 1, gazeX: 0.75, gazeY: -0.25, jaw: 1, smile: 0.5,
  });
  assert.equal(filter.calibrate(), false);
});

test('calibration is session-local, damping is time-based and missing faces ease to neutral', () => {
  const filter = new FaceFilter();
  const rest = face({ jawOpen: 0.1, eyeBlinkLeft: 0.2 }, 15);
  filter.update(rest, 100);
  assert.ok(filter.calibrate());
  assert.equal(filter.update(rest, 99).timestampMs, 102);
  assert.equal(filter.frame.jaw, 0);
  assert.equal(filter.frame.eyeOpenLeft, 1);
  assert.equal(filter.frame.yaw, 0);
  const move = filter.update(face({ jawOpen: 1 }, 45), 151);
  assert.ok(move.yaw > 0 && move.yaw < 30 && move.jaw > 0 && move.jaw < 1);
  const lost = filter.update(null, 201);
  assert.equal(lost.valid, false);
  assert.equal(lost.confidence, 0);
  assert.ok(lost.yaw > 0 && lost.yaw < move.yaw);
  assert.equal(filter.calibrate(), false);
  assert.ok(filter.update(null, 1201).yaw < 0.01);
  filter.reset(1300);
  assert.ok(filter.update(rest, 2300).yaw > 14.9);
  for (const bad of [face({ jawOpen: NaN }), { ...rest, categories: [] }, { ...rest, matrix: [] }]) {
    assert.equal(filter.update(bad, 2300).valid, false);
  }
});

const flush = () => new Promise<void>(resolve => setImmediate(resolve));

function setup(t: TestContext) {
  let now = 0;
  let game = false;
  let mutation: () => void;
  let raf: FrameRequestCallback | undefined;
  const window = Object.assign(new EventTarget(), { setTimeout, clearTimeout });
  const video = Object.assign(new EventTarget(), {
    currentTime: 0, readyState: 2, pause: t.mock.fn(), play: async () => {}, srcObject: null,
  });
  const document = Object.assign(new EventTarget(), {
    hidden: false, documentElement: { classList: { contains: () => game } }, createElement: () => video,
  });
  t.mock.method(performance, 'now', () => now);
  Object.assign(globalThis, {
    window, document,
    MutationObserver: class {
      constructor(fn: () => void) { mutation = fn; }
      observe() {}
      disconnect() { mutation = () => {}; }
    },
    requestAnimationFrame(cb: FrameRequestCallback) { assert.equal(raf, undefined); raf = cb; return 1; },
    cancelAnimationFrame() { raf = undefined; },
  });
  const track = Object.assign(new EventTarget(), { stop: t.mock.fn(), readyState: 'live' });
  const stream = { getTracks: () => [track], getVideoTracks: () => [track] };
  const getUserMedia = t.mock.fn(async (options: MediaStreamConstraints) => {
    assert.equal(options.audio, false);
    assert.ok(options.video);
    return stream;
  });
  Object.assign(navigator, { mediaDevices: { getUserMedia } });
  const stamps: number[] = [];
  const model = {
    detect: async (_video: HTMLVideoElement, ms: number): Promise<Detection> => {
      stamps.push(ms);
      return face({}, 30);
    },
    close: t.mock.fn(),
  };
  const load = t.mock.fn(async (): Promise<FaceModel> => model);
  const states: string[] = [];
  const frames: FaceFrame[] = [];
  const tracker = new FaceTracker(load, state => states.push(state), f => frames.push(f));
  t.after(() => {
    tracker.stop();
    Reflect.deleteProperty(navigator, 'mediaDevices');
    for (const key of ['window', 'document', 'MutationObserver', 'requestAnimationFrame', 'cancelAnimationFrame']) {
      Reflect.deleteProperty(globalThis, key);
    }
  });
  return {
    tracker, frames, states, model, stamps, stream, track, video, window, document, load, getUserMedia,
    game() { game = true; mutation(); },
    async tick(ms: number, fresh = true) {
      now = ms;
      if (fresh) video.currentTime += 0.01;
      const cb = raf;
      raf = undefined;
      cb!(now);
      await flush();
    },
    stopped() {
      assert.equal(raf, undefined);
      assert.equal(video.srcObject, null);
      assert.equal(model.close.mock.callCount(), 1);
      assert.equal(track.stop.mock.callCount(), 1);
      assert.equal(tracker.frame.valid, false);
      assert.equal(tracker.frame.yaw, 0);
    },
  };
}

test('off by default, video only, single start, 20 fps cap, no duplicate frames and no catch-up', async t => {
  const h = setup(t);
  assert.equal(h.load.mock.callCount(), 0);
  assert.equal(h.getUserMedia.mock.callCount(), 0);
  await Promise.all([h.tracker.start(), h.tracker.start()]);
  assert.deepEqual(h.states, ['loading', 'requesting', 'running']);
  assert.equal(h.getUserMedia.mock.callCount(), 1);
  for (let i = 0; i < 1000; i += 10) await h.tick(i, i <= 950);
  assert.equal(h.stamps.length, 20);
  assert.ok(h.tracker.calibrate());
  assert.equal(h.tracker.frame.yaw, 0);
  await h.tick(1000, false);
  await h.tick(1500);
  assert.deepEqual(h.stamps.slice(19), [950, 1500]);
  h.tracker.stop();
  h.tracker.stop();
  h.stopped();
  assert.equal(h.states.at(-1), 'off');
});

test('no overlapping inference, stale frames fade, late result after stop is ignored', async t => {
  const h = setup(t);
  await h.tracker.start();
  await h.tick(0);
  const pending = Promise.withResolvers<Detection>();
  const detect = t.mock.fn(() => pending.promise);
  h.model.detect = detect;
  await h.tick(50);
  await h.tick(100);
  await h.tick(300);
  assert.equal(detect.mock.callCount(), 1);
  assert.equal(h.tracker.frame.valid, false);
  assert.ok(h.tracker.frame.yaw < 30);
  h.tracker.stop();
  const count = h.frames.length;
  pending.resolve(face());
  await flush();
  assert.equal(h.frames.length, count);
  h.stopped();
});

test('permission denied closes model and permits a fresh start', async t => {
  const h = setup(t);
  h.getUserMedia.mock.mockImplementationOnce(async () => { throw new DOMException('', 'NotAllowedError'); });
  await h.tracker.start();
  assert.equal(h.states.at(-1), 'denied');
  assert.equal(h.model.close.mock.callCount(), 1);
  assert.equal(h.video.srcObject, null);
  await h.tracker.start();
  assert.equal(h.states.at(-1), 'running');
});

test('stop while loading destroys a late model before requesting permission', async t => {
  const h = setup(t);
  const start = h.tracker.start();
  h.tracker.stop();
  await start;
  assert.equal(h.model.close.mock.callCount(), 1);
  assert.equal(h.getUserMedia.mock.callCount(), 0);
});

test('late camera grant after pagehide stops every track and never plays', async t => {
  const h = setup(t);
  const pending = Promise.withResolvers<typeof h.stream>();
  const extra = Object.assign(new EventTarget(), { stop: t.mock.fn(), readyState: 'live' });
  h.getUserMedia.mock.mockImplementationOnce(() => pending.promise);
  const start = h.tracker.start();
  await flush();
  h.window.dispatchEvent(new Event('pagehide'));
  pending.resolve({ ...h.stream, getTracks: () => [h.track, extra] });
  await start;
  assert.equal(extra.stop.mock.callCount(), 1);
  h.stopped();
});

for (const reason of ['game', 'hidden', 'ended', 'play', 'detect', 'stalled']) {
  test('releases the camera and model on ' + reason, async t => {
    const h = setup(t);
    if (reason === 'play') h.video.play = async () => { throw new Error(); };
    await h.tracker.start();
    if (reason === 'game') h.game();
    if (reason === 'hidden') {
      h.document.hidden = true;
      h.document.dispatchEvent(new Event('visibilitychange'));
    }
    if (reason === 'ended') h.track.dispatchEvent(new Event('ended'));
    if (reason === 'detect') {
      h.model.detect = async () => { throw new Error(); };
      await h.tick(0);
    }
    if (reason === 'stalled') await h.tick(2100);
    assert.equal(h.states.at(-1), ['game', 'hidden'].includes(reason) ? 'off' : 'error');
    h.stopped();
  });
}

test('ignored permission prompt times out and a later grant cannot revive capture', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = setup(t);
  const grant = Promise.withResolvers<typeof h.stream>();
  h.getUserMedia.mock.mockImplementationOnce(() => grant.promise);
  const start = h.tracker.start();
  await flush();
  t.mock.timers.tick(60000);
  assert.equal(h.states.at(-1), 'error');
  assert.equal(h.model.close.mock.callCount(), 1);
  grant.resolve(h.stream);
  await start;
  h.stopped();
});

test('a stopped session cannot replace or stop a newer camera session', async t => {
  const h = setup(t);
  const oldTrack = Object.assign(new EventTarget(), { stop: t.mock.fn(), readyState: 'live' });
  const oldGrant = Promise.withResolvers<typeof h.stream>();
  h.getUserMedia.mock.mockImplementationOnce(() => oldGrant.promise);
  const first = h.tracker.start();
  await flush();
  h.tracker.stop();
  await h.tracker.start();
  oldGrant.resolve({ getTracks: () => [oldTrack], getVideoTracks: () => [oldTrack] });
  await first;
  await h.tick(100);
  assert.equal(oldTrack.stop.mock.callCount(), 1);
  assert.equal(h.track.stop.mock.callCount(), 0);
  assert.equal(h.states.at(-1), 'running');
  assert.ok(h.tracker.frame.valid);
});

test('model creation failure never asks for camera access', async t => {
  const h = setup(t);
  h.load.mock.mockImplementationOnce(async () => { throw new Error(); });
  await h.tracker.start();
  assert.deepEqual(h.states, ['loading', 'error']);
  assert.equal(h.getUserMedia.mock.callCount(), 0);
});

test('silent freeze with advancing currentTime decays and fails when rVFC presentedFrames stops', async t => {
  const h = setup(t);
  let vfcCb: ((now: number, meta: { presentedFrames: number }) => void) | undefined;
  let nextVfcId = 1;
  const cancelledIds: number[] = [];
  let presented = 0;
  Object.assign(h.video, {
    requestVideoFrameCallback(cb: (now: number, meta: { presentedFrames: number }) => void) {
      assert.equal(vfcCb, undefined);
      vfcCb = cb;
      return nextVfcId++;
    },
    cancelVideoFrameCallback(id: number) {
      cancelledIds.push(id);
      vfcCb = undefined;
    },
    getVideoPlaybackQuality: () => ({ totalVideoFrames: presented }),
  });
  const pushVideoFrame = (ms: number) => {
    presented += 1;
    const cb = vfcCb;
    vfcCb = undefined;
    cb!(ms, { presentedFrames: presented });
  };

  await h.tracker.start();
  assert.ok(vfcCb);
  // First two real frames arrive and are inferred normally.
  pushVideoFrame(0);
  await h.tick(0, true);
  pushVideoFrame(50);
  await h.tick(50, true);
  assert.equal(h.stamps.length, 2);
  assert.equal(h.tracker.frame.valid, true);

  // Silent freeze: currentTime keeps advancing every 50ms tick, but no new video frames arrive.
  for (let ms = 100; ms <= 300; ms += 50) await h.tick(ms, true);
  assert.equal(h.stamps.length, 2);
  assert.equal(h.tracker.frame.valid, false);
  assert.ok(h.tracker.frame.yaw < 30);

  // Exceed 2000ms without new frames -> fail to error and cancel rVFC.
  await h.tick(2100, true);
  assert.equal(h.stamps.length, 2);
  assert.equal(h.states.at(-1), 'error');
  assert.equal(vfcCb, undefined);
  assert.equal(cancelledIds.length, 1);
  h.stopped();
});

test('stationary face with advancing presentedFrames stays running without false stream drop', async t => {
  const h = setup(t);
  let vfcCb: ((now: number, meta: { presentedFrames: number }) => void) | undefined;
  let presented = 0;
  Object.assign(h.video, {
    requestVideoFrameCallback(cb: (now: number, meta: { presentedFrames: number }) => void) {
      vfcCb = cb;
      return presented + 1;
    },
    cancelVideoFrameCallback() { vfcCb = undefined; },
    getVideoPlaybackQuality: () => ({ totalVideoFrames: presented }),
  });

  await h.tracker.start();
  // Model returns identical face pose every frame for 2500ms while camera continues presenting frames.
  for (let ms = 0; ms <= 2500; ms += 50) {
    presented += 1;
    const cb = vfcCb;
    vfcCb = undefined;
    cb!(ms, { presentedFrames: presented });
    await h.tick(ms, true);
  }
  assert.equal(h.states.at(-1), 'running');
  assert.equal(h.tracker.frame.valid, true);
  assert.ok(h.tracker.frame.yaw > 29);
  assert.equal(h.stamps.length, 51);
  h.tracker.stop();
  assert.equal(vfcCb, undefined);
  h.stopped();
});

test('falls back to getVideoPlaybackQuality.totalVideoFrames when rVFC is unavailable', async t => {
  const h = setup(t);
  let totalVideoFrames = 0;
  Object.assign(h.video, {
    getVideoPlaybackQuality: () => ({ totalVideoFrames }),
  });

  await h.tracker.start();
  totalVideoFrames = 1;
  await h.tick(0, true);
  totalVideoFrames = 2;
  await h.tick(50, true);
  assert.equal(h.stamps.length, 2);
  assert.equal(h.tracker.frame.valid, true);

  // Freeze totalVideoFrames at 2 while currentTime advances -> no duplicate inference, decays, fails.
  await h.tick(300, true);
  assert.equal(h.stamps.length, 2);
  assert.equal(h.tracker.frame.valid, false);
  await h.tick(2100, true);
  assert.equal(h.stamps.length, 2);
  assert.equal(h.states.at(-1), 'error');
  h.stopped();
});
