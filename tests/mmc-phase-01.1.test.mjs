import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);
const app = require('../app.js');
const trainer = require('../trainer.js');

test('MMC-01: Trainer tab exposes exactly 2 sub-tabs (path then mmc) with zero metronome or audio/speech identifiers', () => {
  const html = fs.readFileSync(path.join(repoRoot, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(repoRoot, 'styles.css'), 'utf8');
  const js = fs.readFileSync(path.join(repoRoot, 'trainer.js'), 'utf8');

  const subTabs = [...html.matchAll(/data-train-sub="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(subTabs, ['path', 'mmc']);

  assert.doesNotMatch(html, /train-sub-tempo|toggle-beep-sound|toggle-voice-cue|metronome-stage|tempo-target-reps/);
  assert.doesNotMatch(js, /playTone|speakZh|ensureAudioCtx|AudioContext|speechSynthesis|\bmetro\./);
  assert.match(css, /\.subtab-bar\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/s);
  assert.doesNotMatch(css, /\.tempo-grid-4|\.tempo-options-row|\.metronome-stage|\.rest-bar/);
});

test('MMC-03: app.js DEFAULT_MMC_CONFIG and sanitizeMmcConfig validate velocityThreshold and restLightStyle', () => {
  assert.equal(app.DEFAULT_MMC_CONFIG.velocityThreshold, 0.7);
  assert.equal(app.DEFAULT_MMC_CONFIG.restLightStyle, 'resting_dim');

  const defaults = app.sanitizeMmcConfig({});
  assert.equal(defaults.velocityThreshold, 0.7);
  assert.equal(defaults.restLightStyle, 'resting_dim');

  assert.equal(app.sanitizeMmcConfig({ velocityThreshold: 0.05 }).velocityThreshold, 0.1);
  assert.equal(app.sanitizeMmcConfig({ velocityThreshold: 2.0 }).velocityThreshold, 1.5);
  assert.equal(app.sanitizeMmcConfig({ velocityThreshold: 0.72 }).velocityThreshold, 0.7);
  assert.equal(app.sanitizeMmcConfig({ velocityThreshold: 0.68 }).velocityThreshold, 0.7);
  assert.equal(app.sanitizeMmcConfig({ velocityThreshold: 0.98 }).velocityThreshold, 1);

  // Legacy accelThreshold (m/s²) is intentionally NOT reused as a velocity (m/s) value.
  assert.equal('accelThreshold' in app.sanitizeMmcConfig({ accelThreshold: 3.5 }), false);

  const invalid = app.sanitizeMmcConfig({
    velocityThreshold: 'not-a-number',
    restLightStyle: 'rainbow_flash',
  });
  assert.equal(invalid.velocityThreshold, 0.7);
  assert.equal(invalid.restLightStyle, 'resting_dim');

  assert.equal(app.sanitizeMmcConfig({ velocityThreshold: null }).velocityThreshold, 0.7);
  assert.equal(app.sanitizeMmcConfig({ velocityThreshold: true }).velocityThreshold, 0.7);
  assert.equal(app.sanitizeMmcConfig({ restLightStyle: 'resting_off' }).restLightStyle, 'resting_off');

  const fallback = { ...app.DEFAULT_MMC_CONFIG, velocityThreshold: 0.85, restLightStyle: 'resting_off' };
  const preserved = app.sanitizeMmcConfig({}, fallback);
  assert.equal(preserved.velocityThreshold, 0.85);
  assert.equal(preserved.restLightStyle, 'resting_off');
});

test('MMC-03: evaluateWarningLight triggers on dominant-axis velocity with exact boundaries and zero latch/hold', () => {
  // Velocity threshold scale (m/s) — same pure comparison semantics as before.
  const threshold = 0.7;

  assert.equal(trainer.evaluateWarningLight(threshold, threshold), 'warning');
  assert.equal(trainer.evaluateWarningLight(threshold - 0.01, threshold), 'working');
  assert.equal(trainer.evaluateWarningLight(-threshold, threshold), 'warning');
  assert.equal(trainer.evaluateWarningLight(-(threshold - 0.01), threshold), 'working');

  // Zero hold/latch: immediately drops back to working on the next below-threshold sample
  assert.equal(trainer.evaluateWarningLight(1.2, threshold), 'warning');
  assert.equal(trainer.evaluateWarningLight(0.69, threshold), 'working');

  // Non-finite inputs safely return working
  assert.equal(trainer.evaluateWarningLight(NaN, threshold), 'working');
  assert.equal(trainer.evaluateWarningLight(Infinity, threshold), 'working');
  assert.equal(trainer.evaluateWarningLight(-Infinity, threshold), 'working');
  assert.equal(trainer.evaluateWarningLight(0.8, NaN), 'working');
  assert.equal(trainer.evaluateWarningLight(0.8, Infinity), 'working');
});

test('MMC-03 (D-07): stepInertialSample is deterministically repeatable with exact frame-0 anchor and 1-step trapezoidal identity', () => {
  const samples = [
    [0.1, 0.2, 0.05, 0.02],
    [0.3, 1.1, 0.4, 0.04],
    [0.6, 2.4, 0.8, 0.06],
    [0.9, 3.6, 1.2, 0.08],
    [0.7, 2.9, 0.9, 0.10],
    [0.2, 1.0, 0.3, 0.12],
    [-0.3, -1.2, -0.4, 0.14],
    [-0.8, -3.5, -1.1, 0.16],
    [-0.5, -2.1, -0.6, 0.18],
    [-0.1, -0.4, -0.1, 0.20],
  ];

  const run = (level) => {
    const s = trainer.createInertialState();
    return samples.map(([ax, ay, az, ts]) => trainer.stepInertialSample(s, ax, ay, az, true, ts, level));
  };

  // Byte-identical repeatability across independent runs
  const runA = run(1);
  const runB = run(1);
  assert.deepEqual(runA, runB);

  // Frame-0 anchor: aDom = y0 (u=[0,1,0]), zero integration (vDom=0), jerk=0
  assert.equal(runA[0].aDom, samples[0][1]);
  assert.equal(runA[0].vDom, 0);
  assert.equal(runA[0].jerk, 0);

  // Analytic 1-step trapezoidal identity on L5 (aligned along y)
  const sTrap = trainer.createInertialState();
  const f0 = trainer.stepInertialSample(sTrap, 0, 0.2, 0, true, 0.00, 5);
  const f1 = trainer.stepInertialSample(sTrap, 0, 1.2, 0, true, 0.02, 5);
  assert.equal(f0.aDom, 0.2);
  assert.equal(f0.vDom, 0);
  assert.equal(f0.jerk, 0);
  assert.ok(Math.abs(f1.vDom - 0.5 * (0.2 + 1.2) * 0.02) < 1e-12);
});

test('MMC-03 (velocity trigger): ZUPT Kalman estimator is sensitive, drift-bounded, and bias-aware', () => {
  // Set-boundary reset keeps the learned bias but zeroes velocity + covariance.
  const state = trainer.createInertialState();
  assert.equal(state.vKal.v, 0);
  assert.equal(state.vKal.b, 0);

  // Input aligned with the initial PCA axis u = [0, 1, 0] so y == ay directly.
  for (let i = 1; i <= 300; i += 1) {
    trainer.stepInertialSample(state, 0, 2, 0, true, i * 0.02);
  }
  assert.ok(state.vKal.v > 0.1, `steady-state velocity must track constant accel (got ${state.vKal.v})`);

  // ZUPT: after sustained deep quiet (rest between sets), velocity re-anchors to
  // ~0. During the first moments of quiet the prediction step still pushes v with
  // (aDom - b), so the anchor converges over a few seconds; 12 s is enough at L1.
  const t0 = 300 * 0.02;
  for (let i = 1; i <= 600; i += 1) {
    trainer.stepInertialSample(state, 0, 0, 0, true, t0 + i * 0.02);
  }
  assert.ok(Math.abs(state.vKal.v) < 0.01, `ZUPT must re-anchor velocity to ~0 (got ${state.vKal.v})`);

  // Sensitivity ladder monotonicity: peak |v| must INCREASE with level (L1 least
  // sensitive -> L5 no filter), fixing the inverted-ladder regression where
  // higher levels read smaller.
  const A = 1.5;
  const omega = Math.PI; // 2 s period
  let prevPeak = -1;
  for (let level = 1; level <= 5; level += 1) {
    const sens = trainer.createInertialState();
    let peak = 0;
    for (let i = 1; i <= 3000; i += 1) {
      const t = i * 0.02;
      const out = trainer.stepInertialSample(sens, 0, A * Math.sin(omega * t), 0, true, t, level);
      peak = Math.max(peak, Math.abs(out.vDom));
    }
    assert.ok(peak > prevPeak, `L${level} peak ${peak.toFixed(4)} must exceed previous level ${prevPeak.toFixed(4)}`);
    prevPeak = peak;
  }

  // ZUPT must NOT flatten peaks during continuous reps: weak-motion L1 peak must
  // reach >= 0.17 m/s. tau=0.30 s leaky-filter physics caps it at ~0.745x of the
  // theoretical A/omega = 0.255; the pre-fix ZUPT clipping flattened it far more.

  const weak = trainer.createInertialState();
  let weakPeak = 0;
  for (let i = 1; i <= 3000; i += 1) {
    const t = i * 0.02;
    const out = trainer.stepInertialSample(weak, 0, 0.8 * Math.sin(omega * t), 0, true, t, 1);
    weakPeak = Math.max(weakPeak, Math.abs(out.vDom));
  }
  assert.ok(weakPeak >= 0.17, `weak-motion L1 peak ${weakPeak.toFixed(4)} must not be clipped by ZUPT`);

  // Drift safety at L1: constant small bias is absorbed — velocity stays ~0 and
  // b converges to the input residual.
  const drift = trainer.createInertialState();
  let driftLast = null;
  for (let i = 1; i <= 1500; i += 1) {
    driftLast = trainer.stepInertialSample(drift, 0, 0.05, 0, true, i * 0.02, 1);
  }
  assert.ok(Math.abs(driftLast.vDom) <= 0.01, `drift velocity ${driftLast.vDom} must stay ~0`);
  assert.ok(Math.abs(drift.vKal.b - 0.05) <= 0.01, `bias must converge to the residual (got ${drift.vKal.b})`);

  // resetVelocityState zeroes v/P/quiet/aWin but preserves the learned bias.
  const biasBefore = state.vKal.b;
  trainer.resetVelocityState(state);
  assert.equal(state.vKal.v, 0);
  assert.equal(state.vKal.quietDur, 0);
  assert.deepEqual(state.vKal.aWin, []);
  assert.equal(state.vKal.b, biasBefore);
});

test('MMC-03 (canonical ZUPT): MV stationary detector absorbs residual bias, zeroes post-rep tail, and L5 is pure unfiltered integration', () => {
  const dt = 0.02;
  const repDur = 1.4;
  const pauseDur = 0.6;
  const cycle = repDur + pauseDur;
  const A = 3.5;
  const reps = 6;
  const bias = 0.15;
  const totalSec = reps * cycle + 2.0;

  const runRealistic = (level) => {
    const s = trainer.createInertialState();
    const n = Math.round(totalSec / dt);
    let lastRepPeak = 0;
    let pauseAfter350 = 0;
    let endV = 0;
    for (let i = 0; i < n; i += 1) {
      const tRel = i * dt;
      let a = bias;
      if (tRel < reps * cycle) {
        const local = tRel % cycle;
        if (local < repDur) {
          const phi = local / repDur;
          a += A * Math.sin(2 * Math.PI * phi) * Math.sin(Math.PI * phi);
        }
      }
      const out = trainer.stepInertialSample(s, 0, a, 0, true, 100 + tRel, level);
      const av = Math.abs(out.vDom);
      if (tRel < reps * cycle) {
        const local = tRel % cycle;
        if (local < repDur) {
          if (tRel >= (reps - 1) * cycle && av > lastRepPeak) lastRepPeak = av;
        } else if (local >= repDur + 0.35 && av > pauseAfter350) {
          pauseAfter350 = av;
        }
      } else {
        endV = av;
      }
    }
    return { lastRepPeak, pauseAfter350, endV, bEnd: s.vKal.b };
  };

  for (let level = 1; level <= 4; level += 1) {
    const r = runRealistic(level);
    assert.ok(r.endV < 0.01, `L${level} end-of-rest |v| must snap to ~0 (got ${r.endV})`);
    assert.ok(Math.abs(r.bEnd - bias) < 0.03, `L${level} bias must converge to ${bias} (got ${r.bEnd})`);
    assert.ok(r.pauseAfter350 < 0.01, `L${level} inter-rep pause |v| must settle cleanly (got ${r.pauseAfter350})`);
  }

  // L5 is truly unfiltered: pure integration of raw gravity-removed y (no LPF, no leak, no ZUPT, no bias).
  const l5 = runRealistic(5);
  const expectedPureBiasDrift = bias * totalSec;
  assert.equal(l5.bEnd, 0, `L5 must keep bias at 0 (got ${l5.bEnd})`);
  assert.ok(
    Math.abs(l5.endV - expectedPureBiasDrift) < 0.01,
    `L5 end |v| must match pure unfiltered integral ${expectedPureBiasDrift} (got ${l5.endV})`,
  );

  const sPure = trainer.createInertialState();
  let outPure = null;
  for (let i = 0; i <= 50; i += 1) {
    outPure = trainer.stepInertialSample(sPure, 0, 0.5, 0, true, i * 0.02, 5);
  }
  assert.ok(Math.abs(outPure.vDom - 0.5) < 1e-12, `L5 must integrate raw y directly without LPF/leak (got ${outPure.vDom})`);
  assert.equal(sPure.vKal.b, 0);
});

test('MMC-03 (analytic): frame-0 zero integration preserves v0 and tilted-rest !hasLinearAcc stays zero', () => {
  const s = trainer.createInertialState();
  trainer.resetVelocityState(s, 1.5);
  const f0 = trainer.stepInertialSample(s, 0, 4.0, 0, true, 10.0, 5);
  assert.equal(f0.aDom, 4.0);
  assert.ok(Math.abs(f0.vDom - 1.5) < 1e-12);
  assert.equal(f0.jerk, 0);

  // Tilted rest with !hasLinearAcc (both no-gyro and zero-gyro) cancels gravity identically
  const g = 9.80665;
  const theta = Math.PI / 6;
  for (const opts of [null, { gyro: { x: 0, y: 0, z: 0 } }]) {
    const sTilt = trainer.createInertialState();
    for (let i = 0; i <= 50; i += 1) {
      const out = trainer.stepInertialSample(sTilt, 0, g * Math.sin(theta), g * Math.cos(theta), false, i * 0.02, 5, opts);
      assert.ok(Math.abs(out.aDom) < 1e-12, `tilted rest aDom must stay ~0 (got ${out.aDom})`);
      assert.ok(Math.abs(out.vDom) < 1e-12, `tilted rest vDom must stay ~0 (got ${out.vDom})`);
    }
  }
});

test('MMC-03 (analytic): duplicate dt=0 drop, 1 ms burst exactness, and dropout gap re-anchor', () => {
  // Duplicate dt=0 drop
  const sDup = trainer.createInertialState();
  trainer.stepInertialSample(sDup, 0, 2.0, 0, true, 1.00, 5);
  const r1 = trainer.stepInertialSample(sDup, 0, 2.0, 0, true, 1.02, 5);
  assert.ok(Math.abs(r1.vDom - 0.04) < 1e-12);
  const rDup = trainer.stepInertialSample(sDup, 0, 50.0, 0, true, 1.02, 5);
  assert.ok(Math.abs(rDup.vDom - 0.04) < 1e-12);
  const r2 = trainer.stepInertialSample(sDup, 0, 2.0, 0, true, 1.04, 5);
  assert.ok(Math.abs(r2.vDom - 0.08) < 1e-12);

  // 1 ms burst: 100 * 0.001 s at a = 2 m/s^2 => exact 0.2 m/s (no 5 ms floor inflation)
  const sBurst = trainer.createInertialState();
  let burstOut = null;
  for (let i = 0; i <= 100; i += 1) {
    burstOut = trainer.stepInertialSample(sBurst, 0, 2.0, 0, true, i * 0.001, 5);
  }
  assert.ok(Math.abs(burstOut.vDom - 0.2) < 1e-12, `1 ms burst must integrate exact 0.2 (got ${burstOut.vDom})`);

  // Dropout gap re-anchor: no integration across multi-second gap
  const sGap = trainer.createInertialState();
  trainer.stepInertialSample(sGap, 0, 1.0, 0, true, 0.00, 5);
  const preGap = trainer.stepInertialSample(sGap, 0, 1.0, 0, true, 0.02, 5);
  assert.ok(Math.abs(preGap.vDom - 0.02) < 1e-12);
  const atGap = trainer.stepInertialSample(sGap, 0, 5.0, 0, true, 2.02, 5);
  assert.ok(Math.abs(atGap.vDom - 0.02) < 1e-12);
  assert.equal(atGap.jerk, 0);
  const postGap = trainer.stepInertialSample(sGap, 0, 5.0, 0, true, 2.04, 5);
  assert.ok(Math.abs(postGap.vDom - 0.12) < 1e-12);
});

test('MMC-03 (analytic): resolveMotionEventSample session-locks linear at (0,0,0), falls back on null, converts gyro, and normalizes interval', () => {
  const DEG2RAD = Math.PI / 180;

  // Session lock to linear even when stationary (0,0,0)
  const s1 = trainer.resolveMotionEventSample({
    acceleration: { x: 0, y: 0, z: 0 },
    accelerationIncludingGravity: { x: 0, y: 0, z: 9.81 },
    rotationRate: { alpha: 180, beta: 90, gamma: -45 },
    interval: 16,
  }, null);
  assert.equal(s1.valid, true);
  assert.equal(s1.sensorSource, 'linear');
  assert.equal(s1.hasLinearAcc, true);
  assert.equal(s1.ax, 0);
  assert.equal(s1.ay, 0);
  assert.equal(s1.az, 0);
  assert.ok(Math.abs(s1.gyro.x - 90 * DEG2RAD) < 1e-12);
  assert.ok(Math.abs(s1.gyro.y - (-45 * DEG2RAD)) < 1e-12);
  assert.ok(Math.abs(s1.gyro.z - 180 * DEG2RAD) < 1e-12);
  assert.ok(Math.abs(s1.intervalSec - 0.016) < 1e-12);

  // Subsequent zero-acceleration frame stays locked to linear; Safari-style seconds interval preserved
  const s2 = trainer.resolveMotionEventSample({
    acceleration: { x: 0, y: 0, z: 0 },
    accelerationIncludingGravity: { x: 0, y: 0, z: 9.81 },
    interval: 0.016,
  }, s1.sensorSource);
  assert.equal(s2.valid, true);
  assert.equal(s2.sensorSource, 'linear');
  assert.equal(s2.hasLinearAcc, true);
  assert.ok(Math.abs(s2.intervalSec - 0.016) < 1e-12);

  // Null linear acceleration locks to gravity
  const s3 = trainer.resolveMotionEventSample({
    acceleration: { x: null, y: null, z: null },
    accelerationIncludingGravity: { x: 0.3, y: 9.8, z: -0.2 },
    interval: 20,
  }, null);
  assert.equal(s3.valid, true);
  assert.equal(s3.sensorSource, 'gravity');
  assert.equal(s3.hasLinearAcc, false);
  assert.equal(s3.ax, 0.3);
  assert.equal(s3.ay, 9.8);
  assert.equal(s3.az, -0.2);
  assert.ok(Math.abs(s3.intervalSec - 0.02) < 1e-12);
});

test('MMC-03 (analytic): 3D projection invariance, world-frame gyro invariance, and trapezoidal linear-ramp exactness', () => {
  // 3D projection invariance when s.u rotates during stationary coast
  const sRotU = trainer.createInertialState();
  trainer.resetVelocityState(sRotU, 2.0);
  trainer.stepInertialSample(sRotU, 0, 0, 0, true, 0.00, 5);
  const phi = Math.PI / 4;
  sRotU.u = [Math.sin(phi), Math.cos(phi), 0];
  const outU = trainer.stepInertialSample(sRotU, 0, 0, 0, true, 0.02, 5);
  assert.ok(Math.abs(Math.hypot(sRotU.v3[0], sRotU.v3[1], sRotU.v3[2]) - 2.0) < 1e-12);
  assert.ok(Math.abs(outU.vDom - 2.0 * Math.cos(phi)) < 1e-12);

  // World-frame gyro invariance: constant world a_W=[0,1,0] while rotating at pi/2 rad/s about Z
  const omegaZ = Math.PI / 2;
  const dtGyro = 0.002;
  const sGyro = trainer.createInertialState();
  let gyroOut = null;
  for (let i = 0; i <= 500; i += 1) {
    const t = i * dtGyro;
    const ang = omegaZ * t;
    gyroOut = trainer.stepInertialSample(
      sGyro,
      Math.sin(ang),
      Math.cos(ang),
      0,
      true,
      t,
      5,
      { gyro: { x: 0, y: 0, z: omegaZ } }
    );
  }
  assert.ok(Math.abs(gyroOut.vDom - 1.0) < 1e-3, `world-frame gyro vDom must equal 1.0 (got ${gyroOut.vDom})`);

  // Trapezoidal exactness on linear ramp a(t) = 3t over [0, 1] => exact integral = 1.5
  const sRamp = trainer.createInertialState();
  let rampOut = null;
  for (let i = 0; i <= 50; i += 1) {
    const t = i * 0.02;
    rampOut = trainer.stepInertialSample(sRamp, 0, 3 * t, 0, true, t, 5);
  }
  assert.ok(Math.abs(rampOut.vDom - 1.5) < 1e-12, `trapezoidal ramp integral must equal 1.5 (got ${rampOut.vDom})`);
});

test('MMC-03 (analytic): L5 stationary hold preserves v0=2.0 and !hasLinearAcc impulse has zero gravity-LPF rebound', () => {
  // L5 stationary hold with initial velocity v0 = 2.0 (both linear and gravity-included streams)
  for (const [hasLin, az] of [[true, 0], [false, 9.80665]]) {
    const sHold = trainer.createInertialState();
    trainer.resetVelocityState(sHold, 2.0);
    for (let i = 0; i <= 200; i += 1) {
      const out = trainer.stepInertialSample(sHold, 0, 0, az, hasLin, i * 0.02, 5);
      assert.ok(Math.abs(out.vDom - 2.0) < 1e-12, `L5 stationary hold (hasLin=${hasLin}) drifted to ${out.vDom}`);
    }
  }

  // !hasLinearAcc impulse on horizontal phone (gravity on Z): impulse-gated s.g produces zero post-impulse rebound
  const g = 9.80665;
  const A = 4.0;
  const dt = 0.005;
  const stepsImpulse = 100; // 0.5 s => exact integral A * T = 2.0 m/s
  const sImp = trainer.createInertialState();
  trainer.stepInertialSample(sImp, 0, 0, g, false, 0, 5);
  let outAtEnd = null;
  for (let i = 1; i <= stepsImpulse; i += 1) {
    outAtEnd = trainer.stepInertialSample(sImp, 0, A, g, false, i * dt, 5);
  }
  // Transition back to stationary at i = stepsImpulse + 1 completes the symmetric trapezoidal area A * T = 2.0
  const outSettled = trainer.stepInertialSample(sImp, 0, 0, g, false, (stepsImpulse + 1) * dt, 5);
  assert.ok(Math.abs(outSettled.vDom - 2.0) < 1e-12, `impulse integral must equal 2.0 (got ${outSettled.vDom})`);
  for (let i = 2; i <= 200; i += 1) {
    const outRest = trainer.stepInertialSample(sImp, 0, 0, g, false, (stepsImpulse + i) * dt, 5);
    assert.ok(Math.abs(outRest.vDom - 2.0) < 1e-12, `post-impulse rest must not rebound (got ${outRest.vDom})`);
  }
});

test('MMC-06: normalizeExerciseKey trims, lowercases ASCII, and falls back to 未命名動作', () => {
  assert.equal(trainer.normalizeExerciseKey('  Bench Press  '), 'bench press');
  assert.equal(trainer.normalizeExerciseKey('啞鈴臥推 Dumbbell Press'), '啞鈴臥推 dumbbell press');
  assert.equal(trainer.normalizeExerciseKey(''), '未命名動作');
  assert.equal(trainer.normalizeExerciseKey('   \t\n  '), '未命名動作');
  assert.equal(trainer.normalizeExerciseKey(null), '未命名動作');
  assert.equal(trainer.normalizeExerciseKey(undefined), '未命名動作');
});

test('MMC-06: migrateLegacyMmcTemplate promotes legacy objects, preserves byExercise, and handles invalid inputs', () => {
  const legacy = { mu: [[0, 1, 0]], sigma: [[0.2, 0.2, 0.2]], repCount: 4, periodSec: 2.1 };
  const promoted = trainer.migrateLegacyMmcTemplate(legacy);
  assert.deepEqual(Object.keys(promoted.byExercise), ['未命名動作']);
  assert.strictEqual(promoted.byExercise['未命名動作'], legacy);

  const existing = { byExercise: { '啞鈴臥推': legacy, 'bench press': { mu: [[1, 2]] } } };
  const passed = trainer.migrateLegacyMmcTemplate(existing);
  assert.strictEqual(passed.byExercise['啞鈴臥推'], legacy);
  assert.deepEqual(passed.byExercise['bench press'], { mu: [[1, 2]] });

  // Prototype-key tampering guard (T-01.1-01)
  const untrusted = JSON.parse('{"byExercise":{"__proto__":{"polluted":true},"constructor":{"bad":1},"squat":{"mu":[[1]]}}}');
  const safe = trainer.migrateLegacyMmcTemplate(untrusted);
  assert.equal(Object.prototype.hasOwnProperty.call(safe.byExercise, '__proto__'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(safe.byExercise, 'constructor'), false);
  assert.deepEqual(safe.byExercise.squat, { mu: [[1]] });

  assert.deepEqual(trainer.migrateLegacyMmcTemplate(null), { byExercise: {} });
  assert.deepEqual(trainer.migrateLegacyMmcTemplate(undefined), { byExercise: {} });
  assert.deepEqual(trainer.migrateLegacyMmcTemplate([]), { byExercise: {} });
  assert.deepEqual(trainer.migrateLegacyMmcTemplate({ invalid: true }), { byExercise: {} });
});

test('MMC-06: app.sanitizeTemplates preserves both legacy and per-exercise byExercise payloads for cloud sync', () => {
  const legacy = { mu: [[0, 1, 0]], repCount: 3 };
  const perExercise = { byExercise: { 'bench press': legacy, '深蹲': { mu: [[1, 0, 1]], repCount: 5 } } };

  const sanitizedLegacy = app.sanitizeTemplates({ barpath: { repCount: 2 }, mmc: legacy });
  assert.deepEqual(sanitizedLegacy.mmc, legacy);
  assert.deepEqual(sanitizedLegacy.barpath, { repCount: 2 });

  const sanitizedMap = app.sanitizeTemplates({ barpath: null, mmc: perExercise });
  assert.deepEqual(sanitizedMap.mmc, perExercise);
  assert.equal(sanitizedMap.barpath, null);

  assert.deepEqual(app.sanitizeTemplates(null), { barpath: null, mmc: null });
  assert.deepEqual(app.sanitizeTemplates({ barpath: [], mmc: [] }), { barpath: null, mmc: null });
});

test('MMC-06: per-exercise template storage isolates saves/clears, switches cleanly, and migrates legacy localStorage', () => {
  const store = new Map();
  let currentExercise = '';

  const prevLocalStorage = globalThis.localStorage;
  const prevDocument = globalThis.document;

  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
  };
  globalThis.document = {
    getElementById: (id) => (id === 'train-exercise' ? { value: currentExercise } : null),
  };

  try {
    // Lossless legacy migration on read
    const legacyTpl = { mu: [[0.1, 0.5, 0.1]], repCount: 3, periodSec: 2.0 };
    store.set('body_autopilot_templates_v1', JSON.stringify({ barpath: null, mmc: legacyTpl }));
    currentExercise = '   ';
    assert.deepEqual(trainer.getCurrentExerciseMmcTemplate(), legacyTpl);
    assert.equal(trainer.getMmcTemplateForExercise('Squat'), null);

    // Save for Chinese/English mixed exercise name
    const benchTpl = { mu: [[0.2, 0.8, 0.2]], repCount: 4, periodSec: 1.9 };
    currentExercise = '  啞鈴臥推 Dumbbell Press  ';
    trainer.saveCurrentExerciseMmcTemplate(benchTpl);
    assert.deepEqual(trainer.getCurrentExerciseMmcTemplate(), benchTpl);

    // Case-insensitive ASCII + trim lookup matches
    currentExercise = '啞鈴臥推 dumbbell press';
    assert.deepEqual(trainer.getCurrentExerciseMmcTemplate(), benchTpl);

    // Switching to an unrecorded exercise returns null
    currentExercise = 'Cable Fly';
    assert.equal(trainer.getCurrentExerciseMmcTemplate(), null);

    // Save a second exercise without overwriting the first
    const squatTpl = { mu: [[0.4, 1.2, 0.4]], repCount: 5, periodSec: 2.4 };
    currentExercise = 'Squat';
    trainer.saveCurrentExerciseMmcTemplate(squatTpl);
    assert.deepEqual(trainer.getCurrentExerciseMmcTemplate(), squatTpl);
    assert.deepEqual(trainer.getMmcTemplateForExercise('啞鈴臥推 DUMBBELL PRESS'), benchTpl);

    // Clearing one exercise preserves other exercises and legacy entry
    trainer.clearCurrentExerciseMmcTemplate();
    assert.equal(trainer.getCurrentExerciseMmcTemplate(), null);
    assert.deepEqual(trainer.getMmcTemplateForExercise('啞鈴臥推 dumbbell press'), benchTpl);
    assert.deepEqual(trainer.getMmcTemplateForExercise(''), legacyTpl);
  } finally {
    globalThis.localStorage = prevLocalStorage;
    globalThis.document = prevDocument;
  }
});

test('MMC-02: resolveMmcLightState maps all 6 states, resting_off, and unknown fallbacks cleanly', () => {
  assert.equal(trainer.resolveMmcLightState({ mode: 'recording', hasDemo: false }), 'recording');
  assert.equal(trainer.resolveMmcLightState({ mode: 'working', hasDemo: false }), 'working');
  assert.equal(trainer.resolveMmcLightState({ mode: 'warning', hasDemo: true }), 'warning');
  assert.equal(trainer.resolveMmcLightState({ mode: 'resting', hasDemo: true, restLightStyle: 'resting_dim' }), 'resting_dim');
  assert.equal(trainer.resolveMmcLightState({ mode: 'resting', hasDemo: true, restLightStyle: 'resting_off' }), 'resting_off');
  assert.equal(trainer.resolveMmcLightState({ mode: 'resting', hasDemo: true }), 'resting_dim');
  assert.equal(trainer.resolveMmcLightState({ mode: 'no_demo', hasDemo: false }), 'no_demo');
  assert.equal(trainer.resolveMmcLightState({ mode: 'ready', hasDemo: true }), 'ready');
  assert.equal(trainer.resolveMmcLightState({ mode: 'countdown', hasDemo: false }), 'no_demo');
  assert.equal(trainer.resolveMmcLightState({ mode: 'countdown', hasDemo: true }), 'ready');
  assert.equal(trainer.resolveMmcLightState({ mode: 'unknown_mode', hasDemo: false }), 'no_demo');
  assert.equal(trainer.resolveMmcLightState({ mode: 'unknown_mode', hasDemo: true }), 'ready');
  assert.equal(trainer.resolveMmcLightState(), 'no_demo');
});

test('MMC-02: styles.css and trainer.js implement immersive layout, 6-state edge glow timings, reduced motion, and Wake Lock', () => {
  const html = fs.readFileSync(path.join(repoRoot, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(repoRoot, 'styles.css'), 'utf8');
  const js = fs.readFileSync(path.join(repoRoot, 'trainer.js'), 'utf8');

  assert.match(html, /id="mmc-edge-glow"/);
  assert.match(html, /id="train-sub-mmc"[^>]*data-light="no_demo"/);

  assert.match(css, /\.mmc-edge-glow\s*\{[^}]*position:\s*fixed/s);
  assert.match(css, /@keyframes\s+pulse-record/);
  assert.match(css, /@keyframes\s+breathe-green/);
  assert.match(css, /@keyframes\s+flash-amber/);
  assert.match(css, /pulse-record\s+1\.3s/);
  assert.match(css, /breathe-green\s+2\.8s/);
  assert.match(css, /flash-amber\s+0\.28s\s+steps\(2,\s*start\)/);
  assert.match(css, /body\.mmc-immersive/);
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);

  assert.match(js, /'wakeLock'\s+in\s+navigator/);
  assert.match(js, /visibilitychange/);
  assert.match(js, /function\s+requestMmcWakeLock/);
  assert.match(js, /function\s+releaseMmcWakeLock/);
});

test('MMC-04: 開啟訓練 is never disabled in standby and 錄示範 requests iOS permission before 3s countdown', () => {
  const html = fs.readFileSync(path.join(repoRoot, 'index.html'), 'utf8');
  const js = fs.readFileSync(path.join(repoRoot, 'trainer.js'), 'utf8');

  const openBtnMatch = html.match(/<button[^>]*id="mmc-btn-open"[^>]*>/);
  assert.ok(openBtnMatch, '#mmc-btn-open button must exist in index.html');
  assert.doesNotMatch(openBtnMatch[0], /\bdisabled\b/);
  assert.match(html, /id="mmc-btn-demo"/);
  assert.match(html, /id="mmc-countdown-num"/);

  assert.match(js, /function\s+cancelMmcDemoCountdown\s*\(/);
  const demoFnMatch = js.match(/async\s+function\s+startMmcDemoRecording\s*\([^)]*\)\s*\{[\s\S]*?\n  \}/);
  assert.ok(demoFnMatch, 'startMmcDemoRecording must exist in trainer.js');
  const permIdx = demoFnMatch[0].indexOf('ensureMotionPermission');
  const timerIdx = demoFnMatch[0].indexOf('setInterval');
  assert.ok(permIdx >= 0 && timerIdx > permIdx, 'ensureMotionPermission must be invoked before countdown setInterval');
});

test('MMC-05: shouldAutoSaveMmcSet enforces positive finite reps and idempotency', () => {
  assert.equal(trainer.shouldAutoSaveMmcSet({ reps: 0, alreadySaved: false }), false);
  assert.equal(trainer.shouldAutoSaveMmcSet({ reps: -3, alreadySaved: false }), false);
  assert.equal(trainer.shouldAutoSaveMmcSet({ reps: NaN, alreadySaved: false }), false);
  assert.equal(trainer.shouldAutoSaveMmcSet({ reps: Infinity, alreadySaved: false }), false);
  assert.equal(trainer.shouldAutoSaveMmcSet({ reps: 8, alreadySaved: false }), true);
  assert.equal(trainer.shouldAutoSaveMmcSet({ reps: 8, alreadySaved: true }), false);
  assert.equal(trainer.shouldAutoSaveMmcSet(), false);
});

test('MMC-05: glove-friendly controls, post-session summary, and consolidated ⚙️ settings drawer markup/styles', () => {
  const html = fs.readFileSync(path.join(repoRoot, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(repoRoot, 'styles.css'), 'utf8');

  assert.match(html, /id="mmc-session-summary"/);
  assert.match(html, /id="mmc-summary-sets"/);
  assert.match(html, /id="mmc-summary-reps"/);
  assert.match(html, /id="mmc-summary-tut"/);
  assert.match(html, /id="mmc-btn-end"/);
  assert.match(html, /id="mmc-end-hold-fill"/);
  assert.match(html, /id="mmc-btn-toggle-work"/);

  const drawerMatch = html.match(/<aside[\s\S]*?id="mmc-settings-drawer"[\s\S]*?<\/aside>/);
  assert.ok(drawerMatch, '#mmc-settings-drawer must exist in index.html');
  const drawerHtml = drawerMatch[0];
  assert.match(drawerHtml, /id="mmc-motion-canvas"/);
  assert.match(drawerHtml, /id="mmc-cfg-vel-threshold"/);
  assert.match(drawerHtml, /data-rest-style="resting_dim"/);
  assert.match(drawerHtml, /data-rest-style="resting_off"/);
  assert.match(drawerHtml, /id="mmc-rep-table-body"/);

  const toggleHeightMatch = css.match(/\.mmc-btn-toggle-work\s*\{[^}]*min-height:\s*(\d+)px/s);
  assert.ok(toggleHeightMatch, '.mmc-btn-toggle-work min-height must be declared in styles.css');
  assert.ok(Number(toggleHeightMatch[1]) >= 80, `.mmc-btn-toggle-work min-height (${toggleHeightMatch[1]}px) must be >= 80px`);
});

test('MMC quick: shouldRequestMmcWakeLock gates on wanted/visible/supported/sentinel/requesting state', () => {
  const base = {
    wanted: true,
    supported: true,
    visibilityState: 'visible',
    hasSentinel: false,
    requesting: false,
  };
  assert.equal(trainer.shouldRequestMmcWakeLock(base), true);
  assert.equal(trainer.shouldRequestMmcWakeLock({ ...base, wanted: false }), false);
  assert.equal(trainer.shouldRequestMmcWakeLock({ ...base, supported: false }), false);
  assert.equal(trainer.shouldRequestMmcWakeLock({ ...base, visibilityState: 'hidden' }), false);
  assert.equal(trainer.shouldRequestMmcWakeLock({ ...base, hasSentinel: true }), false);
  assert.equal(trainer.shouldRequestMmcWakeLock({ ...base, requesting: true }), false);
  assert.equal(trainer.shouldRequestMmcWakeLock(), false);
  assert.equal(trainer.shouldRequestMmcWakeLock({ wanted: true }), true);
});

test('MMC quick: startMmcWorkoutSession enters immersive and requests Wake Lock before awaiting motion permission', () => {
  const js = fs.readFileSync(path.join(repoRoot, 'trainer.js'), 'utf8');
  const fn = js.match(/async\s+function\s+startMmcWorkoutSession\s*\([^)]*\)\s*\{[\s\S]*?\n  \}/);
  assert.ok(fn, 'startMmcWorkoutSession must exist in trainer.js');
  const body = fn[0];
  const immersiveIdx = body.indexOf('setMmcImmersive(true)');
  const awaitIdx = body.indexOf('await startMotionSensor');
  assert.ok(immersiveIdx >= 0 && awaitIdx > immersiveIdx, 'setMmcImmersive(true) must run synchronously before awaiting startMotionSensor');
  assert.match(body, /if\s*\(!ok\)\s*\{\s*setMmcImmersive\(false\);\s*return;/);
});

test('MMC quick: Wake Lock retries on gesture/visibility/unexpected release and falls back to silent looping video', () => {
  const js = fs.readFileSync(path.join(repoRoot, 'trainer.js'), 'utf8');

  assert.match(js, /function\s+isMmcWakeLockSupported\s*\(/);
  assert.match(js, /function\s+setMmcWakeLockWanted\s*\(/);

  const requestFn = js.match(/async\s+function\s+requestMmcWakeLock\s*\([^)]*\)\s*\{[\s\S]*?\n  \}/);
  assert.ok(requestFn, 'requestMmcWakeLock must exist in trainer.js');
  const requestBody = requestFn[0];
  const requestCallIdx = requestBody.indexOf("navigator.wakeLock.request('screen')");
  const firstAwaitIdx = requestBody.indexOf('await ');
  assert.ok(requestCallIdx >= 0 && requestCallIdx > firstAwaitIdx, 'native wakeLock.request must run synchronously before the first await');
  assert.match(requestBody, /wakeLockRequestId/);
  assert.match(requestBody, /startMmcNoSleepFallback\(\)/);
  assert.match(requestBody, /scheduleMmcWakeLockRetry\(\)/);
  assert.match(requestBody, /addEventListener\('release'/);

  const immersiveFn = js.match(/function\s+setMmcImmersive\s*\([^)]*\)\s*\{[\s\S]*?\n  \}/);
  assert.ok(immersiveFn, 'setMmcImmersive must exist');
  assert.match(immersiveFn[0], /setMmcWakeLockWanted\(true\)/);
  assert.match(immersiveFn[0], /setMmcWakeLockWanted\(false\)/);

  // Demo countdown/recording also holds Wake Lock while actively capturing.
  const demoFn = js.match(/async\s+function\s+startMmcDemoRecording\s*\([^)]*\)\s*\{[\s\S]*?\n  \}/);
  assert.ok(demoFn, 'startMmcDemoRecording must exist');
  const demoWantedIdx = demoFn[0].indexOf('setMmcWakeLockWanted(true)');
  const demoPermissionIdx = demoFn[0].indexOf('await ensureMotionPermission');
  assert.ok(demoWantedIdx >= 0 && demoPermissionIdx > demoWantedIdx, 'demo recording requests Wake Lock before awaiting permission');
  const finishDemoFn = js.match(/function\s+finishMmcDemoRecording\s*\([^)]*\)\s*\{[\s\S]*?\n  \}/);
  assert.ok(finishDemoFn, 'finishMmcDemoRecording must exist');
  assert.match(finishDemoFn[0], /setMmcWakeLockWanted\(false\)/);

  // Gesture + visibility retry wiring.
  assert.match(js, /\[\s*'pointerdown'\s*,\s*'touchstart'\s*,\s*'click'\s*,\s*'keydown'\s*\]/);
  assert.match(js, /retryMmcWakeLockOnGesture/);
  assert.match(js, /wakeLockLastAttemptMs\s*<\s*750/);
  assert.match(js, /addEventListener\(eventName,\s*retryMmcWakeLockOnGesture,\s*\{\s*capture:\s*true,\s*passive:\s*true\s*\}\)/);
  const visBlock = js.match(/document\.addEventListener\('visibilitychange',\s*\(\)\s*=>\s*\{[\s\S]*?\n    \}\);/);
  assert.ok(visBlock, 'visibilitychange handler must exist');
  assert.match(visBlock[0], /document\.visibilityState === 'visible'/);
  assert.match(visBlock[0], /mmcLive\.wakeLockWanted/);
  assert.match(visBlock[0], /requestMmcWakeLock\(\)/);
  assert.match(visBlock[0], /stopMmcNoSleepFallback\(\)/);

  // Silent looping-video fallback (only used when native Wake Lock unavailable/rejected).
  assert.match(js, /MMC_NOSLEEP_WEBM_SRC\s*=\s*'data:video\/webm;base64,/);
  assert.match(js, /MMC_NOSLEEP_MP4_SRC\s*=\s*'data:video\/mp4;base64,/);
  assert.match(js, /video\.id\s*=\s*'mmc-nosleep-video'/);
  assert.match(js, /video\.setAttribute\('playsinline',\s*''\)/);
  assert.match(js, /video\.muted\s*=\s*true/);
  assert.match(js, /video\.loop\s*=\s*true/);
  assert.match(js, /video\.play\(\)/);
  assert.match(js, /video\.pause\(\)/);
});

test('MMC quick: six-state edge glow spreads wider inward while resting_off stays dark', () => {
  const css = fs.readFileSync(path.join(repoRoot, 'styles.css'), 'utf8');
  const ruleFor = (state) => {
    const m = css.match(new RegExp(`\\.mmc-edge-glow\\[data-light="${state}"\\]\\s*\\{([^}]*)\\}`));
    assert.ok(m, `rule for ${state} must exist`);
    return m[1];
  };
  const maxBlur = (text) => {
    const values = [...text.matchAll(/inset\s+0\s+0\s+(\d+)px/g)].map((m) => Number(m[1]));
    return values.length ? Math.max(...values) : 0;
  };

  // All thresholds are strictly above the original prototype radii
  // (no_demo 70, recording 90, ready 76, working 110 peak, warning 140 peak, resting_dim 54).
  assert.ok(maxBlur(ruleFor('no_demo')) >= 110);
  assert.ok(maxBlur(ruleFor('recording')) >= 140);
  assert.ok(maxBlur(ruleFor('ready')) >= 110);
  assert.ok(maxBlur(ruleFor('working')) >= 70);
  assert.ok(maxBlur(ruleFor('warning')) >= 200);
  assert.ok(maxBlur(ruleFor('resting_dim')) >= 80);
  assert.match(ruleFor('resting_off'), /box-shadow:\s*none/);

  // Animated states keep a static box-shadow so reduced-motion still shows their glow.
  for (const state of ['recording', 'working', 'warning']) {
    assert.ok(maxBlur(ruleFor(state)) > 0, `${state} needs a static box-shadow fallback`);
  }

  const keyframeBlock = (name) => {
    const start = css.indexOf(`@keyframes ${name}`);
    assert.ok(start >= 0, `@keyframes ${name} must exist`);
    const end = css.indexOf('\n  }', start);
    assert.ok(end > start, `@keyframes ${name} must be closed`);
    return css.slice(start, end);
  };
  assert.ok(maxBlur(keyframeBlock('pulse-record')) >= 140);
  assert.ok(maxBlur(keyframeBlock('breathe-green')) >= 160);
  assert.ok(maxBlur(keyframeBlock('flash-amber')) >= 200);
  assert.ok(maxBlur(ruleFor('resting_dim')) < maxBlur(ruleFor('warning')));
});
