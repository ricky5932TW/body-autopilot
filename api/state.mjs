import { get, put } from '@vercel/blob';

const BLOB_PATH = 'body-autopilot/state.json';
const MAX_BODY_BYTES = 4 * 1024 * 1024;

export const DEFAULT_MMC_CONFIG = Object.freeze({
  kStrict: 2.5,
  maxExceedPct: 20,
  maxLogJerk: 0.45,
  phaseOrder: 'con_first',
});

function clampNumber(val, min, max, fallback) {
  if (val === null || val === undefined || val === '' || typeof val === 'boolean') return fallback;
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function sanitizeMmcConfig(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const kStrict = Math.round(clampNumber(src.kStrict, 1.5, 4.0, DEFAULT_MMC_CONFIG.kStrict) * 100) / 100;
  const maxExceedPct = Math.round(clampNumber(src.maxExceedPct, 10, 40, DEFAULT_MMC_CONFIG.maxExceedPct));
  const maxLogJerk = Math.round(clampNumber(src.maxLogJerk, 0.15, 1.0, DEFAULT_MMC_CONFIG.maxLogJerk) * 100) / 100;
  const phaseOrder = src.phaseOrder === 'ecc_first' || src.phaseOrder === 'con_first'
    ? src.phaseOrder
    : DEFAULT_MMC_CONFIG.phaseOrder;
  return { kStrict, maxExceedPct, maxLogJerk, phaseOrder };
}

export function sanitizeTemplates(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { barpath: null, mmc: null };
  }
  return {
    barpath: raw.barpath && typeof raw.barpath === 'object' && !Array.isArray(raw.barpath) ? raw.barpath : null,
    mmc: raw.mmc && typeof raw.mmc === 'object' && !Array.isArray(raw.mmc) ? raw.mmc : null,
  };
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function isStorageConfigured() {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);
}

export async function GET() {
  if (!isStorageConfigured()) {
    return jsonResponse({ error: 'Vercel Blob storage is not configured' }, 503);
  }

  try {
    const result = await get(BLOB_PATH, { access: 'private', useCache: false });
    if (!result || result.statusCode === 404) {
      return jsonResponse({ exists: false, data: null }, 200);
    }

    const text = await new Response(result.stream).text();
    const data = JSON.parse(text);
    if (data && typeof data === 'object') {
      const mmcConfig = sanitizeMmcConfig(data.mmcConfig ?? data.appState?.settings?.mmcConfig);
      data.mmcConfig = mmcConfig;
      data.templates = sanitizeTemplates(data.templates);
      if (data.appState && typeof data.appState === 'object' && data.appState.settings && typeof data.appState.settings === 'object') {
        data.appState.settings.mmcConfig = mmcConfig;
      }
    }
    return jsonResponse({ exists: true, data }, 200);
  } catch (err) {
    if (err?.name === 'BlobNotFoundError' || err?.status === 404 || err?.statusCode === 404) {
      return jsonResponse({ exists: false, data: null }, 200);
    }
    return jsonResponse({ error: err?.message || 'Failed to read cloud state' }, 500);
  }
}

export async function PUT(request) {
  if (!isStorageConfigured()) {
    return jsonResponse({ error: 'Vercel Blob storage is not configured' }, 503);
  }

  let rawText;
  try {
    rawText = await request.text();
  } catch {
    return jsonResponse({ error: 'Failed to read request body' }, 400);
  }

  if (Buffer.byteLength(rawText, 'utf8') > MAX_BODY_BYTES) {
    return jsonResponse({ error: 'Payload exceeds 4 MB limit' }, 413);
  }

  let payload;
  try {
    payload = JSON.parse(rawText);
  } catch {
    return jsonResponse({ error: 'Invalid JSON payload' }, 400);
  }

  if (!payload || typeof payload !== 'object' || !payload.appState || typeof payload.appState !== 'object') {
    return jsonResponse({ error: 'Invalid state envelope: missing appState' }, 400);
  }

  const parsedTs = typeof payload.updatedAt === 'string' ? Date.parse(payload.updatedAt) : NaN;
  const updatedAt = !Number.isNaN(parsedTs) ? new Date(parsedTs).toISOString() : new Date().toISOString();

  const mmcConfig = sanitizeMmcConfig(payload.mmcConfig ?? payload.appState?.settings?.mmcConfig);
  const templates = sanitizeTemplates(payload.templates);
  const appState = {
    ...payload.appState,
    settings: payload.appState.settings && typeof payload.appState.settings === 'object'
      ? { ...payload.appState.settings, mmcConfig }
      : { mmcConfig },
  };

  const envelope = {
    version: 1,
    updatedAt,
    appState,
    trainSets: Array.isArray(payload.trainSets) ? payload.trainSets : [],
    templates,
    mmcConfig,
  };

  try {
    await put(BLOB_PATH, JSON.stringify(envelope), {
      access: 'private',
      allowOverwrite: true,
      addRandomSuffix: false,
      contentType: 'application/json; charset=utf-8',
    });
    return jsonResponse({ ok: true, updatedAt: envelope.updatedAt, mmcConfig: envelope.mmcConfig }, 200);
  } catch (err) {
    return jsonResponse({ error: err?.message || 'Failed to save cloud state' }, 500);
  }
}
