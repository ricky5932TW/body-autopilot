---
quick_id: 261217-mnd
slug: velocity-light-trigger
date: 2026-12-17
status: complete
type: quick
commit: 70a59d5
files_modified:
  - trainer.js
  - app.js
  - index.html
  - demo-mmc-lights.html
  - tests/mmc-phase-01.1.test.mjs
autonomous: true
---

# Quick Task 261217-mnd Summary: 光校（暖黃快閃）觸發改為速度而非加速度

## What Changed

MMC 訓練模式的「動作太快」暖黃色快閃警示，觸發變數由主軸加速度 `aDom`（m/s²）
改為**主軸速度 `vDom`（m/s）**：對 7Hz LPF 後的 `aDom` 做一階洩漏積分得到速度，
超過使用者速度門檻才亮黃燈提醒放慢。

## Implementation Notes

- **洩漏積分器**（`stepInertialSample`）：`vDom ← vDom·e^(−dt/τ) + aDom·(1−e^(−dt/τ))·τ`，
  連續極限 `dv/dt = (aDom − vDom)/τ`，`τ = 0.30 s`（~0.53 Hz 轉折）。
  選洩漏積分而非純積分的原因：手機磁吸在器械上，重力殘餘／主軸偏移會產生小常數偏誤，
  純積分會線性漂移到無限大；洩漏積分收斂到有界穩態 `bias·τ`（≤ 0.015 m/s @ 0.05 m/s² 偏誤）。
  回傳值新增 `vDom`，`aDom`/`jerk`/`range` 黃金向量完全不變（D-07 逐位元一致測試通過）。
- **觸發語意**：`evaluateWarningLight(vDom, threshold)` — `|vDom| ≥ threshold` 黃燈、
  否則綠燈，零滯留／零鎖存行為不變；速度在換相（離心→向心）過零時 `abs()` 保證
  兩個方向的速度峰都會被偵測。
- **設定遷移**：新鍵 `velocityThreshold`（m/s，clamp 0.3–1.5、round 0.05、預設 0.70）；
  舊鍵 `accelThreshold`（m/s²）**直接棄用不重用** — 單位不相容，3.5 m/s² 若誤當
  3.5 m/s 會永遠超標。localStorage／雲端舊值在下次 `sanitize` 後自動換成新預設。
- **UI 尺度**：速度 meter max 2.0 m/s、顯示 2 位小數；滑桿 0.30–1.50 step 0.05
  （id 改 `mmc-cfg-vel-threshold`）；warning 文案改「速度 X ≥ 門檻 Y m/s，放慢控制」；
  設定抽屜 hint 改「即時動作速度超過此固定門檻時…」。
- **demo-mmc-lights.html**：獨立示範頁同步語意（預設 0.35/0.70 m/s、模擬 spike
  ±0.25–0.3 m/s 尺度、maxScale 2.0、單位字串全改 m/s）。
- **Set 邊界重置**：`resetMmcSession`（整顆重建 dsp）＋ `startMmcWorkoutSession` /
  `toggleMmcWorkRest`（`liveVelAbs = 0`）。

## Verification

- `node --check trainer.js` ✅
- `node --check app.js` ✅
- `node --test tests/mmc-phase-01.1.test.mjs` → **18 pass / 0 fail** ✅
  - MMC-03 設定測試改驗 `velocityThreshold`（default/clamp/round 0.05/非法輸入/
    fallback 保留），並新增「舊 `accelThreshold` 鍵不得出現在淨化輸出」斷言。
  - D-07 十樣本黃金向量：`aDom`/`jerk`/`range` 逐位元不變，新增 10 個 `vDom` 期望值
    （以實作封閉解遞推捕獲，首樣本手驗：`0.09359…×(1−e^(−0.0667))×0.3 = 0.0018109…`）。
  - 新增積分器性質測試：單步封閉解（<1e-12）、常數加速穩態 `aDom·τ = 0.6 m/s`
    （<1e-4）、常數小偏誤漂移有界（≤ bias·τ+1e-3）。輸入需沿初始 PCA 主軸
    `[0,1,0]`（`[2,0,0]` 與主軸正交會退化為 y≡0 — 測試設計陷阱已記錄）。
- 殘留掃描：`m/s²`/`加速度` 僅剩正確語意（barpath 峰值加速度、加速度計硬體訊息、
  主軸加速度波形標題、示波器觸發門檻）與註解，MMC 觸發鏈零殘留。
- `git diff --stat`：僅計畫內 5 檔（162 insertions / 110 deletions）。

## Commits

- `70a59d5` feat(mmc): warning light triggers on dominant-axis velocity instead of acceleration

## Notes for Future Sessions

- 示波器掃描觸發（`updateMmcScopeTrigger`，`triggerLevel` 對 `aDom`）與 barpath
  峰值加速度 KPI **不在本次範圍**，維持加速度語意。
- 雲端既有設定（含 `accelThreshold`）首次載入即回落 `velocityThreshold = 0.70 m/s`，
  使用者需在健身房實測微調滑桿。
