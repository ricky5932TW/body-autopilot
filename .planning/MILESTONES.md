# Milestones: Body Autopilot

## v0.2-trainer-sync (2026-12-16)
- **Commit Range:** `fae79a2..5d9b9e2` (6 commits)
- **Summary:** 移除 MediaPipe 與預設動作清單，重構訓練追蹤引擎並導入輕量雲端同步。
- **Key Deliverables:**
  - **Bar-Path 追蹤 (`barpath-tracker.js`)：** 以 PyrLK 光流追蹤取代 MediaPipe 與觸控模擬，支援前後鏡頭切換、衰減中心線與加速度著色。
  - **感測器與訊號分析 (`signal-template.js`)：** 新增自適應加速度計、RecoFit DSP 分段演算法與示範樣板評分（Template Scoring）。
  - **GIF 動作存檔 (`gif-encoder.js`)：** 支援 Median-Cut 量化、Floyd-Steinberg 抖動演算法與日期戳記。
  - **雲端同步 (`api/state.mjs`)：** 透過 `@vercel/blob` (^2.9.0) 實作 `/api/state` Private Blob 狀態讀寫。
  - **UX 與排程：** 預設切換為本地模式並提供快速 AI 切換、新增自動排程器（Auto-Scheduler）並精簡介面文案與樣式。

## v0.1-demo (2026-12-15)
- **Commit:** `fae79a2`
- **Summary:** 初始化 Body Autopilot 純前端原型與 GSD `.planning/` 規劃架構。
