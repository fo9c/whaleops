import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { verifyServicePackage } from './windows-service-package.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
if (args.length && !(args.length === 2 && args[0] === '--payload')) throw new Error('Usage: node scripts/verify-windows-service.mjs [--payload path]');
const payload = args.length ? path.resolve(args[1]) : path.join(root, 'release/whaleops-windows-service');
// Revalidate the pinned browser cache before trusting its build-info/inventory.
const prepared = spawnSync(process.execPath, ['scripts/prepare-desktop-browser.mjs'], { cwd: root, stdio: 'inherit' });
if (prepared.error || prepared.status !== 0) throw prepared.error || new Error('Pinned browser verification failed');
const manifest = await verifyServicePackage(payload, root);
console.log(`SERVICE_PACKAGE_OK: ${Object.keys(manifest.files).length} files, current source, runtime closure, pinned Node/browser and sensitive-file scan passed.`);
