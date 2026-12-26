/*
 * What this copy of the desktop is, shown in Settings. A test keeps both the same as package.json and
 * extension/manifest.json. A new OS_VERSION on main becomes a GitHub release (.github/workflows/release.yml).
 */
export const OS_VERSION = '1.1.0';
export const EXTENSION_VERSION = '1.0.0';

/** True when version `a` is older than `b`: "1.9.0" is older than "1.10.0". */
export function isOlder(a, b) {
  const [x, y] = [a, b].map((version) => String(version).split('.').map(Number));
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0);
  return false;
}
