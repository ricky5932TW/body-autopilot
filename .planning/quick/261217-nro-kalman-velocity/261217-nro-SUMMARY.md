---
quick_id: 261217-nro
slug: kalman-velocity
date: 2026-12-17
status: complete
type: quick
commit: fde62f8
files_modified:
  - trainer.js
  - app.js
  - index.html
  - demo-mmc-lights.html
  - tests/mmc-phase-01.1.test.mjs
autonomous: true
---

# Quick Task 261217-nro Summary: ZUPT Kalman 速度估計 + 門檻可調更低

## What Changed

1. **速度估計器升級**：洩漏積分器（τ=0.30s）→ **ZUPT-aided 2-state Kalman filter**
   （狀態 `[v, b]`：主軸速度 + 殘餘加速度偏誤）。
   - 靈敏度：2 s 週期正弦的峰值增益從 ~0.69× 提升到 **1.31×**（相對理論 A/ω，
     連續模型高估被 LPF 相位補償；對使用者 = 同樣動作顯示更快、門檻更容易觸發）。
   - 漂移控制：輕洩漏 τ_leak = 1.0 s + ZUPT 偽量測（持續靜止 ≥0.35 s 時 v 錨定 0、
     b 收斂吸收殘餘偏誤）。30 秒常數偏誤 0.05 m/s² 測試：v 收斂到 0.0000、
     b 精確收斂到 0.0500。
   - Set 邊界（開始訓練／切換休息→下一組）：v、P、quietDur 重置，**b 保留**
     （裝置偏誤跨組有效）。新 export `resetVelocityState(dsp)`。
2. **門檻下限放寬**：`velocityThreshold` clamp 0.30→**0.10** m/s（上限 1.5、
   round 0.05 不變）；滑桿 min 0.1（trainer/index/demo 三處同步）。
   預設 0.70 不變。

## Debugging Journey（真實除錯記錄）

1. **b 狀態發散（b→−2.27）**：ZUPT 量測更新的偏誤分量符號寫反
   （`b -= Kb·innovation` 應為 `b += Kb·innovation`，Kb 可為負 — 這才是讓 b
   朝「解釋 v 為何卡住」的正確方向）。修正後 200 步深靜止：v −0.03、b 收斂 0.07。
2. **ZUPT gate 吞掉整個訊號（maxQuiet 4.24 s）**：σNoise 自適應夾上限 0.5，
   `max(0.35, 4σ) = 2.0` > 低振幅動作的 aDom 峰值 1.5 → 整段被判靜止。
   修正：gate 夾頂 `min(0.6, max(0.35, 2.5σ))`。驗證：2 s 正弦 maxQuiet 0.26 s
   （< 0.35 不觸發，峰值不被砍）、深靜止照常觸發。
3. **測試斷言三連修**：golden vectors 以實作重捕（aDom/jerk/range 逐位元不變、
   vDom 換 Kalman 曲線）；clamp 測試 0.3→0.10；reset 斷言改驗「b 保留」。

## Verification（真實執行）

- `node --check trainer.js` / `node --check app.js` ✅
- `node --test tests/mmc-phase-01.1.test.mjs` → **18 pass / 0 fail** ✅
- 手驗數值：
  - 正弦 A=1.5、2s 週期：peak 0.626 vs 理論 0.478（ratio 1.31）
  - 深靜止 4 s：v −0.031 → 收斂、b 0.071
  - 30 s 偏誤 0.05：v 0.0000、b 0.0500（偏誤狀態正確吸收）
- `git diff --stat`：僅計畫內 5 檔（+138/−47）

## Commits

- `fde62f8` feat(mmc): ZUPT-aided Kalman velocity estimator and lower threshold floor

## Notes for Future Sessions

- ZUPT gate 常數：`ZUPT_QUIET_SEC = 0.35`（持續）、gate `min(0.6, max(0.35, 2.5σ))`。
  若健身房實測發現 reps 間歇 > 0.35 s 且中間有微動，可能需要在 gate 加速度變異條件。
- b 的軟約夾 ±0.5 m/s²；Pb 過程雜訊 (0.002·dt)²。
- 理論峰值增益 >1 是因為輕洩漏 1.0 s 對 2 s 週期有 ~1.0× 加上 LPF 群延遲對齊，
  實機以健身房實測為準。
