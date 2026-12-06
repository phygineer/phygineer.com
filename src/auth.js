const DEFAULT_POCKETBASE_URL = 'https://phygineer.com/api/';

/**
 * Normalize PocketBase base URL (accepts root URL or URL ending in /api/).
 */
export function normalizePocketBaseUrl(rawUrl = process.env.POCKETBASE_URL ?? DEFAULT_POCKETBASE_URL) {
  const trimmed = String(rawUrl ?? '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  return trimmed.replace(/\/api$/i, '');
}

async function postPocketBaseWithFallback(baseUrl, paths, { headers = {}, body, fetchImpl = fetch }) {
  let lastRes;
  for (const endpoint of paths) {
    const res = await fetchImpl(`${baseUrl}${endpoint}`, {
      method: 'POST',
      headers,
      body,
    });
    lastRes = res;
    if (res.status !== 404) {
      return res;
    }
  }
  return lastRes;
}

/**
 * Authenticate a PocketBase superuser/admin via email + password.
 */
export async function loginPocketBaseAdmin({
  identity,
  password,
  baseUrl = normalizePocketBaseUrl(),
  fetchImpl = fetch,
}) {
  if (!baseUrl) {
    throw new Error('POCKETBASE_URL is not configured');
  }

  const res = await postPocketBaseWithFallback(
    baseUrl,
    ['/api/collections/_superusers/auth-with-password', '/api/admins/auth-with-password'],
    {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identity, password }),
      fetchImpl,
    },
  );

  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(payload.message || 'Invalid PocketBase admin credentials');
    err.status = res.status === 400 || res.status === 401 ? 401 : res.status;
    throw err;
  }

  return {
    token: payload.token,
    admin: payload.record ?? payload.admin ?? null,
  };
}

/**
 * Verify a PocketBase superuser/admin JWT via auth-refresh.
 */
export async function verifyPocketBaseAdmin({
  token,
  baseUrl = normalizePocketBaseUrl(),
  fetchImpl = fetch,
}) {
  if (!baseUrl || !token) {
    return { valid: false };
  }

  try {
    const res = await postPocketBaseWithFallback(
      baseUrl,
      ['/api/collections/_superusers/auth-refresh', '/api/admins/auth-refresh'],
      {
        headers: { Authorization: token },
        fetchImpl,
      },
    );

    if (!res.ok) {
      return { valid: false };
    }

    const payload = await res.json().catch(() => ({}));
    return {
      valid: Boolean(payload.token),
      token: payload.token,
      admin: payload.record ?? payload.admin ?? null,
    };
  } catch {
    return { valid: false };
  }
}

export function extractBearerToken(req) {
  const auth = req.get('authorization');
  if (!auth) return '';
  return auth.replace(/^Bearer\s+/i, '').trim();
}
