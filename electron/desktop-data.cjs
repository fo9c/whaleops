// Shared by Electron and the installed browser-service launcher. This module
// never imports the application store or applies business/schema migrations.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const CURRENT_DB = 'whaleops.db';
const LEGACY_DB = 'yingyan.db';
const RECORD = 'desktop-data-migration.json';
const SQLite = () => require('node:sqlite').DatabaseSync;
const fail = message => new Error(`${message}；未新建空数据库，也未合并任何数据库。`);
const equalPath = (a, b) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
const inside = (root, candidate) => {
  const relative = path.relative(root, candidate);
  return relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`));
};

function canonicalDirectory(directory) {
  let ancestor = path.resolve(directory);
  const missing = [];
  while (!fs.existsSync(ancestor)) {
    const parent = path.dirname(ancestor);
    if (parent === ancestor) throw fail(`无法读取数据目录：${directory}`);
    missing.unshift(path.basename(ancestor)); ancestor = parent;
  }
  return path.join(fs.realpathSync(ancestor), ...missing);
}
function databaseAt(directory) {
  const found = [];
  for (const name of [CURRENT_DB, LEGACY_DB]) {
    const file = path.join(directory, name);
    if (!fs.existsSync(file)) {
      for (const suffix of ['-wal', '-shm', '-journal']) {
        if (fs.existsSync(`${file}${suffix}`)) throw fail(`发现数据库残留但主文件缺失，请检查：${file}`);
      }
      continue;
    }
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink()) throw fail(`数据文件不是普通文件：${file}`);
    const fd = fs.openSync(file, 'r');
    try {
      const header = Buffer.alloc(16);
      if (fs.readSync(fd, header, 0, 16, 0) !== 16 || header.toString() !== 'SQLite format 3\0') throw fail(`已有数据库无法识别：${file}`);
    } finally { fs.closeSync(fd); }
    found.push(name);
  }
  if (found.length > 1) throw fail(`同一目录存在两个数据库，请明确保留哪一个：${directory}`);
  return found.length ? { directory: canonicalDirectory(directory), database: found[0] } : null;
}
function configuredDirectory(directory) {
  const file = path.join(directory, 'storage-location.json');
  let config;
  try { config = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) {
    if (error.code === 'ENOENT') return null;
    throw fail(`数据目录配置无法读取：${file}；请修复配置或使用 YINGYAN_DATA_DIR 指定目录`);
  }
  if (typeof config?.dataDirectory !== 'string' || !path.isAbsolute(config.dataDirectory)) throw fail(`数据目录配置无效：${file}`);
  const result = databaseAt(path.resolve(config.dataDirectory));
  if (!result) throw fail(`配置的数据目录中未找到数据库：${config.dataDirectory}；请检查路径或连接存储设备`);
  return result;
}
function readRecord(directory) {
  try { return JSON.parse(fs.readFileSync(path.join(directory, RECORD), 'utf8')); }
  catch { return null; }
}
function transactionPath(directory) { return `${directory}.migration.json`; }

/** Read-only discovery. A migration plan is explicit and must be prepared
 * before launching the API, so discovering old data never initializes a wallet. */
function resolveDesktopDataDirectory({ appData, env = process.env } = {}) {
  const explicit = env.YINGYAN_DATA_DIR?.trim();
  if (explicit && !path.isAbsolute(explicit)) throw fail('YINGYAN_DATA_DIR 必须是绝对路径');
  if (!explicit && (!appData || !path.isAbsolute(appData))) throw fail('无法确定用户数据目录，请设置 APPDATA 或绝对路径 YINGYAN_DATA_DIR');
  const defaultDirectory = appData && path.isAbsolute(appData) ? canonicalDirectory(path.join(appData, 'whaleops')) : null;
  const target = explicit ? canonicalDirectory(explicit) : defaultDirectory;
  if (fs.existsSync(transactionPath(target))) throw fail(`上次数据升级中断。保留的数据与备份记录：${transactionPath(target)}；请使用数据恢复工具 --rollback 恢复后重试`);
  const current = databaseAt(target);
  if (explicit && !current && !env.WHALEOPS_LEGACY_DATA_DIR?.trim()) return { directory: target, source: 'explicit' };
  if (current?.database === CURRENT_DB) {
    // A valid current workspace always wins. The old copy retained by a
    // completed migration is expected, never a second source to merge.
    const recordedSource = readRecord(target)?.sourceDirectory;
    const warnings = [];
    if (!explicit) for (const name of ['影研 AI', '鲸鱼 AI']) {
      const old = path.join(appData, name);
      if (fs.existsSync(path.join(old, LEGACY_DB)) || fs.existsSync(path.join(old, CURRENT_DB))) {
        const oldReal = canonicalDirectory(old);
        if (!recordedSource || !equalPath(oldReal, recordedSource)) warnings.push(`保留当前工作台；另有旧数据目录 ${oldReal}，未合并或覆盖。`);
      }
    }
    return { directory: current.directory, source: explicit ? 'explicit' : 'current', ...(warnings.length ? { warnings } : {}) };
  }
  const candidates = new Map();
  const add = candidate => { if (candidate) candidates.set(process.platform === 'win32' ? candidate.directory.toLowerCase() : candidate.directory, candidate); };
  add(current);
  if (!explicit) {
    // A current custom storage setting is authoritative. It must remain
    // available rather than falling back to a new default on a missing disk.
    const configured = configuredDirectory(defaultDirectory);
    if (configured?.database === CURRENT_DB) return { directory: configured.directory, source: 'configured' };
    add(configured);
    for (const name of ['影研 AI', '鲸鱼 AI']) {
      const directory = path.join(appData, name);
      add(configuredDirectory(directory)); add(databaseAt(directory));
    }
  }
  const selected = env.WHALEOPS_LEGACY_DATA_DIR?.trim();
  if (selected) {
    if (!path.isAbsolute(selected)) throw fail('WHALEOPS_LEGACY_DATA_DIR 必须是绝对路径');
    const selectedDatabase = databaseAt(canonicalDirectory(selected));
    if (!selectedDatabase) throw fail(`指定旧目录没有数据库：${selected}`);
    candidates.clear(); add(selectedDatabase);
  }
  if (candidates.size > 1) throw fail(`发现多个旧数据目录，未自动选择：${[...candidates.values()].map(item => item.directory).join('；')}。请使用 WHALEOPS_LEGACY_DATA_DIR 明确选择一个旧目录`);
  if (!candidates.size) return { directory: target, source: explicit ? 'explicit' : 'new' };
  const legacy = [...candidates.values()][0];
  return { directory: target, source: 'legacy', migration: { sourceDirectory: legacy.directory, sourceDatabase: legacy.database, targetDirectory: target } };
}

function hashFile(file) {
  try {
    const hash = crypto.createHash('sha256'), fd = fs.openSync(file, 'r'), buffer = Buffer.alloc(1024 * 1024);
    try { let length; while ((length = fs.readSync(fd, buffer)) > 0) hash.update(buffer.subarray(0, length)); }
    finally { fs.closeSync(fd); }
    return hash.digest('hex');
  } catch (error) {
    // readSync errors often omit the path, making Windows byte-lock failures
    // impossible to distinguish from a locked media file in a screenshot.
    if (!error.path) error.path = file;
    throw error;
  }
}
// Closed/crashed Chromium profiles can retain OS instance locks. They are
// regenerable IPC artifacts, never Cookies, site storage or customer media.
const transientEntry = (file, databaseFile = null) => ['SingletonLock', 'SingletonSocket', 'SingletonCookie', 'service.sock'].includes(path.basename(file))
  // Only this selected DB's root WAL index is regenerable. Main DB and WAL
  // carry committed data and must remain in the byte-verified backup.
  || Boolean(databaseFile && equalPath(path.resolve(file), path.resolve(`${databaseFile}-shm`)));
function assertDatabaseSidecars(databaseFile) {
  for (const suffix of ['-wal', '-shm', '-journal']) {
    const file = `${databaseFile}${suffix}`;
    let stat;
    try { stat = fs.lstatSync(file); }
    catch (error) { if (error.code === 'ENOENT') continue; throw error; }
    if (!stat.isFile() || stat.isSymbolicLink()) throw fail(`数据库伴随文件不是普通文件，未读取或迁移：${file}`);
  }
}
function inventory(directory, databaseFile = null) {
  const files = {};
  const visit = relative => {
    const file = path.join(directory, relative), stat = fs.lstatSync(file);
    if (relative && transientEntry(file, databaseFile)) {
      if (databaseFile && equalPath(path.resolve(file), path.resolve(`${databaseFile}-shm`)) && (!stat.isFile() || stat.isSymbolicLink())) {
        throw fail(`数据库伴随文件不是普通文件，未读取或迁移：${file}`);
      }
      return;
    }
    if (stat.isSymbolicLink()) throw fail(`旧数据包含符号链接，需先检查其来源：${file}`);
    if (stat.isDirectory()) for (const name of fs.readdirSync(file).sort()) visit(path.join(relative, name));
    else if (stat.isFile()) files[relative] = { size: stat.size, sha256: hashFile(file) };
    else throw fail(`旧数据包含正在使用的通信文件，请关闭旧程序及采集浏览器后重试：${file}`);
  };
  visit(''); return files;
}
function assertSameFiles(first, second) {
  if (JSON.stringify(first) !== JSON.stringify(second)) throw fail('复制期间旧数据发生变化，请关闭旧程序及采集浏览器后重试');
}
function windowsStopCheckScript(sourceDirectory, databaseFile, pid) {
  const encodedFile = Buffer.from(databaseFile).toString('base64');
  const encodedDirectory = Buffer.from(sourceDirectory).toString('base64');
  // Return only bounded diagnostic fields, never a process command line.
  // IndexOf is literal: [] in a directory must not become wildcard syntax.
  return `
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=New-Object Text.UTF8Encoding($false)
function Report($value) { [Console]::WriteLine(($value | ConvertTo-Json -Compress -Depth 4)) }
$db=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encodedFile}'))
$dir=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encodedDirectory}')).TrimEnd('\\','/')
try {
  $f=[IO.File]::Open($db,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::None)
  $f.Dispose()
} catch {
  $cause=$_.Exception.GetBaseException()
  $nativeCode=$cause.HResult -band 65535
  $kind=if ($nativeCode -in @(32,33)) { 'database_busy' } else { 'database_check_failed' }
  Report @{ status=$kind; nativeCode=$nativeCode; errorType=$cause.GetType().Name }; exit 0
}
try {
  $items=@(Get-CimInstance Win32_Process -ErrorAction Stop)
  $matches=@(foreach ($item in $items) {
    if ($item.ProcessId -eq ${pid} -or $item.ProcessId -eq $PID -or [String]::IsNullOrEmpty($item.CommandLine)) { continue }
    $command=$item.CommandLine.Replace('/','\\')
    $needle=$dir.Replace('/','\\')
    $start=0
    while ($start -lt $command.Length) {
      $index=$command.IndexOf($needle,$start,[StringComparison]::OrdinalIgnoreCase)
      if ($index -lt 0) { break }
      $end=$index+$needle.Length
      if ($end -eq $command.Length -or $command[$end] -eq [char]92 -or $command[$end] -eq [char]34 -or $command[$end] -eq [char]39 -or [Char]::IsWhiteSpace($command[$end])) {
        @{ pid=[int]$item.ProcessId; name=[string]$item.Name }; break
      }
      $start=$index+1
    }
  })
  Report @{ status='ok'; processes=$matches }
} catch {
  $cause=$_.Exception.GetBaseException()
  Report @{ status='process_query_failed'; nativeCode=($cause.HResult -band 65535); errorType=$cause.GetType().Name }
}
`;
}
function assertWindowsSourceStopped(sourceDirectory, databaseFile, { run = spawnSync, env = process.env, pid = process.pid } = {}) {
  const executable = path.win32.join(env.SystemRoot || env.WINDIR || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const script = windowsStopCheckScript(sourceDirectory, databaseFile, pid);
  const result = run(executable, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], {
    windowsHide: true, encoding: 'utf8', timeout: 15_000, maxBuffer: 1024 * 1024,
  });
  const stop = (code, message) => { const error = fail(`[${code}] ${message}`); error.code = code; throw error; };
  if (result.error) {
    if (result.error.code === 'ETIMEDOUT') stop('POWERSHELL_TIMEOUT', 'Windows 停止状态检查超过 15 秒；请检查系统 PowerShell/WMI 服务');
    if (result.error.code === 'ENOENT') stop('POWERSHELL_NOT_FOUND', `未找到系统 PowerShell：${executable}`);
    stop('POWERSHELL_START_FAILED', `无法启动 Windows 检查器（${result.error.code || 'UNKNOWN'}）`);
  }
  if (result.status !== 0) stop('POWERSHELL_EXECUTION_FAILED', `Windows 检查脚本执行失败（退出码 ${result.status ?? '未知'}${result.signal ? `，信号 ${result.signal}` : ''}）；不是已确认的旧服务占用`);
  let report;
  try { report = JSON.parse(String(result.stdout || '').replace(/^\uFEFF/, '').trim()); }
  catch { stop('POWERSHELL_INVALID_RESPONSE', 'Windows 检查器未返回有效诊断结果；未确认旧服务占用'); }
  const nativeCode = Number.isInteger(report?.nativeCode) ? report.nativeCode : '未知';
  if (report?.status === 'database_busy') stop('LEGACY_DATABASE_BUSY', `旧数据库仍被程序占用，请退出旧程序和采集浏览器后重试：${databaseFile}（Windows 错误 ${nativeCode}）`);
  if (report?.status === 'database_check_failed') stop('DATABASE_CHECK_FAILED', `无法检查旧数据库的访问状态：${databaseFile}（Windows 错误 ${nativeCode}）；请检查文件权限与路径`);
  if (report?.status === 'process_query_failed') stop('PROCESS_QUERY_FAILED', `Windows 进程查询失败（Windows 错误 ${nativeCode}）；请检查系统 WMI 服务，不能据此认定旧程序仍在运行`);
  if (report?.status !== 'ok' || !Array.isArray(report.processes)
    || report.processes.some(item => !Number.isSafeInteger(item?.pid) || item.pid <= 0 || typeof item.name !== 'string')) {
    stop('POWERSHELL_INVALID_RESPONSE', 'Windows 检查器返回不完整的进程诊断结果');
  }
  if (report.processes.length) {
    const processes = report.processes.slice(0, 8).map(item => `PID ${item.pid} (${item.name.replace(/[\r\n\x00-\x1f]/g, '').slice(0, 80)})`).join('、');
    stop('LEGACY_PROCESS_RUNNING', `发现仍引用旧数据目录的进程：${processes}；目录：${sourceDirectory}。请关闭对应程序后重试`);
  }
}
function assertSourceStopped(sourceDirectory, databaseFile) {
  // Refuse live database handles, including an idle old service. SQLite's
  // writer lock below also closes the race with a writer starting afterward.
  if (process.platform === 'win32') {
    assertWindowsSourceStopped(sourceDirectory, databaseFile);
  } else {
    const result = spawnSync('lsof', ['-t', '--', databaseFile], { encoding: 'utf8', timeout: 15_000 });
    if (result.error || ![0, 1].includes(result.status)) throw fail('无法检查旧数据库是否正在使用；请检查系统 lsof 工具后重试');
    if (result.stdout.trim()) throw fail('旧数据库仍被程序打开，请完全退出旧程序后重试');
    const processes = spawnSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8', timeout: 15_000 });
    if (processes.error || processes.status !== 0) throw fail('无法检查旧采集浏览器是否停止');
    for (const line of processes.stdout.split('\n')) {
      const match = /^\s*(\d+)\s+(.*)$/.exec(line);
      if (match && ![process.pid, process.ppid].includes(Number(match[1])) && match[2].includes(sourceDirectory)) throw fail('旧目录仍被程序或采集浏览器使用，请完全退出后重试');
    }
  }
}
function checkedDatabase(file) {
  const database = new (SQLite())(file, { readOnly: true });
  try {
    const rows = database.prepare('PRAGMA integrity_check').all();
    if (rows.length !== 1 || Object.values(rows[0])[0] !== 'ok') throw fail('数据库完整性检查未通过，原数据和备份均保留');
    return database.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(row => row.name);
  } finally { database.close(); }
}
const quote = value => `"${String(value).replace(/"/g, '""')}"`;
function rewritePath(value, sourceDirectory, targetDirectory) {
  if (typeof value !== 'string' || !path.isAbsolute(value) || !inside(sourceDirectory, path.resolve(value))) return value;
  return path.join(targetDirectory, path.relative(sourceDirectory, path.resolve(value)));
}
const pathKey = /^(?:local_?file|source_?local_?file|avatar_?local_?file|file_?path|source_?path|result_?path|video_?path|audio_?path|image_?path|media_?path|absolute_?path|data_?directory|user_?data_?dir)$/i;
const MEDIA_TABLES = new Set(['assets', 'materials', 'characters', 'image_runs', 'video_runs', 'audio_transcription_runs', 'digital_human_records', 'long_video_projects', 'shot_timeline_records', 'image_decompose_records', 'video_breakdown_records', 'collector_records', 'knowledge_entries', 'messages']);
const MEDIA_JSON = new Set(['metadata_json', 'record_json', 'source_json', 'result_json', 'input_images_json', 'input_media_json', 'result_images_json', 'attachments_json']);
function rewriteJson(value, sourceDirectory, targetDirectory) {
  if (Array.isArray(value)) return value.map(item => rewriteJson(item, sourceDirectory, targetDirectory));
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, pathKey.test(key) ? rewritePath(item, sourceDirectory, targetDirectory) : rewriteJson(item, sourceDirectory, targetDirectory)]));
}
function relocateDatabase(file, sourceDirectory, targetDirectory) {
  const database = new (SQLite())(file);
  const counts = {}, changed = {};
  try {
    database.exec('PRAGMA journal_mode=DELETE; BEGIN IMMEDIATE;');
    const tables = database.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
    const descriptors = tables.map(({ name }) => {
      const columns = database.prepare(`PRAGMA table_info(${quote(name)})`).all();
      const relevant = MEDIA_TABLES.has(name) ? columns.filter(column => pathKey.test(column.name) || MEDIA_JSON.has(column.name)) : [];
      const primary = columns.filter(column => column.pk).sort((a, b) => a.pk - b.pk).map(column => column.name);
      const protectedColumns = columns.filter(column => !relevant.some(item => item.name === column.name)).map(column => column.name);
      const fingerprint = () => {
        const hash = crypto.createHash('sha256');
        if (protectedColumns.length) for (const row of database.prepare(`SELECT ${protectedColumns.map(quote).join(',')} FROM ${quote(name)} ORDER BY ${primary.length ? primary.map(quote).join(',') : 'rowid'}`).iterate()) hash.update(`${JSON.stringify(row)}\n`);
        return hash.digest('hex');
      };
      return { name, columns, relevant, primary, fingerprint, protectedHash: fingerprint(), count: database.prepare(`SELECT COUNT(*) AS count FROM ${quote(name)}`).get().count };
    });
    for (const { name, relevant, primary, count } of descriptors) {
      counts[name] = count;
      // Preserve raw provider exchanges, billing, activation, session and audit
      // values byte-for-byte. Only known persisted media fields are relocated.
      if (!relevant.length) continue;
      if (!primary.length) throw fail(`含媒体路径的表缺少明确主键，需单独处理：${name}`);
      const select = [...new Set([...primary, ...relevant.map(column => column.name)])];
      for (const row of database.prepare(`SELECT ${select.map(quote).join(',')} FROM ${quote(name)}`).iterate()) {
        const updates = {};
        for (const { name: column } of relevant) {
          const original = row[column];
          if (typeof original !== 'string') continue;
          let value = original;
          if (pathKey.test(column)) value = rewritePath(original, sourceDirectory, targetDirectory);
          else {
            let parsed;
            try { parsed = JSON.parse(original); } catch { continue; }
            const relocated = rewriteJson(parsed, sourceDirectory, targetDirectory);
            if (JSON.stringify(parsed) !== JSON.stringify(relocated)) value = JSON.stringify(relocated);
          }
          if (value !== original) updates[column] = value;
        }
        if (!Object.keys(updates).length) continue;
        database.prepare(`UPDATE ${quote(name)} SET ${Object.keys(updates).map(key => `${quote(key)}=?`).join(',')} WHERE ${primary.map(key => `${quote(key)}=?`).join(' AND ')}`).run(...Object.values(updates), ...primary.map(key => row[key]));
        changed[name] = (changed[name] || 0) + 1;
      }
    }
    for (const { name, count, fingerprint, protectedHash } of descriptors) {
      if (database.prepare(`SELECT COUNT(*) AS count FROM ${quote(name)}`).get().count !== count || fingerprint() !== protectedHash) throw fail(`迁移改变受保护的业务数据：${name}`);
    }
    database.exec('COMMIT;'); checkedDatabase(file);
    return { counts, changed };
  } catch (error) { try { database.exec('ROLLBACK;'); } catch {} throw error; }
  finally { database.close(); }
}
function atomicJson(file, value) {
  const temporary = `${file}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
  fs.renameSync(temporary, file);
}

function rollbackDesktopMigration(targetDirectory) {
  const statePath = transactionPath(canonicalDirectory(targetDirectory));
  const record = readRecord(targetDirectory);
  const state = fs.existsSync(statePath) ? JSON.parse(fs.readFileSync(statePath, 'utf8'))
    : record && JSON.parse(fs.readFileSync(path.join(record.backupDirectory, 'manifest.json'), 'utf8'));
  if (!state || state.schema !== 1 || !/^[a-f0-9-]{36}$/.test(state.id) || !equalPath(state.targetDirectory, canonicalDirectory(targetDirectory))
    || state.backupDirectory !== `${state.targetDirectory}.migration-backup-${state.id}`
    || state.targetBefore !== path.join(state.backupDirectory, 'target-before')
    || state.stageDirectory !== path.join(state.backupDirectory, 'prepared')) throw fail(`无法识别恢复记录：${statePath}`);
  const backupStat = fs.lstatSync(state.backupDirectory);
  if (!backupStat.isDirectory() || backupStat.isSymbolicLink()) throw fail('备份目录被重定向，未执行恢复');
  if (fs.existsSync(state.targetBefore)) {
    const beforeStat = fs.lstatSync(state.targetBefore);
    if (!beforeStat.isDirectory() || beforeStat.isSymbolicLink()) throw fail('升级前目录被重定向，未执行恢复');
    const previous = databaseAt(state.targetBefore);
    if (previous) checkedDatabase(path.join(previous.directory, previous.database));
  }
  const lockPath = `${state.targetDirectory}.migration.lock`;
  let staleLock = false;
  if (fs.existsSync(lockPath)) {
    const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    if (!Number.isSafeInteger(lock.pid) || lock.pid < 1) throw fail(`无法识别升级锁：${lockPath}`);
    if (lock.pid !== process.pid) {
      try { process.kill(lock.pid, 0); throw fail('数据升级仍在运行，请等待结束后再恢复'); }
      catch (error) { if (error.code !== 'ESRCH') throw error; staleLock = true; }
    }
  }
  if (fs.existsSync(state.targetDirectory) && readRecord(state.targetDirectory)?.migrationId === state.id) {
    assertSourceStopped(state.targetDirectory, path.join(state.targetDirectory, CURRENT_DB));
    if (fs.existsSync(path.join(state.backupDirectory, 'reverted-target'))) throw fail('此升级已恢复过，之前保留的新目录不可覆盖');
    fs.renameSync(state.targetDirectory, path.join(state.backupDirectory, 'reverted-target'));
  }
  if (fs.existsSync(state.targetBefore)) {
    if (fs.existsSync(state.targetDirectory)) throw fail(`目标目录已有其他内容，未覆盖：${state.targetDirectory}；原目录保留在 ${state.targetBefore}`);
    fs.renameSync(state.targetBefore, state.targetDirectory);
  }
  atomicJson(path.join(state.backupDirectory, 'rollback.json'), { at: new Date().toISOString(), targetDirectory: state.targetDirectory });
  fs.rmSync(statePath, { force: true });
  if (staleLock) fs.unlinkSync(lockPath);
  return { directory: state.targetDirectory, backupDirectory: state.backupDirectory, rolledBack: true };
}

function prepareDesktopData({ appData, env = process.env, checkSourceStopped = assertSourceStopped, onProgress = () => {}, afterPhase = () => {} } = {}) {
  const plan = resolveDesktopDataDirectory({ appData, env });
  if (!plan.migration) return plan;
  const { sourceDirectory, sourceDatabase, targetDirectory } = plan.migration;
  if (!equalPath(sourceDirectory, targetDirectory) && (inside(sourceDirectory, targetDirectory) || inside(targetDirectory, sourceDirectory))) throw fail('旧目录与目标目录互相嵌套，不能安全迁移');
  const databaseFile = path.join(sourceDirectory, sourceDatabase);
  checkSourceStopped(sourceDirectory, databaseFile);
  assertDatabaseSidecars(databaseFile);
  checkedDatabase(databaseFile);
  let targetSnapshot = null;
  if (!equalPath(sourceDirectory, targetDirectory) && fs.existsSync(targetDirectory)) {
    const unexpected = fs.readdirSync(targetDirectory).filter(name => !['storage-location.json', '.DS_Store'].includes(name));
    if (unexpected.length) throw fail(`新目录已有未识别数据，未覆盖：${targetDirectory}；请先备份并检查此目录`);
    targetSnapshot = { stat: fs.lstatSync(targetDirectory), files: inventory(targetDirectory) };
  }
  fs.mkdirSync(path.dirname(targetDirectory), { recursive: true, mode: 0o700 });
  const lockPath = `${targetDirectory}.migration.lock`;
  let lock;
  try { lock = fs.openSync(lockPath, 'wx', 0o600); }
  catch (error) { if (error.code === 'EEXIST') throw fail(`另一次升级正在进行或已中断：${lockPath}；请检查进程和升级记录后重试`); throw error; }
  const id = crypto.randomUUID(), backupDirectory = `${targetDirectory}.migration-backup-${id}`;
  const statePath = transactionPath(targetDirectory);
  const state = { schema: 1, id, sourceDirectory, sourceDatabase, targetDirectory, backupDirectory, stageDirectory: path.join(backupDirectory, 'prepared'), targetBefore: path.join(backupDirectory, 'target-before'), phase: 'started' };
  let source, backupVerified = false, operation = '开始迁移';
  try {
    fs.writeFileSync(lock, JSON.stringify({ pid: process.pid, id }));
    fs.mkdirSync(backupDirectory, { mode: 0o700 });
    const phase = value => { state.phase = value; atomicJson(statePath, state); afterPhase(value, state); };
    phase('started'); onProgress('正在备份旧工作台，请保持旧程序及采集浏览器关闭');
    operation = '打开旧数据库并取得写保护';
    source = new (SQLite())(databaseFile);
    source.exec('PRAGMA busy_timeout=0; BEGIN IMMEDIATE;');
    operation = '校验原目录文件';
    const originalFiles = inventory(sourceDirectory, databaseFile);
    const originalDirectory = path.join(backupDirectory, 'original');
    operation = '复制原目录备份';
    fs.cpSync(sourceDirectory, originalDirectory, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true, filter: file => !transientEntry(file, databaseFile) });
    operation = '验证备份与原目录一致';
    assertSameFiles(originalFiles, inventory(originalDirectory, path.join(originalDirectory, sourceDatabase)));
    assertSameFiles(originalFiles, inventory(sourceDirectory, databaseFile));
    atomicJson(path.join(backupDirectory, 'manifest.json'), { ...state, sourceFiles: originalFiles, regenerableExcluded: [`${sourceDatabase}-shm`], createdAt: new Date().toISOString() });
    backupVerified = true;
    phase('backed-up');
    operation = '准备迁移副本';
    fs.cpSync(originalDirectory, state.stageDirectory, { recursive: true, errorOnExist: true, force: false });
    // The copied WAL belongs to the same locked source snapshot. Open it under
    // its original name before renaming, then checkpoint only the copied DB.
    const stagedDatabase = path.join(state.stageDirectory, sourceDatabase);
    operation = '校验并更新副本媒体路径';
    const validation = relocateDatabase(stagedDatabase, sourceDirectory, targetDirectory);
    if (sourceDatabase !== CURRENT_DB) fs.renameSync(stagedDatabase, path.join(state.stageDirectory, CURRENT_DB));
    for (const name of [CURRENT_DB, LEGACY_DB]) for (const suffix of ['-wal', '-shm', '-journal']) fs.rmSync(path.join(state.stageDirectory, `${name}${suffix}`), { force: true });
    // Only known application JSON sidecars contain physical local media paths.
    for (const relative of ['remake-inspiration/current.json', 'video-replacement-inspiration/current.json']) {
      const file = path.join(state.stageDirectory, relative);
      if (!fs.existsSync(file)) continue;
      const original = JSON.parse(fs.readFileSync(file, 'utf8'));
      atomicJson(file, rewriteJson(original, sourceDirectory, targetDirectory));
    }
    if (fs.existsSync(path.join(state.stageDirectory, 'storage-location.json'))) atomicJson(path.join(state.stageDirectory, 'storage-location.json'), { dataDirectory: targetDirectory });
    const record = { schema: 1, migrationId: id, sourceDirectory, sourceDatabase, targetDirectory, backupDirectory, completedAt: new Date().toISOString(), validation };
    atomicJson(path.join(state.stageDirectory, RECORD), record);
    checkedDatabase(path.join(state.stageDirectory, CURRENT_DB));
    operation = '最终校验原目录未变化';
    assertSameFiles(originalFiles, inventory(sourceDirectory, databaseFile));
    source.exec('ROLLBACK;'); source.close(); source = null;
    phase('validated'); onProgress('备份校验通过，正在切换到新数据目录');
    operation = '切换数据目录';
    if (!equalPath(sourceDirectory, targetDirectory)) {
      // A target created/populated while backup is running belongs to someone
      // else. Preserve it rather than hiding it in target-before and selecting
      // our staged workspace as if nothing changed.
      const targetExists = fs.existsSync(targetDirectory);
      if (targetExists !== Boolean(targetSnapshot)) throw fail('迁移期间目标目录发生变化，未覆盖；请重新扫描数据目录');
      if (targetExists) {
        const stat = fs.lstatSync(targetDirectory);
        if (!stat.isDirectory() || stat.isSymbolicLink() || stat.dev !== targetSnapshot.stat.dev || stat.ino !== targetSnapshot.stat.ino
          || JSON.stringify(inventory(targetDirectory)) !== JSON.stringify(targetSnapshot.files)) throw fail('迁移期间目标目录发生变化，未覆盖；请重新扫描数据目录');
      }
    }
    if (fs.existsSync(targetDirectory)) fs.renameSync(targetDirectory, state.targetBefore);
    phase('target-preserved');
    fs.renameSync(state.stageDirectory, targetDirectory);
    fs.chmodSync(targetDirectory, 0o700);
    fs.chmodSync(path.join(targetDirectory, CURRENT_DB), 0o600);
    phase('installed');
    checkedDatabase(path.join(targetDirectory, CURRENT_DB));
    atomicJson(path.join(backupDirectory, 'completed.json'), record);
    fs.unlinkSync(statePath);
    return { directory: targetDirectory, source: 'migrated', migration: record };
  } catch (error) {
    if (source) { try { source.exec('ROLLBACK;'); } catch {} try { source.close(); } catch {} source = null; }
    let recovery = '';
    if (fs.existsSync(statePath)) try { rollbackDesktopMigration(targetDirectory); recovery = '已恢复升级前目录'; }
    catch { recovery = `恢复记录：${statePath}；请运行数据恢复工具 --rollback`; }
    const detail = `${error.code ? `；错误 ${error.code}` : ''}${error.syscall ? `；操作 ${error.syscall}` : ''}${error.path ? `；文件 ${error.path}` : ''}`;
    const backupStatus = backupVerified ? '已校验的完整备份保留在' : '备份未完成；仅保留诊断目录与可能的部分副本，不能作为完整备份：';
    throw fail(`数据升级失败：${error.message}（阶段：${operation}${detail}）；${recovery}；原目录保留；${backupStatus} ${backupDirectory}`);
  } finally { fs.closeSync(lock); fs.rmSync(lockPath, { force: true }); }
}

module.exports = { canonicalDirectory, databaseAt, resolveDesktopDataDirectory, prepareDesktopData, rollbackDesktopMigration, assertSourceStopped, assertWindowsSourceStopped, windowsStopCheckScript };
