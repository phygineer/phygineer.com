/*
 * Runs before boot.js. When the desktop's modules cannot start together, usually because the browser kept
 * some files of an earlier release, download them again and reload, once. Saved work is never touched.
 */
(() => {
  const TRIED = 'phygineer-recovered';
  const root = document.documentElement;
  let busy = false;

  async function recover() {
    if (busy || root.dataset.ready) return; // boot.js sets this as soon as all of its modules have loaded.
    busy = true;
    try {
      if (sessionStorage.getItem(TRIED)) return;
      // Offline, the kept copy is all there is.
      if (!(await fetch('/rest/health', { cache: 'no-store' })).ok) return;
      sessionStorage.setItem(TRIED, '1');
      const files = new Set(performance.getEntriesByType('resource').map((entry) => entry.name)
        .filter((name) => name.startsWith(`${location.origin}/`) && /\.(js|css)$/.test(new URL(name).pathname)));
      const registration = await navigator.serviceWorker?.getRegistration('/');
      await registration?.unregister();
      if (window.caches) {
        const names = (await caches.keys()).filter((name) => name.startsWith('phygineer-webos-'));
        await Promise.all(names.map((name) => caches.delete(name)));
      }
      await Promise.all([...files].map((name) => fetch(name, { cache: 'reload' })));
      location.reload();
    } catch (err) {
      console.warn('Could not repair the desktop', err);
    }
  }

  // Capturing also hears a script that failed to download, which does not bubble.
  window.addEventListener('error', (event) => {
    const { target } = event;
    if (target === window || (target instanceof HTMLScriptElement && target.type === 'module')) void recover();
  }, true);
})();
