---
quick_id: 261217-pld
slug: zupt-velocity-clip-fix
date: 2026-12-17
status: planned
type: quick
files_modified:
  - trainer.js
  - tests/mmc-phase-01.1.test.mjs
autonomous: true
---

# Quick Task 261217-pld: 修「沒有速度值」— ZUPT 削峰 + 梯子增益倒掛回歸

## Problem（使用者回報：壞掉了，直接沒有速度值）

實機顯示的速度值過小／近乎零。Node 探針重現並定位兩個根因：

1. **ZUPT 靜止判定吞速度峰值（主因）**：`quietGate` 用 `|aDom| < min(0.6, max(0.35, 2.5σ))`。
   連續動作中每半週期 `aDom` 過零附近低於 gate 的時間窗累積 `quietDur`，
   一旦 ≥ `zuptSec`（L1=0.35s）就對 v 施加 `v=0` 偽量測 — 正好在**速度峰（aDom 過零）**
   附近把速度砍向零。實測 L1 弱動作 3000 樣本中 581 樣本處於 ZUPT 生效狀態。
   這就是「沒有速度值」：速度峰被 ZUPT 持續壓平。
2. **梯子增益倒掛（次因）**：τ 越小峰值衰減越大（L1 1.31× → L4 0.40×），
   使用者把靈敏度往上調（3、4）反而顯示更小值，即使延遲更小，「感覺更沒速度」。

## Fix

1. **ZUPT gate 加入速度活動否定條件**：`quiet` 必須「aDom 小 **且 v 在衰減**」；
   並把 ZUPT 的啟動從 quietDur 純時間改成「quietDur ≥ zuptSec **且 |v| 下降中**」
   — 過零削峰消失。具體：`quietGate = |aDom| < gate && |v| < |vPeak| * 0.5`
   過於 hack；乾淨做法：**ZUPT 量測更新只在 v 預測值與 0 同號（v 在往 0 走）時套用**，
   即 `if (k.quietDur >= zuptSec && (k.v === 0 || Math.sign(k.v) !== Math.sign(aEff)))`。
   動作中 aDom 過零時 aEff 變號、v 與 aEff 同號（v 正在加速反向）→ 不套用 → 峰保留。
   真靜止時 aEff = -b ≈ 0 或極小、v 緩慢衰減 → 條件很快滿足 → 錨定照常。
2. **梯子增益重排**：靈敏度 ↑ 應該 = 顯示值 ↑ + 延遲 ↓。把 τ 遞增反轉：
   - L1（最鈍）：τ=0.30（原 mnd 洩漏積分，峰值 0.69×，延遲 0.3s）
   - L2：τ=0.60
   - L3：τ=1.00（原 nro 現狀）
   - L4：τ=2.00
   - L5（無濾波）：純積分（2.0×，零延遲）
   峰值單調遞增 0.69 → ~0.9 → 1.3 → ~1.7 → 2.0；延遲單調遞減 0.30 → ~0.16 → ~0.09 → ~0.05 → 0。
   ZUPT：L1–L4 保留（0.35s，配合 fix 1 不削峰），L5 off。

## Tasks

1. **trainer.js**
   - ZUPT 更新加符號條件（見上）。
   - `VELOCITY_SENSITIVITY_LEVELS` 重排為 `[0.30, 0.60, 1.00, 2.00, Infinity]`
     （zupt L1–L4 = 0.35、L5 = 0）。
2. **tests/mmc-phase-01.1.test.mjs**
   - golden vectors 期望值重捕（τ 變了）。
   - 新增回歸測試：連續 2s 正弦 60s，L1–L5 的 |v| 峰值**單調遞增**；
     ZUPT 削峰回歸（弱動作 L1 峰值 ≥ 0.8× 理論 A/ω）；深靜止錨定照常。
3. 手驗五段 |v| 分佈與延遲。

## Verification

- `node --check trainer.js`
- `node --test tests/mmc-phase-01.1.test.mjs`
- 五段峰值單調遞增；弱動作 L1 峰值不再被砍半
