---
quick_id: 261217-jdx
slug: mmc-wake-lock
status: complete
date: 2026-12-17
commit: 7b60e88
files_modified:
  - trainer.js
  - styles.css
  - tests/mmc-phase-01.1.test.mjs
tags:
  - mmc
  - wake-lock
  - edge-glow
---

# Quick Task 261217-jdx Summary: MMC 訓練防螢幕變暗（Wake Lock 強化）與加寬邊框光暈

## What Changed

### trainer.js — Screen Wake Lock resilience
- **Synchronous acquisition inside user gesture:** `startMmcWorkoutSession()` now calls `setMmcImmersive(true)` before `await startMotionSensor()`, so `navigator.wakeLock.request('screen')` fires synchronously on the button click before iOS' `DeviceMotionEvent.requestPermission()` prompt can consume transient user activation; failed permission restores `setMmcImmersive(false)` and releases the lock. Demo countdown/recording also requests Wake Lock before awaiting permission and releases on finish/cancel/failure.
- **Unified wanted-state lifecycle:** added `wakeLockWanted`, `wakeLockRequesting`, `wakeLockRequestId`, retry timer, and `setMmcWakeLockWanted()`. `setMmcImmersive(true/false)` toggles desired state; `releaseMmcWakeLock()` increments the request id so stale in-flight promises release their sentinel instead of leaking, and user-initiated/auto release paths are distinct.
- **Retries:** document-capture gesture listeners (`pointerdown`, `touchstart`, `click`, `keydown`, passive, 750ms throttle) re-request when wanted without a sentinel; `visibilitychange` re-requests on visible and clears retry timer/pauses fallback on hidden; unexpected sentinel `release` while still wanted starts the fallback immediately and schedules a retry once held >= 1s (avoids loops). Pure exported helper `shouldRequestMmcWakeLock()` gates on wanted/supported/visible/sentinel/requesting.
- **Silent-video fallback:** when `navigator.wakeLock` is unsupported or `request('screen')` rejects (e.g. iOS Low Power Mode / older iOS), lazily creates a 1×1 invisible `<video id="mmc-nosleep-video" playsinline muted loop>` with self-generated 16×16 1fps silent webm+mp4 data URIs and plays it; pauses on release/hidden and stops when native lock succeeds. All failures remain silent and never block workouts.

### styles.css — Wider ambient edge glow
- Widened inset box-shadow blur radii across all six light states (`no_demo`, `recording` keyframes, `ready`, `working` keyframes, `warning` keyframes, `resting_dim`):
  - `no_demo`: 26/70 → 40/120px
  - `recording` (`pulse-record`): 34/90 → 52/150px (dim frame 22/60 → 34/100px)
  - `ready`: 28/76 → 44/124px
  - `working` (`breathe-green`): 18/46 → 28/80px (peak 42/110 → 64/180px)
  - `warning` (`flash-amber`): 56/140 → 84/220px (dim 12/28 → 16/40px)
  - `resting_dim`: 22/54 → 34/86px
- `resting_off` remains `box-shadow: none`.
- Added static base `box-shadow` values for `recording`, `working`, and `warning` so `prefers-reduced-motion: reduce` (which disables animations) still renders their color glow. Keyframe names and timings (1.3s / 2.8s / 0.28s steps(2, start)) unchanged.

### tests/mmc-phase-01.1.test.mjs
- Added `shouldRequestMmcWakeLock` truth-table unit test.
- Added regression assertions for sync immersive/Wake Lock ordering in `startMmcWorkoutSession`, demo recording Wake Lock wiring, gesture/visibility/unexpected-release retries, request-id guard, fallback video attributes/play/pause, and wider edge-glow radii per state/keyframe.

## Verification
- `node --check trainer.js` passed.
- `node --test tests/mmc-phase-01.1.test.mjs`: **17 passed / 0 failed**.
- `git diff -- signal-template.js` empty; `stepInertialSample` DSP function untouched (deterministic 10-sample test still byte-identical).

## Notes
- Physical phone validation still recommended: open `https://body-autopilot.vercel.app` on the target phone, start an MMC workout, confirm screen stays awake through working/rest states and after backgrounding/returning; check Low Power Mode fallback.
- `demo-mmc-lights.html` prototype intentionally left at its original glow radii (historical approved prototype); runtime styles live in `styles.css`.
