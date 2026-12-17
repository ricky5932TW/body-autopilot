---
quick_id: 261217-nro
slug: kalman-velocity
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

# Quick Task 261217-nro: 更靈敏的速度估計（ZUPT Kalman 濾波器）+ 門檻可調更低

## Problem

延續 261217-mnd：暖黃快閃已改由主軸速度 `vDom` 觸發，但目前用一階洩漏積分器
（τ = 0.30 s）估速度，有兩個問題：

1. **不夠靈敏**：2 秒一次的動作（ω ≈ 3.14 rad/s）下，洩漏積分的峰值增益只有
   `τ/√(1+(ωτ)²) ≈ 69%`，且峰值相位落後 ~0.21 s。真實峰值速度被低估 →
   使用者想把門檻調低時，訊號本身已經縮水，調低也沒有意義。
2. **門檻下限太高**：滑桿目前 0.30–1.50 m/s、預設 0.70。使用者要求能調更低
   （0.10–0.30 m/s 區間），需要估計器在低門檻下仍不受漂移誤觸發。

## Design

**ZUPT-aided 2-state Kalman filter**（取代洩漏積分器，dsp 內聯實作、無新依賴）：

- 狀態 `x = [v, b]`：v = 主軸速度（m/s）、b = 殘餘加速度偏誤（m/s²）。
- 預測：`v⁻ = (v + (aDom − b)·dt)·λ`、`b⁻ = b`，其中 `λ = e^(−dt/τ_leak)`、
  `τ_leak = 1.0 s`（運動段輕洩漏：2 s 動作峰值增益恢復到 ~95%、落後縮到 ~0.09 s；
  漂移上界 `ε·τ_leak` — 0.05 m/s² 偏誤 → 0.05 m/s 有界，低於最低門檻 0.10）。
- ZUPT（零速更新）：當 `|aDom| < max(0.35, 4σ)` **連續 ≥ 0.35 s**
  （`ZUPT_QUIET_SEC`）判定靜止，對 v 施加 `z=0, R=0.02², H=[1,0]` 量測更新，
  同時讓 b 收斂（H_b = −aDom 的間接觀測）。必須「持續」判定：動作中段最大速度時
  `aDom` 會過零，瞬時判定會在每個速度峰上誤觸發 ZUPT、把峰值砍掉。
- Q = `diag((σ·dt)², (0.005·dt)²)`；P0 = `diag(0.05², 0.1²)`；
  2×2 對稱協方差手寫更新（對稱化 + P.vv 下限 1e-8 防退化）。
- Set 邊界（reset / start / toggle rest）：v、P、quietDur 重置，**b 保留**
  （偏誤是裝置特性，跨組有效）。
- PCA 主軸旋轉限制：Oja 更新只在 `mag > 3σ` 時活化，軸漂移緩慢；1D 速度為
  主軸投影量，短時軸旋轉僅造成幅角誤差，ZUPT 每組間歇重新錨定。

**門檻放寬**：`velocityThreshold` clamp 0.10–1.50 m/s（round 0.05 不變）、
滑桿 min 0.10；**預設維持 0.70**（使用者既有設定值 <= 1.5 皆保留），
meter maxScale 2.0 不變。

## Tasks

1. **trainer.js — dsp 狀態與 Kalman**
   - `createInertialState()`：移除 `vDom` 純量欄，新增
     `vKal: { v: 0, b: 0, Pv: 0.0025, Pb: 0.01, Pvb: 0, quietDur: 0 }`。
   - `stepInertialSample()`：ZUPT Kalman 預測+（靜止時）量測更新；回傳
     `{ aDom, vDom: vKal.v, jerk, range }` — **對外介面不變**，黃金向量
     `aDom/jerk/range` 逐位元不變。
   - 新增 export `resetVelocityState(dsp)`（保留 b）：供 set 邊界呼叫。
   - `resetMmcSession`（重建 dsp）照舊；`startMmcWorkoutSession` /
     `toggleMmcWorkRest` 的 `liveVelAbs = 0` 旁加 `resetVelocityState(mmcLive.dsp)`。

2. **trainer.js + app.js — 門檻範圍**
   - `sanitizeMmcConfigLocal` / `sanitizeMmcConfig`：clamp 0.10–1.50。
   - 預設 `velocityThreshold: 0.70` 不變。

3. **index.html + demo-mmc-lights.html — 滑桿**
   - `min="0.3"` → `min="0.1"`（max/step/value 不變）；demo 頁同步。

4. **tests/mmc-phase-01.1.test.mjs**
   - 改寫速度估計測試：ZUPT 靜止收斂（v→0、b→偏誤）、常數加速穩態
     v ≈ aDom·τ_leak、正弦 2 s 週期峰值增益 ≥ 0.9、漂移有界 ≤ ε·τ_leak+1e-3、
     set 邊界重置保留 b。
   - app.js clamp 測試 0.3 → 0.10。

## Verification

- `node --check trainer.js` / `node --check app.js`
- `node --test tests/mmc-phase-01.1.test.mjs`（全部 pass，D-07 不變）
- 手驗：正弦 `aDom = 1.5·sin(2π t/2)` 餵入，|vDom| 峰值 ≈ 1.5·(2/2π)·0.95 ≈ 0.45 m/s
- `git diff --stat` 僅含前列 5 檔
