# Requirements: Body Autopilot

**Defined:** 2026-12-15
**Core Value:** 以低摩擦上傳與純數據週期裁判取代主觀焦慮，並在重訓當下透過免盯螢幕的即時聽覺／感測回饋穩定發力品質。

## v1 Requirements

### Phase 1: HTTPS Deployment & Real-Gym Validation

- [ ] **DEPLOY-01**: User can access the app over Vercel HTTPS and install it to the mobile home screen via Web App Manifest
- [ ] **DEPLOY-02**: Browser permissions (`camera`, `accelerometer`, `gyroscope`) work on real mobile devices (iOS Safari / Android Chrome) over HTTPS
- [ ] **GYM-01**: Validate Mode A (MediaPipe Pose) camera placement, FPS stability, and Bluetooth earphone audio interrupt latency in real gym lighting
- [ ] **GYM-02**: Validate Mode B (`DeviceMotionEvent` + turnaround/runaway voice cues) accuracy when mounted on body/bench/bar
- [ ] **GYM-03**: Audit real-world Taiwan dining parser gaps and most frequently used strength exercises from 2–3 days of usage

### Phase 2: Cloud Sync, Secure AI Routes & Scheduled Analysis

- [ ] **CLOUD-01**: Persist daily uploads, weight logs, judge verdicts, and trainer sets in cloud database (Turso or Supabase) across phone/desktop
- [ ] **CLOUD-02**: Execute scheduled background batch analysis (Vercel Cron / scheduled worker) on pending queue according to user cadence setting
- [ ] **CLOUD-03**: Move Gemini and OpenAI-Compatible requests to server-side API routes without exposing user secrets in `localStorage` while preserving transparent parameter preview and zero hidden overrides
- [ ] **CLOUD-04**: Support multimodal meal photo + raw text parsing end-to-end via server AI route

## v2 Requirements

- **EXPORT-01**: Weekly PDF/Markdown summary export for long-term cut/bulk cycles
- **CUSTOM-01**: User-defined custom exercise presets with configurable target/trap compensation rules

## Out of Scope

| Feature | Reason |
|---------|--------|
| Hardware sEMG electrode integration | Requires proprietary BLE hardware and defeats zero-friction gym workflow |
| Social feeds / streaks / calorie shaming | Increases appearance anxiety instead of offloading mental burden |

## Traceability

| Requirement | Phase | Status |
|-------------|-------|--------|
| DEPLOY-01 | Phase 1 | Pending |
| DEPLOY-02 | Phase 1 | Pending |
| GYM-01 | Phase 1 | Pending |
| GYM-02 | Phase 1 | Pending |
| GYM-03 | Phase 1 | Pending |
| CLOUD-01 | Phase 2 | Pending |
| CLOUD-02 | Phase 2 | Pending |
| CLOUD-03 | Phase 2 | Pending |
| CLOUD-04 | Phase 2 | Pending |

**Coverage:**
- v1 requirements: 9 total
- Mapped to phases: 9
- Unmapped: 0

---
*Requirements defined: 2026-12-15*
*Last updated: 2026-12-15 after initial GSD setup*
