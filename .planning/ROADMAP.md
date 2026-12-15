# Roadmap: Body Autopilot

## Overview

Body Autopilot started from the verified `v0.1-demo` static mobile-first prototype and evolved in `v0.2-trainer-sync` with a refactored PyrLK optical-flow + RecoFit DSP training engine, Median-Cut/Floyd-Steinberg GIF archiving, auto-scheduler, and lightweight Vercel Private Blob (`/api/state`) cloud sync. It moves through two initial phases: first confirming HTTPS deployment (Vercel + Private Blob) for 2–3 days of real gym validation, then completing server-side scheduled analysis and secure AI routes (with optional relational DB upgrade).

## Phases

- [ ] **Phase 1: HTTPS Deployment & Real-Gym Validation** - Vercel HTTPS (`https://body-autopilot.vercel.app`, SSO protected) + Private Blob `/api/state` live; next step is 2–3 day real-gym field testing of PyrLK bar-path tracking, RecoFit DSP / template scoring, GIF archiving, and Taiwan meal logging
- [ ] **Phase 2: Cloud Sync, Secure AI Routes & Scheduled Analysis** - Build on the `CLOUD-01` Private Blob MVP with Vercel Cron scheduled batch parsing, secure server-side AI routes, multimodal meal parsing, and optional Turso/Supabase migration

## Phase Details

### Phase 1: HTTPS Deployment & Real-Gym Validation
**Goal**: Make the `v0.2-trainer-sync` app immediately usable on the user's phone at the gym over HTTPS and gather concrete field observations before building server-side Cron and AI routes.
**Depends on**: `v0.1-demo` checkpoint (`v0.2-trainer-sync` engine refactor & `/api/state` MVP shipped)
**Requirements**: [DEPLOY-01, DEPLOY-02, GYM-01, GYM-02, GYM-03]
**Shipped in `v0.2-trainer-sync`**: Core tracking engine refactor (`barpath-tracker.js`, `signal-template.js`, `gif-encoder.js`), removal of MediaPipe & preset exercises, auto-scheduler, local-default + quick AI switch, and `/api/state` Vercel Private Blob cloud sync.
**Success Criteria** (what must be TRUE):
  1. App is live on a `*.vercel.app` HTTPS URL with `BLOB_READ_WRITE_TOKEN` configured for `/api/state` and installable to phone home screen
  2. Real mobile camera (PyrLK optical-flow bar-path tracking + front/rear camera switching) and `DeviceMotionEvent` (adaptive accelerometer + RecoFit DSP segmentation + demo template scoring) permissions prompt and run cleanly in gym lighting
  3. GIF archive quality/date stamp, Bluetooth earphone cues, and real-world pain points (camera angle, voice latency, missing Taiwan foods / workflow friction) are documented for Phase 2/3
**Plans**: 2 plans

Plans:
- [x] 01-01: Push `v0.2-trainer-sync` to GitHub and verify Vercel HTTPS (`https://body-autopilot.vercel.app`, SSO protected) + Private Blob (`body-autopilot-store`, `hkg1`) deployment with PWA & Permissions-Policy headers
- [ ] 01-02: Real-gym 2–3 day validation checklist (PyrLK optical-flow tracking + front/rear camera switching, RecoFit DSP segmentation / template scoring, GIF export quality & date stamp, and Taiwan dining parser gaps)

### Phase 2: Cloud Sync, Secure AI Routes & Scheduled Analysis
**Goal**: Expand beyond the `v0.2-trainer-sync` Private Blob `/api/state` MVP with server-side scheduled batch analysis (`CLOUD-02`), secure Gemini/OpenAI-Compatible API routes (`CLOUD-03`), multimodal meal parsing (`CLOUD-04`), and optional relational database migration as data grows.
**Depends on**: Phase 1
**Requirements**: [CLOUD-01 *(Partial — Private Blob MVP shipped)*, CLOUD-02, CLOUD-03, CLOUD-04]
**Success Criteria** (what must be TRUE):
  1. Raw uploads from phone appear seamlessly on desktop via cloud storage (Private Blob MVP live; evaluate Turso/Supabase if relational queries or scale require it)
  2. Pending uploads are automatically analyzed on schedule (Vercel Cron) without keeping a browser tab open
  3. Multimodal food photo + text analysis runs via server routes adhering to Zero Hidden Overrides and No Artificial Caps
**Plans**: TBD
