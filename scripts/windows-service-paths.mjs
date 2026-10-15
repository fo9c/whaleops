import path from 'node:path';
import desktopData from './desktop-data.cjs';

function optionsFor(env) {
  const appData = env.APPDATA || (env.USERPROFILE ? path.join(env.USERPROFILE, 'AppData', 'Roaming') : undefined);
  return { appData, env };
}

/** Discovery is read-only; a legacy result includes a single-source upgrade plan. */
export function resolveServiceDataDirectory({ env = process.env } = {}) {
  return desktopData.resolveDesktopDataDirectory(optionsFor(env));
}

/** Called before opening the API, never while the old service is running. */
export function prepareServiceDataDirectory({ env = process.env, ...options } = {}) {
  return desktopData.prepareDesktopData({ ...optionsFor(env), ...options });
}

export function rollbackServiceDataDirectory({ env = process.env } = {}) {
  const { appData } = optionsFor(env);
  const explicit = env.YINGYAN_DATA_DIR?.trim();
  if (explicit && !path.isAbsolute(explicit)) throw new Error('YINGYAN_DATA_DIR 必须是绝对路径');
  if (!explicit && (!appData || !path.isAbsolute(appData))) throw new Error('无法确定用户数据目录');
  return desktopData.rollbackDesktopMigration(explicit || path.join(appData, 'whaleops'));
}
