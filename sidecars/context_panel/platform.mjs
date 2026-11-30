import { homedir } from 'node:os';
import { join } from 'node:path';

export function resolveAppStoragePath(target = process.platform, env = process.env, home = homedir()) {
  if (target === 'win32') {
    return join(env.APPDATA || join(home, 'AppData', 'Roaming'), 'Antigravity', 'app_storage.json');
  }
  return join(home, 'Library', 'Application Support', 'Antigravity', 'app_storage.json');
}

export function resolveHudExecutable(projectDir, target = process.platform) {
  if (target === 'win32') return join(projectDir, 'bin', 'ContextHUDHelper.exe');
  if (target === 'darwin') {
    return join(projectDir, 'bin', 'ContextHUDHelper.app', 'Contents', 'MacOS', 'ContextHUDHelper');
  }
  return null;
}
