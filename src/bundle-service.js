import { unpackZip } from './bundles.js';

/**
 * Keep an experiment's simulation files consistent across three places:
 * - MySQL (repo): which entry file to open and where the backup lives,
 * - PocketBase (backup): the original upload, which survives redeploys,
 * - disk (bundles): the unpacked copy visitors are served from, rebuilt from the backup when missing.
 *
 * backup may be null (no POCKETBASE_URL): files then live on disk only.
 */
export function createBundleService({ repo, bundles, backup = null, logger = console }) {
  const restoring = new Map();

  async function store(id, { files, entry, zip }, token) {
    let ref = null;
    if (backup) {
      const previous = await repo.getBundleBackup(id);
      ref = await backup.save(token, id, zip, previous);
    }
    await bundles.writeFiles(id, files);
    return repo.setExperimentBundle(id, entry, ref);
  }

  async function restore(id) {
    const ref = await repo.getBundleBackup(id);
    if (!ref || !backup) return false;
    const zip = await backup.load(ref);
    if (!zip) return false;
    const { files } = unpackZip(zip);
    await bundles.writeFiles(id, files);
    logger.log(`Restored simulation files for experiment ${id} from PocketBase`);
    return true;
  }

  async function forgetBackup(token, ref) {
    if (!backup || !ref) return;
    try {
      await backup.remove(token, ref);
    } catch (err) {
      logger.error(`Leaving an orphaned PocketBase bundle (${ref.record}): ${err.message}`);
    }
  }

  return {
    /** Check, back up and unpack an uploaded .html or .zip. Returns the updated experiment. */
    async upload(id, buffer, options, token) {
      return store(id, bundles.prepare(buffer, options), token);
    },

    /** Same as upload, for files already unpacked from an import zip. */
    async storeUnpacked(id, unpacked, token) {
      return store(id, unpacked, token);
    },

    /**
     * Make sure the experiment's files are on disk, restoring them from PocketBase after a
     * redeploy. Concurrent requests share one restore. Returns false when there is nothing to serve.
     */
    async ensureLocal(id) {
      if (await bundles.has(id)) return true;
      if (!restoring.has(id)) {
        restoring.set(
          id,
          restore(id).finally(() => restoring.delete(id)),
        );
      }
      return restoring.get(id);
    },

    /** Remove an experiment's simulation (disk, backup and the database reference). */
    async clear(id, token) {
      const ref = await repo.getBundleBackup(id);
      const updated = await repo.setExperimentBundle(id, null, null);
      await bundles.remove(id);
      await forgetBackup(token, ref);
      return updated;
    },

    /** Look up backup references before deleting experiments, so their files can follow. */
    async refsFor(ids) {
      return Promise.all(ids.map(async (id) => ({ id, ref: await repo.getBundleBackup(id) })));
    },

    /** Remove files for experiments that were deleted from the database. */
    async purge(entries, token) {
      await Promise.all(
        entries.map(async ({ id, ref }) => {
          await bundles.remove(id);
          await forgetBackup(token, ref);
        }),
      );
    },

    readAll: (id) => bundles.readAll(id),
    resolve: (id, relPath) => bundles.resolve(id, relPath),
  };
}
