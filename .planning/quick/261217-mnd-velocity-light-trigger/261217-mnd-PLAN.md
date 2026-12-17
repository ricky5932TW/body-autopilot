---
quick_id: 261217-mnd
slug: velocity-light-trigger
date: 2026-12-17
status: planned
type: quick
files_modified:
  - trainer.js
  - app.js
  - index.html
  - demo-mmc-lights.html
  - tests/mmc-phase-01.1.test.mjs
autonomous: true
---

# Quick Task 261217-mnd: 光校（暖黃快閃）觸發改為速度而非加速度

## Problem

MMC 訓練模式的「動作太快」暖黃色快閃警示，目前以主軸加速度 `aDom`（m/s²，
7Hz LPF + Oja PCA 主軸投影）對固定門檻（預設 3.5 m/s²，滑桿 1.5–8.0）比較觸發。
使用者需求：**警示應該由移動速度（m/s）觸發，不是加速度** —— 動作「快」（速度超標）
才亮黃燈提醒放慢，而不是爆發式加速度。

## Trigger chain (current → target)

```
ingestAccelerationSample (L1515)
  → stepInertialSample (L285) 純 DSP：去重力 → Oja 主軸 y → 7Hz LPF → aDom； jerk
  → liveAbs = |aDom|                        ← 改：新增 vDom（主軸速度，m/s）
  → evaluateWarningLight(aDom, accelThreshold)   ← 改：evaluateWarningLight(vDom, velocityThreshold)
  → setMmcLightMode('warning' | 'working')
```

## Tasks

1. **trainer.js — 洩漏積分器與觸發改速度**
   - `createInertialState()`（L266）新增 `vDom: 0`。
   - `stepInertialSample()`（L285）：在 aDom LPF 之後，對 `aDom` 做一階洩漏積分：
     `vDom = vDom * exp(-dt/tau) + aDom * (1 - exp(-dt/tau)) * tau`
     （連續極限：`dv/dt = (aDom - vDom)/tau`，精確離散解；`tau = 0.30 s`，
     對應 ~0.53 Hz 轉折，保留典型動作速度峰、壓低殘餘重力偏移的漂移）。
     回傳值新增 `vDom`（m/s）。`jerk`/`aDom`/`range` 計算不動。
   - `evaluateWarningLight(vDom, threshold)`（L53）：語意改為速度（實作不變，
     `Math.abs(vDom) >= threshold`，NaN/Infinity 安全路徑保留）。
   - `ingestAccelerationSample`（L1515–1528）：`liveVelAbs = |vDom|`；存
     `mmcLive.liveVelAbs`（取代 `liveAccelAbs`，全檔 5 個引用點同步更名，
     L427/L705/L838/L1448/L1844/L1863/L1521）；working/warning 分支改用
     `evaluateWarningLight(s.vDom, mmcLive.config.velocityThreshold)`。
   - `applyMmcConfigChange`（L2631）：重估用 `mmcLive.liveVelAbs`。
   - `updateMmcAccelMeter` → 更名 `updateMmcVelMeter`（L722–740）：尺度 max 2.0 m/s、
     小數 2 位、文案「即時 X m/s」「門檻 Y m/s」。
   - `renderMmcStage` warning 文案（L851）：「速度 X m/s ≥ 門檻 Y m/s，放慢控制」。
   - 設定淨化 `sanitizeMmcConfigLocal`（L663–678）：讀 `src.velocityThreshold`，
     clamp 0.3–1.5 m/s、round 0.05；**忽略舊鍵 `accelThreshold`**（單位不相容，
     m/s² 數值不可重用為速度門檻，避免 3.5 m/s² 誤判為永遠超標）；新增
     `velocityThreshold` 欄位；`DEFAULT_MMC_CONFIG`（L245）改 `velocityThreshold: 0.70`。
   - Set 邊界重置（L1844、L1863）：`liveVelAbs = 0` 並同步 `mmcLive.dsp.vDom = 0`
     （`resetMmcSession` L1443–1450 已整顆重建 dsp，涵蓋）。

2. **app.js — 雲端同步設定淨化鏡像**
   - `DEFAULT_MMC_CONFIG`（L11–18）：`accelThreshold: 3.5` → `velocityThreshold: 0.70`。
   - `sanitizeMmcConfig`（L124–147）：改讀 `velocityThreshold`，clamp 0.3–1.5、
     round 0.05；舊 `accelThreshold` 不再讀取（直接棄用，單位不相容）。
   - `isDefaultMmcConfig`（L159–168）：比對 `velocityThreshold`。

3. **index.html — 設定抽屜與 meter 文案**
   - L404 label：`暖黃色快閃門檻（提醒慢一點）` → `暖黃色快閃速度門檻（提醒慢一點）`。
   - L405/L329 初始文字：`3.5 m/s²` → `0.70 m/s`；`門檻 3.5 m/s²` → `門檻 0.70 m/s`。
   - L407 slider：`min="1.5" max="8.0" step="0.1" value="3.5"` →
     `min="0.30" max="1.50" step="0.05" value="0.70"`。
   - L408 hint：「即時加速度超過此固定門檻時…」→
     「即時動作速度超過此固定門檻時，邊框會以暖黃色快閃提醒；低於門檻時恢復綠燈緩閃。」
   - L328 初始 `即時 0.0 m/s²` → `即時 0.00 m/s`。

4. **demo-mmc-lights.html — 獨立示範頁同語意**
   - 模擬狀態 `state.accel` 語意改為速度 m/s（欄位名不動，避免無謂擴散）；
     預設 `threshold: 0.70`、`accel: 0.35`（若有預設值定義處）。
   - L780–795 顯示鏈：`toFixed(1)` → `toFixed(2)`、單位字串 `m/s²` → `m/s`、
     meter maxScale 8.0 → 2.0。
   - L830 warning 文案：`速度 X m/s ≥ 門檻 Y m/s，放慢控制`。
   - L843/851–855 自動模擬微調幅度改為速度尺度（如 ±0.25）。
   - L135 註解、L607/649 提示文案改「速度」語意。
   - L702「模擬即時加速度」→「模擬即時速度」；L943–956 slider 事件改 min/max/step
     0.30–1.50/0.05（若 HTML slider 屬性同源）。

5. **tests/mmc-phase-01.1.test.mjs — 門檻與積分器驗證**
   - MMC-03 app.js 區塊（L28–57）：改驗 `velocityThreshold`（default 0.70、
     clamp 0.3/1.5、round 0.05、非法輸入 fallback、fallback base 保留）。
   - MMC-03 evaluateWarningLight 邊界（L59–77）：閾值改 0.70（速度尺度），
     語意不變（abs、零滯留、非有限安全）。
   - MMC-03 (D-07) stepInertialSample 黃金向量（L79–112）：`aDom/jerk/range`
     期望值不變；每筆追加 `vDom` 期望值（以洩漏積分器封閉解遞推計算後填入）。
   - 新增速度積分單元測試：`vDom` 逐步遞推 = `v*(1-e^(-dt/tau))*tau` 累加、
     `tau=0.30`；常數加速輸入的穩態檢查。

## Verification

- `node --check trainer.js` / `node --check app.js`
- `node --test tests/mmc-phase-01.1.test.mjs`
- `grep -n "m/s²" trainer.js app.js index.html demo-mmc-lights.html` → MMC 相關行零殘留
  （其他模組如 barpath 峰值加速度 KPI 不在本次範圍）
- `git diff --stat` 僅含前列 5 個檔案
