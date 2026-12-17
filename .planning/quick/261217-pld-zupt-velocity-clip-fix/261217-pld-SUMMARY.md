---
quick_id: 261217-pld
slug: zupt-velocity-clip-fix
date: 2026-12-17
status: complete
type: quick
commit: 593e082
files_modified:
  - trainer.js
  - tests/mmc-phase-01.1.test.mjs
autonomous: true
---

# Quick Task 261217-pld Summary: 修「沒有速度值」回歸

## Root Cause（兩層）

1. **ZUPT 削峰（主因，nro 就存在、ou1 放大）**：`quietGate` 只看 `|aDom|`，
   連續動作每半週期 `aDom` 過零附近低於 gate，`quietDur` 累積 ≥ 0.35s 後
   ZUPT 對 v 施加 `v=0` 偽量測 — 正好在速度峰把讀值砍平。實測弱動作
   581/3000 樣本處於 ZUPT 生效狀態，速度峰被壓到接近零。
2. **梯子增益倒掛（ou1 引入）**：τ 遞減（1.0→0.15）使峰值 1.31×→0.40×
   單調**遞減** — 使用者往高級調「更靈敏」反而讀值更小。

## Fix

1. **ZUPT settling gate**：只在 v 「真的在歸零」時錨定 —
   `settling = v==0 || sign(v)≠sign(aEff) || |v| ≤ |aEff|·τ_leak + 0.02`。
   - 動作速度峰：|v| ≫ |aEff|·τ（0.45 vs 0.135）→ 不觸發 → 峰保留。
   - 真靜止：v 收斂到洩漏穩態 |aEff|·τ（漂移高原）→ 觸發 → b 吸收偏誤
     （L1 漂移 0.05 m/s² 30s 後 v=0.00001、b=0.04998）。
   - 中間除錯：第一版只加符號條件，結果「真靜止但 b=0、aEff=+0.05」時
     sign(v)==sign(aEff) 永遠不錨定（v 卡在 0.0145、b 恆 0）— 高原條件補上。
2. **梯子重排（τ 遞增）**：L1 τ=0.30 → L2 0.60 → L3 1.00 → L4 2.00 →
   L5 純積分。峰值 0.334 → 0.506 → 0.626 → 0.757 → 0.952 **單調遞增**；
   ZUPT L1–L4 均為 0.35s（含 settling gate），L5 off。

## Verification（真實執行）

- `node --test` → **18 pass / 0 fail**，含三個新回歸斷言：
  - 五段峰值單調遞增（L1 < L2 < ... < L5）
  - 弱動作 L1 峰值 ≥ 0.17 m/s（ZUPT 不再削峰；τ=0.30 濾波物理上限 0.745×）
  - 漂移 b 收斂（0.05 m/s² → b=0.04998、v≈0）
- 12s 組間休息錨定：L1–L4 v → 0.0003–0.003、b 吸收殘餘 ✅
- `node --check trainer.js` ✅
- 已推送 `593e082`

## Notes for Future Sessions

- ZUPT settling 條件的三個子句（零、反號、高原）缺一不可：
  只符號會讓「無偏誤知識的真靜止」永不錨定；只高原會重新引入削峰。
- L1 現在是 τ=0.30（261217-mnd 原洩漏積分手感）；預設 velocitySensitivity=1
  對舊使用者是行為變化（從 τ=1.0 Kalman 變 τ=0.30 洩漏），峰值顯示較小但
  響應快 — 若使用者抱怨「變鈍」，把預設改 3 即回到 nro 手感。
