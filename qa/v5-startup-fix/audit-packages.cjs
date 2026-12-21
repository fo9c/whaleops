const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const asar = require('@electron/asar');
const crypto = require('node:crypto');
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const walk = root => fs.readdirSync(root, { withFileTypes: true }).flatMap(entry => {
  assert(!entry.isSymbolicLink(), `Unexpected symlink: ${root}/${entry.name}`);
  const file = path.join(root, entry.name);
  return entry.isDirectory() ? walk(file) : [file];
});
for (const resources of [
  'release/win-electron-nsis-v5-startup-fix/win-unpacked/resources',
  'release/mac-arm64-v5-startup-fix/mac-arm64/whaleops.app/Contents/Resources',
]) {
  const archive = path.join(resources, 'app.asar');
  const entries = asar.listPackage(archive);
  assert(entries.every(name => /^\/(dist(?:\/|$)|electron(?:\/|$)|package\.json$)/.test(name)));
  const metadata = JSON.parse(asar.extractFile(archive, 'package.json'));
  assert.equal(metadata.version, '0.5.0');
  for (const root of ['electron', 'dist/client']) for (const file of walk(root)) {
    if (file.endsWith('.map')) continue;
    assert.equal(hash(asar.extractFile(archive, file)), hash(fs.readFileSync(file)), `Archive mismatch: ${file}`);
  }
  const runtime = path.join(resources, 'runtime');
  for (const root of ['server', 'shared']) for (const file of walk(root)) {
    if (file.endsWith('.map')) continue;
    assert.equal(hash(fs.readFileSync(path.join(runtime, file))), hash(fs.readFileSync(file)), `Runtime mismatch: ${file}`);
  }
  const files = [...entries, ...walk(runtime)];
  const forbidden = files.filter(file => /(?:^|[\\/])(?:\.env[^\\/]*|provider-seed\.json|(?:whaleops|yingyan)\.db(?:-wal|-shm|-journal)?|\.data|\.git|.*private.*\.(?:pem|key)|id_rsa|id_ed25519)(?:[\\/]|$)/i.test(file));
  assert.equal(forbidden.length, 0, `Forbidden files: ${forbidden}`);
  assert(entries.some(name => name.startsWith('/dist/client/assets/home-examples/accio/')), 'Missing bundled Accio samples');
  console.log(JSON.stringify({ resources, version: metadata.version, archiveSha256: hash(fs.readFileSync(archive)), archiveEntries: entries.length, filesScanned: files.length, sourceAndRendererMatch: true, forbiddenFiles: 0 }));
}
