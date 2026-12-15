import { get, put } from '@vercel/blob';

const BLOB_PATH = 'body-autopilot/state.json';
const MAX_BODY_BYTES = 4 * 1024 * 1024;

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

  const envelope = {
    version: 1,
    updatedAt,
    appState: payload.appState,
    trainSets: Array.isArray(payload.trainSets) ? payload.trainSets : [],
  };

  try {
    await put(BLOB_PATH, JSON.stringify(envelope), {
      access: 'private',
      allowOverwrite: true,
      addRandomSuffix: false,
      contentType: 'application/json; charset=utf-8',
    });
    return jsonResponse({ ok: true, updatedAt: envelope.updatedAt }, 200);
  } catch (err) {
    return jsonResponse({ error: err?.message || 'Failed to save cloud state' }, 500);
  }
}
