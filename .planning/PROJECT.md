# Body Autopilot

## What This Is

手機優先（Mobile-First）的個人減脂與重訓自動駕駛工具（Body Autopilot）。透過將「記錄者、分析師、裁判」三個心智負擔外包給系統，讓使用者在減脂與重訓過程中只需專心當執行動作的運動員，擺脫外觀焦慮與每日熱量愧疚感。

## Core Value

以低摩擦上傳與純數據週期裁判取代主觀焦慮，並在重訓當下透過免盯螢幕的即時聽覺／感測回饋穩定發力品質。

## Requirements

### Validated

- ✓ 無腦上傳與待分析佇列（文字／照片／體重，支援排程標記與一鍵分析） — `v0.1-demo`
- ✓ 彈性週熱量預算自動重分配 ＋ 每日蛋白質與運動保底不扣吃回卡 — `v0.1-demo`
- ✓ 7 日 EMA 體重趨勢圖表 ＋ MacroFactor 風格真實 TDEE 估算裁判 — `v0.1-demo`
- ✓ 單一設定來源與透明推理參數預覽（Demo 本機字典 / Gemini API / OpenAI-Compatible） — `v0.1-demo`
- ✓ 重訓儀追蹤與感測引擎重構：PyrLK 光流槓鈴軌跡追蹤（支援前後鏡頭切換、衰減中心線與加速度著色）、自適應加速度計 ＋ RecoFit DSP 分段 ＋ 示範樣板評分（移除 MediaPipe 與預設動作清單） — `v0.2-trainer-sync`
- ✓ 前端 GIF 動作歸檔（Median-Cut 量化 ＋ Floyd-Steinberg 抖動 ＋ 日期戳記） — `v0.2-trainer-sync`
- ✓ 本地優先模式與快速 AI 切換 ＋ 自動排程器（Auto-Scheduler） — `v0.2-trainer-sync`
- ✓ 輕量雲端狀態同步（Vercel Private Blob `/api/state`） — `v0.2-trainer-sync`

### Active

- [ ] **Phase 1**: 已完成 Vercel HTTPS（`https://body-autopilot.vercel.app`，啟用 SSO 保護）與 Private Blob（`body-autopilot-store` / `/api/state`）部署；待釘選為手機 PWA 並帶進健身房實測 2–3 天驗證新版 PyrLK ＋ 加速度計引擎與真實痛點
- [ ] **Phase 2**: 狀態持久化已先以 Vercel Private Blob 落地輕量版，後續視資料規模決定是否遷移至 Turso／Supabase，並實作後端定時 Cron 與安全 AI API Route

### Out of Scope

- 外接硬體 sEMG 肌電貼片整合 — 手機瀏覽器不具備硬體驅動且加重配戴負擔，改用光流軌跡與慣性／速度代理指標
- 強迫每日手動精算克數與社群排行榜 — 違背減輕焦慮與無腦執行初衷

## Context

- 使用者為個人減脂與自由重量訓練者（BMI ~25），目標是消除日常算熱量與外觀評價的心理耗損。
- 已從 `v0.1-demo` 演進至 `v0.2-trainer-sync`，新增 `barpath-tracker.js`、`signal-template.js`、`gif-encoder.js` 與 `api/state.mjs`（`@vercel/blob`）。
- 關鍵瀏覽器限制：手機實機的 WebRTC 相機（`getUserMedia`）與 iOS `DeviceMotionEvent.requestPermission()` 強制要求 HTTPS 安全來源，必須透過 Vercel 等 HTTPS 網址才能實機測試。

## Constraints

- **No Artificial LLM Caps or Silent Truncation**: 絕不寫死 `maxOutputTokens`、工具步數上限或對輸入截斷。
- **Zero Hidden LLM Overrides**: 所有採樣與推理參數需公開可調並於 UI 即時預覽請求內容，不得私自注入隱藏覆寫（如 `thinking: false`）。
- **Single-Source Settings UX**: 每類設定僅能存在於單一分頁，避免重複欄位。
- **Frontend Visual Craft**: 維持瑞士運動科學淺色高對比色票（`#F7F8FA`、`#2B6E4E`、`#C47A2C`、`#3B6E8C`）與 `tabular-nums`，禁止暗黑霓虹或發光陰影。

## Key Decisions

| Decision | Rationale | Outcome |
|----------|-----------|---------|
| 手機優先單欄殼層（max-width 460px） | 健身房單手操作與隨時丟紀錄為主場景 | ✓ Good |
| 以 PyrLK 光流 ＋ 自適應加速度計／RecoFit DSP 取代 MediaPipe 與預設動作清單 | 降低手機端運算與架設門檻，並以示範樣板評分與 GIF 歸檔支援任意自由重量動作 | ✓ Good |
| 先以 Vercel Private Blob (`/api/state`) 落地輕量雲端同步 | 讓跨裝置狀態同步先行可用，後續視資料規模再決定是否升級 Turso／Supabase | ✓ Good |
| 先部署 Vercel HTTPS 與 Private Blob 實測再建完整後端 Cron 與 AI 路由 | 避免未經健身房實測即過度開發資料庫與排程 | ✓ Deployed (gym validation pending) |

---
*Last updated: 2026-12-16 after v0.2-trainer-sync milestone*
