# Requirements: Body Autopilot

**Defined:** 2026-12-15
**Core Value:** 以低摩擦上傳與純數據週期裁判取代主觀焦慮，並在重訓當下透過免盯螢幕的即時聽覺／感測回饋穩定發力品質。

## v1 Requirements

### Phase 1: HTTPS Deployment & Real-Gym Validation

- [x] **DEPLOY-01**: User can access the app over Vercel HTTPS (`https://body-autopilot.vercel.app`, Vercel SSO protected, `body-autopilot-store` Private Blob `hkg1` + `BLOB_READ_WRITE_TOKEN` configured and verified for `/api/state`) and install it to the mobile home screen via Web App Manifest
- [ ] **DEPLOY-02**: Browser permissions (`camera`, `accelerometer`, `gyroscope`) work on real mobile devices (iOS Safari / Android Chrome) over HTTPS
- [ ] **GYM-01**: Validate PyrLK optical-flow bar-path tracking, front/rear camera switching, FPS stability, and GIF archive (Median-Cut + Floyd-Steinberg + date stamp) in real gym lighting
- [ ] **GYM-02**: Validate adaptive accelerometer + RecoFit DSP segmentation + demo template scoring and turnaround/runaway voice cues when mounted on body/bench/bar
- [ ] **GYM-03**: Audit real-world Taiwan dining parser gaps and free-weight training workflow friction from 2–3 days of usage

### Phase 01.1: MMC Magnetic Minimalist UI and Ambient Light Feedback

- [ ] **MMC-01**: The 重訓儀 tab keeps only 「1. 軌跡量測」 and 「2. 肌肉念動」 — the 「3. 動作節拍」 sub-tab and all audio/speech cues (`playTone` / `speakZh`, sound/voice toggles) are removed so the workout experience is pure-visual and completely silent and never interrupts Bluetooth music
- [ ] **MMC-02**: Starting an active workout switches to a full-screen immersive magnetic-mount view (top bar / bottom nav / train header hidden so edge lighting hugs the physical bezel), acquires Screen Wake Lock (`navigator.wakeLock`) against mid-set screen dimming with re-acquire on `visibilitychange`, and renders the 6-state ambient edge-light vocabulary from the approved prototype: `no_demo` red solid, `recording` red/white 1.3s slow pulse, `ready` purple solid, `working` green 2.8s breathing, `warning` warm-yellow 0.28s fast flash, `resting` dim blue glow
- [ ] **MMC-03**: The warning flash is driven by a fixed, user-adjustable acceleration threshold (default `3.5 m/s²`, adjustable `1.5–8.0 m/s²` in the `⚙️` drawer) with immediate fallback to green breathing once live acceleration drops below the threshold (no latch/hold), implemented strictly as a UI-layer comparison over existing DSP acceleration output — `stepInertialSample` and `signal-template.js` rep-counting/segmentation algorithms remain byte-for-byte untouched
- [ ] **MMC-04**: 「錄示範」 runs a 3-second visual countdown (after the iOS `DeviceMotionEvent.requestPermission()` gesture prompt resolves) before red/white slow-pulse capture begins, and 「開啟訓練」 works with no demo template present (red solid never locks the start button; without a template the session runs on fixed-threshold lighting + existing generic RecoFit DSP rep counting)
- [ ] **MMC-05**: Glove-friendly minimalist controls — standby screen (exercise name, status indicator, oversized 「錄示範」 / 「開啟訓練」 buttons), active workout screen (center giant rep counter, ≥80px 「作組 ⇄ 休息」 toggle, separate 「結束訓練」 button with 1-second long-press fill progress), auto-save of each completed set to today's training log on 「切換休息」 and on session end (settle final set if reps > 0), a brief post-session summary card (total sets / total reps / active TUT with drawer + dismiss actions), and all engineering visualizations (template corridor, waveform, oscilloscope, TUT/phase KPIs, per-rep biomechanical table, threshold slider, `k` width, phase order, template clear, sensorless simulators) consolidated into the top-right `⚙️` drawer
- [ ] **MMC-06**: MMC demo templates are saved per exercise (keyed by normalized exercise name) so switching exercises automatically loads the matching template and moves the standby light between red solid and purple solid, with a backward-compatible migration of any legacy single-object `templates.mmc` entry (including cloud-synced payloads) into the per-exercise map

### Phase 2: Cloud Sync, Secure AI Routes & Scheduled Analysis

- [ ] **CLOUD-01**: *(Partial — MVP shipped in `v0.2-trainer-sync` via Vercel Private Blob `/api/state` using `@vercel/blob ^2.9.0`)* Persist daily uploads, weight logs, judge verdicts, and trainer sets across phone/desktop; evaluate full relational database migration (Turso or Supabase) as data grows
- [ ] **CLOUD-02**: Execute scheduled background batch analysis (Vercel Cron / scheduled worker) on pending queue according to user cadence setting
- [ ] **CLOUD-03**: Move Gemini and OpenAI-Compatible requests to server-side API routes without exposing user secrets in `localStorage` while preserving transparent parameter preview and zero hidden overrides
- [ ] **CLOUD-04**: Support multimodal meal photo + raw text parsing end-to-end via server AI route

## v2 Requirements

- **EXPORT-01**: Weekly PDF/Markdown summary export for long-term cut/bulk cycles
- **CUSTOM-01**: User-defined custom exercise templates and configurable feedback rules

## Out of Scope

| Feature | Reason |
|---------|--------|
| Hardware sEMG electrode integration | Requires proprietary BLE hardware and defeats zero-friction gym workflow |
| Social feeds / streaks / calorie shaming | Increases appearance anxiety instead of offloading mental burden |

## Traceability

| Requirement | Phase | Status |
|-------------|-------|--------|
| DEPLOY-01 | Phase 1 | Done |
| DEPLOY-02 | Phase 1 | Pending |
| GYM-01 | Phase 1 | Pending |
| GYM-02 | Phase 1 | Pending |
| GYM-03 | Phase 1 | Pending |
| MMC-01 | Phase 01.1 | Pending |
| MMC-02 | Phase 01.1 | Pending |
| MMC-03 | Phase 01.1 | Pending |
| MMC-04 | Phase 01.1 | Pending |
| MMC-05 | Phase 01.1 | Pending |
| MMC-06 | Phase 01.1 | Pending |
| CLOUD-01 | Phase 2 | Partial (Private Blob MVP) |
| CLOUD-02 | Phase 2 | Pending |
| CLOUD-03 | Phase 2 | Pending |
| CLOUD-04 | Phase 2 | Pending |

**Coverage:**
- v1 requirements: 15 total
- Mapped to phases: 15
- Unmapped: 0

---
*Requirements defined: 2026-12-15*
*Last updated: 2026-12-16 after v0.2-trainer-sync milestone · 2026-12-16 after Phase 01.1 insertion (MMC-01…MMC-06)*
