---
quick_id: 261217-ou1
slug: sensitivity-ladder
date: 2026-12-17
status: complete
type: quick
commit: 1e1df62
files_modified:
  - trainer.js
  - app.js
  - index.html
  - demo-mmc-lights.html
autonomous: true
---

# Quick Task 261217-ou1 Summary: 五段速度估計靈敏度預設

## What Changed

設定抽屜新增「速度估計靈敏度」五段 pill（新設定鍵 `velocitySensitivity`，1–5，
預設 1 = 現狀），即時切換 ZUPT Kalman 估計器的濾波強度：

| Level | τ_leak | ZUPT | 實測（2s 正弦）|
|-------|--------|------|----------------|
| 1 最鈍 | 1.00 s | 0.35 s | 峰值 1.31×、延遲 ~420ms（現狀）|
| 2 | 0.60 s | 0.30 s | 峰值 1.06×、延遲 ~360ms |
| 3 | 0.35 s | 0.22 s | 峰值 0.97×、延遲 ~240ms |
| 4 | 0.15 s | off | 峰值 0.40×、延遲 ~160ms（幾乎即時，門檻需同步調低）|
| 5 無濾波 | ∞（純積分）| off | 峰值 2.00×、零濾波延遲（漂移自負）|

設計語意：**靈敏度 = 延遲遞減**（顯示更快跟上動作）；L4 峰值較小是 τ 小的濾波器
物理（與 mnd 之前 0.30s 只有 69% 同理），靠使用者調低門檻補償；L5 純積分增益
最高但無 ZUPT 錨定，b 凍結在 0、漂移靠重力去除。`stepInertialSample` 新增
可選參數 `sensitivity`（預設 1，既有 golden vectors 測試逐位元不變）。

## Implementation Notes

- `VELOCITY_SENSITIVITY_LEVELS` 常數表（trainer.js L307–314）；Level 5 分支跳過
  Kalman covariance 傳播（純積分下無意義）；ZUPT off 分支跳過 quiet 計分。
- sanitize 鏡像：trainer `int 1–5 預設 1`；app.js `clamp(1,5) round`、fallback 保留、
  `isDefaultMmcConfig` 比對。
- UI：五段 pill `[data-vel-sens]`（index + demo 同步），hint 說明各級取捨。

## Debugging Journey

1. **edit_file 災難**：修改 app.js sanitize 時，單行 target 的「全部替換」語意
   反覆繁殖重複宣告（`const velocitySensitivity` × 5、`sanitizeTemplates` × 3），
   `node --check` 連續失敗。最終用 Node 腳本以函數邊界為錨點一次性重建
   `sanitizeTemplates` 區塊（markers: `function sanitizeTemplates` →
   `function isDefaultMmcConfig`），語法恢復、18 tests 全 pass。
   教訓：**多行結構性修改不要用單行 target 的 edit_file**。
2. **峰值非單調不是 bug**：L1→L4 峰值遞減（τ 遞減的濾波物理），L5 跳升 2.0×
   （無衰減）。「靈敏」的使用者體感主導因素是延遲（420→160ms），以 UI hint 說明。

## Verification（真實執行）

- `node --check trainer.js` / `node --check app.js` ✅
- `node --test tests/mmc-phase-01.1.test.mjs` → **18 pass / 0 fail** ✅
- 手驗五段：L1 0.626 / L2 0.506 / L3 0.462 / L4 0.191 / L5 0.953 m/s 峰值；
  延遲 420/360/240/160/~0 ms 單調遞減（L5 量測受跨週期 lag 搜索干擾，以設計
  語意為準：純積分無濾波延遲）
- `sanitizeMmcConfig` 邊界：0→1、7→5、2.7→3、'x'→1、3→3 ✅

## Commits

- `1e1df62` feat(mmc): five-level velocity estimator sensitivity presets (1 smoothest to 5 raw integration)

## Notes for Future Sessions

- 健身房實測順序建議：預設 1 → 黃燈太慢亮 → 3 → 仍慢 → 5（同時觀察漂移；
  若 5 漂移誤觸發，回 4 並把門檻調低 0.1–0.2）。
- L4/L5 的 b 凍結於 0：若實機重力殘餘大，可考慮讓 L4 保留極低頻 ZUPT（zupt: 2.0s）
  作為 L4.5 未來選項。
