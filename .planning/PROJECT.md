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
- ✓ 重訓儀三大模組：自由重量軌跡追蹤、組中即時肌肉念動協助（MediaPipe Pose ＋ 慣性耳機雙模式）、4 階段節拍器 — `v0.1-demo`
- ✓ 單一設定來源與透明推理參數預覽（Demo 本機字典 / Gemini API / OpenAI-Compatible） — `v0.1-demo`

### Active

- [ ] **Phase 1**: 部署靜態版至 HTTPS（Vercel）並釘選為手機 PWA，帶進健身房實測 2–3 天驗證真實痛點
- [ ] **Phase 2**: 升級 Next.js App Router ＋ Turso／Supabase 雲端儲存 ＋ 後端定時 Cron 與安全 AI API Route

### Out of Scope

- 外接硬體 sEMG 肌電貼片整合 — 手機瀏覽器不具備硬體驅動且加重配戴負擔，改用姿態骨架與慣性／速度代理指標
- 強迫每日手動精算克數與社群排行榜 — 違背減輕焦慮與無腦執行初衷

## Context

- 使用者為個人減脂與自由重量訓練者（BMI ~25），目標是消除日常算熱量與外觀評價的心理耗損。
- 已完成本地零建置純前端原型 `v0.1-demo`（`index.html`、`styles.css`、`app.js`、`trainer.js`），並在 `390x844` 手機視窗通過瀏覽器互動驗證。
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
| 肌肉念動改為雙模式組中即時耳機介入 | 組前打勾／組後自評無法在發力當下糾正代償 | ✓ Good |
| 先靜態部署 HTTPS 實測再建 Next.js 後端 | 避免未經健身房實測即過度開發資料庫與排程 | — Pending |

---
*Last updated: 2026-12-15 after v0.1-demo milestone & GSD initialization*
