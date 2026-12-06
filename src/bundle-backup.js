import { normalizePocketBaseUrl } from './auth.js';
import { BUNDLE_UPLOAD_BYTES } from './bundles.js';

export const BACKUP_COLLECTION = 'experiment_bundles';

/**
 * A PocketBase problem worth showing the admin (e.g. their session cannot write to PocketBase).
 */
export class BackupError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.status = status;
  }
}

async function readError(res) {
  const body = await res.json().catch(() => ({}));
  return body.message || `PocketBase responded ${res.status}`;
}

/**
 * Keep the original upload of every experiment bundle in a PocketBase collection, so files
 * survive a redeploy that wipes the app folder. The local experiments/ folder stays the copy
 * visitors are served from and is rebuilt from PocketBase when missing.
 *
 * Writes use the uploading admin's PocketBase token. Records are not listable (listRule is null);
 * a record is fetched by its id, which is stored in MySQL, so hidden experiments stay unfindable.
 * Returns null when POCKETBASE_URL is not set (local development keeps files on disk only).
 */
export function createPocketBaseBackup({
  baseUrl = normalizePocketBaseUrl(),
  collection = BACKUP_COLLECTION,
  fetchImpl = fetch,
} = {}) {
  if (!baseUrl) return null;
  let collectionReady = false;

  const api = (pathname) => `${baseUrl}/api/${pathname}`;

  /** Create the collection on first use (PocketBase v0.23+ schema). */
  async function ensureCollection(token) {
    if (collectionReady) return;
    const headers = { Authorization: token };
    const existing = await fetchImpl(api(`collections/${collection}`), { headers });
    if (existing.ok) {
      collectionReady = true;
      return;
    }
    if (existing.status === 401 || existing.status === 403) {
      throw new BackupError('Your session cannot manage PocketBase collections. Sign in as a PocketBase superuser.', 401);
    }

    const created = await fetchImpl(api('collections'), {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: collection,
        type: 'base',
        listRule: null,
        viewRule: '',
        createRule: null,
        updateRule: null,
        deleteRule: null,
        fields: [
          { name: 'experiment_id', type: 'number', required: true, onlyInt: true },
          { name: 'archive', type: 'file', required: true, maxSelect: 1, maxSize: BUNDLE_UPLOAD_BYTES },
        ],
      }),
    });
    if (!created.ok) {
      throw new BackupError(
        `Could not create the "${collection}" PocketBase collection: ${await readError(created)}`,
      );
    }
    collectionReady = true;
  }

  return {
    /**
     * Store a bundle zip. Replaces the record given in previous (if any). Returns { record, file }.
     */
    async save(token, experimentId, zipBytes, previous) {
      if (!token) throw new BackupError('Uploads need a PocketBase admin session.', 401);
      await ensureCollection(token);

      const form = new FormData();
      form.append('experiment_id', String(experimentId));
      form.append('archive', new Blob([zipBytes], { type: 'application/zip' }), `experiment-${experimentId}.zip`);

      const url = previous?.record
        ? api(`collections/${collection}/records/${previous.record}`)
        : api(`collections/${collection}/records`);
      let res = await fetchImpl(url, { method: previous?.record ? 'PATCH' : 'POST', headers: { Authorization: token }, body: form });
      if (res.status === 404 && previous?.record) {
        // The old record is gone; store a fresh one.
        res = await fetchImpl(api(`collections/${collection}/records`), {
          method: 'POST',
          headers: { Authorization: token },
          body: form,
        });
      }
      if (res.status === 401 || res.status === 403) {
        throw new BackupError('Your session cannot write to PocketBase. Sign in as a PocketBase superuser.', 401);
      }
      if (!res.ok) throw new BackupError(`Could not save the upload to PocketBase: ${await readError(res)}`);

      const record = await res.json();
      return { record: record.id, file: record.archive };
    },

    /** Download a stored bundle zip. Needs no token: the record id is the key. */
    async load(ref) {
      if (!ref?.record || !ref?.file) return null;
      const res = await fetchImpl(
        api(`files/${collection}/${encodeURIComponent(ref.record)}/${encodeURIComponent(ref.file)}`),
      );
      if (res.status === 404) return null;
      if (!res.ok) throw new BackupError(`Could not download a bundle from PocketBase: ${res.status}`);
      return new Uint8Array(await res.arrayBuffer());
    },

    async remove(token, ref) {
      if (!ref?.record || !token) return;
      const res = await fetchImpl(api(`collections/${collection}/records/${encodeURIComponent(ref.record)}`), {
        method: 'DELETE',
        headers: { Authorization: token },
      });
      if (!res.ok && res.status !== 404) {
        throw new BackupError(`Could not delete a bundle from PocketBase: ${await readError(res)}`);
      }
    },
  };
}
