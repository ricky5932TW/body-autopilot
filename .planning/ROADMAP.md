# Roadmap: Body Autopilot

## Overview

Body Autopilot starts from the verified `v0.1-demo` static mobile-first prototype and moves through two initial phases: first shipping over HTTPS (Vercel) for 2–3 days of real gym validation, then upgrading to cloud persistence + scheduled backend analysis. Any further refinements will only be scoped after Phase 1 real-gym observations.

## Phases

- [ ] **Phase 1: HTTPS Deployment & Real-Gym Validation** - Ship `v0.1-demo` over Vercel HTTPS + PWA manifest and field-test Camera Pose, Inertial Earphone cues, and Taiwan meal logging in real workouts
- [ ] **Phase 2: Cloud Sync, Secure AI Routes & Scheduled Analysis** - Migrate to Next.js App Router + Turso/Supabase + scheduled Cron batch parsing and secure AI routes

## Phase Details

### Phase 1: HTTPS Deployment & Real-Gym Validation
**Goal**: Make the `v0.1-demo` app immediately usable on the user's phone at the gym over HTTPS and gather concrete field observations before writing backend code.
**Depends on**: Nothing (builds directly on `v0.1-demo` checkpoint)
**Requirements**: [DEPLOY-01, DEPLOY-02, GYM-01, GYM-02, GYM-03]
**Success Criteria** (what must be TRUE):
  1. App is live on a `*.vercel.app` HTTPS URL and installable to phone home screen
  2. Real mobile camera (MediaPipe Pose) and `DeviceMotionEvent` permissions prompt and run cleanly in gym lighting
  3. Bluetooth earphone cues and real-world pain points (camera angle, voice latency, missing foods/exercises) are documented for Phase 2/3
**Plans**: 2 plans

Plans:
- [ ] 01-01: Push `main` + `v0.1-demo` to GitHub and deploy static site to Vercel HTTPS with PWA & Permissions-Policy headers
- [ ] 01-02: Real-gym 2–3 day validation checklist and threshold/dictionary gap capture

### Phase 2: Cloud Sync, Secure AI Routes & Scheduled Analysis
**Goal**: Replace browser-only `localStorage` and manual-only analysis simulation with real cross-device storage, server-side scheduled batch analysis, and secure Gemini/OpenAI-Compatible routes.
**Depends on**: Phase 1
**Requirements**: [CLOUD-01, CLOUD-02, CLOUD-03, CLOUD-04]
**Success Criteria** (what must be TRUE):
  1. Raw uploads from phone appear seamlessly on desktop via cloud database
  2. Pending uploads are automatically analyzed on schedule without keeping a browser tab open
  3. Multimodal food photo + text analysis runs via server routes adhering to Zero Hidden Overrides and No Artificial Caps
**Plans**: TBD
