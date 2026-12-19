document.documentElement.dataset.ready = 'true';

const match = window.location.pathname.match(/^\/apps\/([^/]+)\/?$/);
if (match) {
  let slug = match[1];
  try {
    slug = decodeURIComponent(slug);
  } catch {
    /* keep raw segment */
  }
  const note = document.createElement('div');
  note.className = 'os-note';
  note.setAttribute('role', 'status');
  note.setAttribute('aria-live', 'polite');
  note.textContent = `Opening ${slug}… (coming soon)`;
  document.body.append(note);
}
