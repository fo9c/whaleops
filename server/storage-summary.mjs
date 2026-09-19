import fs from 'node:fs/promises';
import path from 'node:path';

// Read-only inventory. Unknown files remain protected; never follow symlinks.
export async function storageSummary(info) {
  const categories = { database: 0, media: 0, other: 0 };
  const mediaDirs = new Set(Object.entries(info).filter(([key]) => key.endsWith('Directory') && key !== 'dataDirectory').map(([, value]) => path.resolve(value)));
  const database = path.resolve(info.databasePath);
  let fileCount = 0, skipped = 0;
  async function walk(directory, inherited = 'other') {
    let entries;
    try { entries = await fs.readdir(directory, { withFileTypes: true }); }
    catch { skipped++; return; }
    for (const entry of entries) {
      const target = path.join(directory, entry.name);
      if (entry.isSymbolicLink()) { skipped++; continue; }
      if (entry.isDirectory()) { await walk(target, mediaDirs.has(target) ? 'media' : inherited); continue; }
      if (!entry.isFile()) continue;
      try {
        const stat = await fs.lstat(target);
        if (!stat.isFile()) { skipped++; continue; }
        const category = [database, `${database}-wal`, `${database}-shm`].includes(target) ? 'database' : inherited;
        categories[category] += stat.size;
        fileCount++;
      } catch { skipped++; }
    }
  }
  await walk(path.resolve(info.dataDirectory));
  return { categories, totalBytes: Object.values(categories).reduce((a, b) => a + b, 0), fileCount, skipped, scannedAt: new Date().toISOString() };
}
