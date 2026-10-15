// Blocking SQLite, stop checks, hashes and copies run outside the UI thread.
const { parentPort, workerData } = require('node:worker_threads');
const path = require('node:path');
const { prepareDesktopData, assertSourceStopped } = require('./desktop-data.cjs');
const { inspectDesktopStorageDirectory, migrationOptionsForSelection } = require('./desktop-storage.cjs');
try {
  let result;
  if (workerData.action === 'use') {
    result = inspectDesktopStorageDirectory(workerData.directory);
    assertSourceStopped(result.directory, path.join(result.directory, result.databaseName));
  } else if (workerData.action === 'migrate') {
    const options = migrationOptionsForSelection({
      appData: workerData.options.appData,
      directory: workerData.options.env.WHALEOPS_LEGACY_DATA_DIR,
      targetDirectory: workerData.options.env.YINGYAN_DATA_DIR,
    });
    result = prepareDesktopData({ ...options, onProgress: message => parentPort.postMessage({ progress: message }) });
    // A newly appeared target must never be reported as the selected source's
    // successful migration by the legacy resolver's current-target shortcut.
    if (result.source !== 'migrated') throw new Error('数据目录已变化，所选迁移未完成；请重新扫描。未切换到其他数据库。');
  } else throw new Error('未知的数据操作');
  parentPort.postMessage({ result });
} catch (error) {
  parentPort.postMessage({ error: error.message, code: error.code || '' });
}
