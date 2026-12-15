# Body Autopilot

手機優先（Mobile-First）的個人減脂與重訓輔助工具，把「記錄、計算、趨勢裁判」外包給系統，讓你專心當執行動作的運動員。

## 目前版本（`v0.1-demo`）
- **無腦上傳**：隨手丟文字／體重／照片進待分析佇列，支援排程或隨選批次解析。
- **重訓儀三大模組**：
  1. 自由重量軌跡量測（觸控模擬 ＋ 鏡頭追蹤）
  2. 組中即時肌肉念動協助（方案 A：MediaPipe Pose 鏡頭骨架抓代償 ＋ 方案 B：DeviceMotion 慣性＋耳機轉折／掉速即時引導）
  3. 四階段動作節拍器 ＋ 組間休息計時
- **趨勢與純數據裁判**：7 日 EMA 體重趨勢、真實 TDEE 估算與彈性週熱量預算重分配。
- **單一設定來源**：支援 Demo 本機台灣食物字典、Google Gemini API 與 OpenAI-Compatible 端點。

## 本地預覽
```bash
python -m http.server 4173
```
開啟 `http://localhost:4173/`（註：手機實機鏡頭與 iOS `DeviceMotionEvent` 需部署至 HTTPS 環境方可授權使用）。

## 部署至 Vercel
將此倉庫推送至 GitHub 後，於 [Vercel](https://vercel.com/new) 匯入即可直接以靜態網站佈署並取得 HTTPS。
