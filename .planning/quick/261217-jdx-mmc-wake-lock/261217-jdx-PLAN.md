---
quick_id: 261217-jdx
slug: mmc-wake-lock
date: 2026-12-17
status: planned
type: quick
files_modified:
  - trainer.js
  - styles.css
  - tests/mmc-phase-01.1.test.mjs
autonomous: true
---

# Quick Task 261217-jdx: MMC 訓練防螢幕變暗（Wake Lock 強化）與加寬邊框光暈

## Problem

1. `startMmcWorkoutSession()` 先 `await startMotionSensor()`（iOS 會跳出 `DeviceMotionEvent.requestPermission()` 權限視窗）之後才呼叫 `setMmcImmersive(true)` → `requestMmcWakeLock()`，導致 `navigator.wakeLock.request('screen')` 可能在 transient user activation 失效後才發出，被拒絕後又靜默吞掉、無任何重試，訓練中手機螢幕仍會自動變暗。示範倒數／錄製期間也完全沒有 Wake Lock。Wake Lock API 不可用或遭拒（如 iOS 低耗電模式）時沒有替代方案。
2. 六種燈效狀態的 `.mmc-edge-glow` 內陰影光暈半徑偏窄（最外層僅 46–140px），使用者希望顏色光暈向內擴散更廣。

## Tasks

1. **強化 MMC Wake Lock 生命週期與替代方案（trainer.js）**
   - 新增純函式 `shouldRequestMmcWakeLock()` 並匯出，判斷 wanted / supported / visible / 是否已有 sentinel / 是否請求中。
   - `requestMmcWakeLock()` 在函式同步段（第一個 `await` 前）直接呼叫 `navigator.wakeLock.request('screen')`，以保留手勢啟用；以 request id 防止過期 promise 回寫；sentinel 若在仍需要時被系統釋放，啟動替代方案並於持有超過 1 秒後排程重試。
   - `setMmcWakeLockWanted()` / `releaseMmcWakeLock()` 統一管理 native sentinel 與替代方案；`setMmcImmersive()` 進入時設 wanted、離開時釋放。
   - `startMmcWorkoutSession()` 在 `await startMotionSensor()` 之前先同步呼叫 `setMmcImmersive(true)`（失敗時還原 `setMmcImmersive(false)`），讓螢幕鎖定請求與點擊同一個手勢週期。
   - 示範倒數／錄製（`startMmcDemoRecording`、`finishMmcDemoRecording`、取消倒數）也比照要求與釋放 Wake Lock。
   - `visibilitychange` 可見時重新要求、隱藏時清除重試計時器並停止替代影片。
   - 手勢重試：document capture 監聽 `pointerdown` / `touchstart` / `click` / `keydown`，在 wanted 且無 sentinel 時（節流 750ms）重新要求 Wake Lock。
   - 替代方案：當 Wake Lock 不支援或請求被拒時，建立 1×1 隱形靜音 loop `<video id="mmc-nosleep-video" playsinline muted loop>`（內嵌自製 16×16 1fps 黑畫面 webm+mp4 data URI）並 `play()`，結束／隱藏時 `pause()`；native 成功時停止替代影片。全部 silent fail-safe，不影響訓練流程。

2. **加寬六態 `.mmc-edge-glow` 光暈向內擴散（styles.css）**
   - 將 `no_demo`、`recording`（`pulse-record` 0%/100% 與 50%）、`ready`、`working`（`breathe-green` 0%/100% 與 50%）、`warning`（`flash-amber` 0% 與 100%）、`resting_dim` 的 inset box-shadow 半徑加大（外層約 80–220px、內層約 28–84px），保持原色相與透明度；`resting_off` 維持 `box-shadow: none`。
   - 為 `recording`、`working`、`warning` 補上靜態 box-shadow 基礎值，讓 `prefers-reduced-motion` 關閉動畫時仍看得到該狀態光暈。
   - 不更動 `stepInertialSample`、`signal-template.js`、既有 keyframe 名稱與時間（1.3s / 2.8s / 0.28s steps(2, start)）。

3. **測試（tests/mmc-phase-01.1.test.mjs）**
   - `shouldRequestMmcWakeLock` truth table 單元測試。
   - 靜態回歸測試：`startMmcWorkoutSession` 在 `await startMotionSensor` 前同步進入 immersive／要求 Wake Lock；手勢重試 listener；sentinel release 重試；替代影片建立與 play/pause；`setMmcWakeLockWanted` 接線。
   - CSS 光暈測試：解析六態規則的半徑，斷言已加寬（例如外層 ≥ 80px、warning 可達 220px）且 `resting_off` 無陰影、reduced-motion 保留。

## Verification

- `node --test tests/mmc-phase-01.1.test.mjs`
- `git diff -- signal-template.js` 為空；`stepInertialSample` 未被修改。
- 檢查 `trainer.js` 語法（`node --check trainer.js`）。
