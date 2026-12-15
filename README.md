# Body Autopilot

手機優先（Mobile-First）的個人飲食、體重與重訓紀錄工具。

## 功能模組
- **飲食與體重紀錄**：支援文字、體重與照片紀錄；可設定儲存時立即計算，或依排程自動整理（每日 22:00、每 3 天、每週日 21:00）。
- **重訓儀三大模組**：
  1. 自由重量軌跡量測（觸控模擬 ＋ 鏡頭追蹤：jsfeat PyrLK + Forward-Backward 驗證 + ZNCC 重鎖定 + 2D Kalman + One-Euro 濾波）
  2. 慣性加速度即時輔助（DeviceMotion 線性加速度去重力、Oja 主軸投影、自適應雜訊門檻與自動動態範圍波形）
  3. 四階段動作節拍器 ＋ 組間休息計時
- **趨勢與每週統計**：7 日移動平均（EMA）體重趨勢、每日熱量與蛋白質紀錄、TDEE 估算與週預算調整。
- **解析引擎設定**：支援離線範例台灣食物字典、Google Gemini API 與 OpenAI-Compatible 端點。

## 本地預覽
```bash
python -m http.server 4173
```
開啟 `http://localhost:4173/`（註：手機實機鏡頭與 iOS `DeviceMotionEvent` 需部署至 HTTPS 環境方可授權使用）。

## 部署至 Vercel
將此倉庫推送至 GitHub 後，於 [Vercel](https://vercel.com/new) 匯入即可直接以靜態網站佈署並取得 HTTPS。
