// An in-memory stand-in for the File System Access API handles.
const fail = (name) => Object.assign(new Error(name), { name });

export class FakeFile {
  kind = 'file';
  constructor(name) { this.name = name; this.blob = new Blob([]); this.at = 1; }
  async getFile() { return new File([this.blob], this.name, { type: this.blob.type, lastModified: this.at }); }
  async createWritable() {
    const parts = [];
    return {
      write: async (data) => { if (data === 'FULL') throw fail('QuotaExceededError'); parts.push(data); },
      close: async () => { this.blob = new Blob(parts); this.at += 1; },
      abort: async () => {},
    };
  }
}

export class FakeDir {
  kind = 'directory';
  permission = 'granted';
  /** ignoreCase: behave like the usual macOS and Windows disks. */
  constructor(name, { ignoreCase = false } = {}) { this.name = name; this.ignoreCase = ignoreCase; this.map = new Map(); }
  key(name) { return this.ignoreCase ? name.toLowerCase() : name; }
  get(name, kind, create, make) {
    if (!name || name === '.' || name === '..' || name.includes('/')) throw new TypeError('bad name');
    const found = this.map.get(this.key(name));
    if (found && found.kind !== kind) throw fail('TypeMismatchError');
    if (found) return found;
    if (!create) throw fail('NotFoundError');
    const made = make();
    this.map.set(this.key(name), made);
    return made;
  }
  async getFileHandle(name, { create } = {}) { return this.get(name, 'file', create, () => new FakeFile(name)); }
  async getDirectoryHandle(name, { create } = {}) { return this.get(name, 'directory', create, () => new FakeDir(name, this)); }
  async removeEntry(name) { if (!this.map.delete(this.key(name))) throw fail('NotFoundError'); }
  async *entries() { for (const handle of [...this.map.values()]) yield [handle.name, handle]; }
  async queryPermission() { return this.permission; }
  async requestPermission() { return (this.permission = this.answer ?? 'granted'); }
}
