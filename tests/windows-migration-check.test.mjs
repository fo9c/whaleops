import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import desktopData from '../electron/desktop-data.cjs';

const { assertWindowsSourceStopped, windowsStopCheckScript } = desktopData;
const source = 'C:\\Users\\lenovo\\AppData\\Roaming\\鲸鱼 AI';
const database = `${source}\\yingyan.db`;
const invoke = result => assertWindowsSourceStopped(source, database, {
  env: { SystemRoot: 'C:\\Windows' }, pid: 123, run: () => result,
});
const response = report => ({ status: 0, stdout: JSON.stringify(report), stderr: '' });
function expectsCode(result, code, text) {
  assert.throws(() => invoke(result), error => {
    assert.equal(error.code, code);
    assert.match(error.message, text);
    assert.match(error.message, /未新建空数据库，也未合并任何数据库/);
    return true;
  });
}

test('Windows checker uses absolute system PowerShell and a correctly encoded script', () => {
  assertWindowsSourceStopped(source, database, {
    env: { SystemRoot: 'D:\\Windows' }, pid: 123,
    run(executable, args, options) {
      assert.equal(executable, 'D:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
      assert.equal(args.at(-2), '-EncodedCommand');
      assert.equal(Buffer.from(args.at(-1), 'base64').toString('utf16le'), windowsStopCheckScript(source, database, 123));
      assert.equal(options.timeout, 15_000);
      assert.equal(options.windowsHide, true);
      return response({ status: 'ok', processes: [] });
    },
  });
});
test('Windows checker accepts an empty structured response and UTF8 BOM', () => {
  invoke(response({ status: 'ok', processes: [] }));
  invoke({ ...response({ status: 'ok', processes: [] }), stdout: '\uFEFF{"status":"ok","processes":[]}' });
});
test('missing PowerShell, timeout and start failure are not misreported as live old programs', () => {
  expectsCode({ error: { code: 'ENOENT' } }, 'POWERSHELL_NOT_FOUND', /未找到系统 PowerShell/);
  expectsCode({ error: { code: 'ETIMEDOUT' } }, 'POWERSHELL_TIMEOUT', /超过 15 秒/);
  expectsCode({ error: { code: 'EACCES' } }, 'POWERSHELL_START_FAILED', /EACCES/);
});
test('execution failures, invalid JSON and incomplete process reports fail closed', () => {
  expectsCode({ status: 1, stdout: '', stderr: 'private command line is not copied' }, 'POWERSHELL_EXECUTION_FAILED', /退出码 1/);
  expectsCode({ status: 0, stdout: '123' }, 'POWERSHELL_INVALID_RESPONSE', /不完整/);
  expectsCode({ status: 0, stdout: '' }, 'POWERSHELL_INVALID_RESPONSE', /有效诊断/);
  expectsCode(response({ status: 'ok', processes: [{ pid: '123', name: 'node.exe' }] }), 'POWERSHELL_INVALID_RESPONSE', /不完整/);
});
test('file sharing violations are distinct from permissions and WMI failures', () => {
  expectsCode(response({ status: 'database_busy', nativeCode: 32 }), 'LEGACY_DATABASE_BUSY', /旧数据库仍被程序占用.*Windows 错误 32/);
  expectsCode(response({ status: 'database_check_failed', nativeCode: 5 }), 'DATABASE_CHECK_FAILED', /文件权限与路径/);
  expectsCode(response({ status: 'process_query_failed', nativeCode: 5 }), 'PROCESS_QUERY_FAILED', /WMI 服务/);
});
test('live process diagnostics contain only safe process name and PID, never command lines', () => {
  const result = response({ status: 'ok', processes: [{ pid: 456, name: 'chrome.exe', commandLine: '--api-key=fixture-private-value' }] });
  assert.throws(() => invoke(result), error => {
    assert.equal(error.code, 'LEGACY_PROCESS_RUNNING');
    assert.match(error.message, /PID 456 \(chrome.exe\)/);
    assert.ok(error.message.includes(source));
    assert.ok(!error.message.includes('fixture-private-value'));
    return true;
  });
});
test('PowerShell matching is literal, has directory boundaries and does not exempt all descendants', () => {
  const script = windowsStopCheckScript('C:\\data\\a[b]', 'C:\\data\\a[b]\\yingyan.db', 123);
  assert.ok(script.includes(".IndexOf($needle,$start,[StringComparison]::OrdinalIgnoreCase)"));
  assert.ok(script.includes('$command[$end]'));
  assert.ok(script.includes('$item.ProcessId -eq 123 -or $item.ProcessId -eq $PID'));
  assert.ok(!script.includes('-like'));
  assert.ok(!script.includes('ParentProcessId'));
  assert.ok(script.includes('[IO.FileShare]::None'));
  assert.ok(script.includes('@{ pid=[int]$item.ProcessId; name=[string]$item.Name }'));
});
test('Electron opens a separate shell and never migrates automatically during startup', () => {
  const main = fs.readFileSync(new URL('../electron/main.cjs', import.meta.url), 'utf8');
  const rollback = main.indexOf('desktopRollbackResult = rollbackDesktopMigration(defaultUserDataPath)');
  const setUserData = main.indexOf('app.setPath("userData"');
  const ready = main.indexOf('app.whenReady()');
  assert.ok(setUserData > 0 && setUserData < ready);
  assert.ok(rollback > 0 && rollback < setUserData);
  assert.ok(main.includes('app.setPath("userData", desktopShellDirectory)'));
  assert.ok(main.includes('app.setPath("sessionData", desktopShellDirectory)'));
  assert.ok(!main.includes('prepareDesktopData('));
  assert.ok(!main.includes('dialog.showErrorBox("鲸鱼 AI 数据升级检查失败"'));
  assert.ok(main.includes('ipcMain.handle("storage:apply"'));
  assert.ok(main.includes('&& !maintenanceRequested) await startResolvedStorage()'));
  assert.ok(!main.slice(ready).includes('rollbackDesktopMigration('));
});
