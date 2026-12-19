import { spawn } from 'node:child_process';
import { watch } from 'node:fs';
import path from 'node:path';
import { createServer } from 'vite';

const root = process.cwd();
const executable = (name) => path.join(root, 'node_modules', '.bin', `${name}${process.platform === 'win32' ? '.cmd' : ''}`);
let electron;
let compiling = false;
let compileAgain = false;
let restartTimer;
const electronEnvironment = { ...process.env };
delete electronEnvironment.ELECTRON_RUN_AS_NODE;

function run(command, args) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd: root, stdio: 'inherit' });
    child.once('exit', (code) => resolve(code ?? 1));
  });
}

function launchElectron() {
  electron = spawn(executable('electron'), ['.'], { cwd: root, stdio: 'inherit', env: electronEnvironment });
}

async function compileAndRestart() {
  if (compiling) {
    compileAgain = true;
    return;
  }
  compiling = true;
  const code = await run(executable('tsc'), ['-p', 'electron/tsconfig.json']);
  if (code === 0) {
    if (!electron || electron.exitCode !== null) launchElectron();
    else console.log('[media-renamer] Main-process changes compiled. The running app was not restarted because a file operation may be active. Restart it manually when rename:status reports running: false.');
  }
  compiling = false;
  if (compileAgain) {
    compileAgain = false;
    void compileAndRestart();
  }
}

const server = await createServer();
await server.listen();
const [devUrl] = server.resolvedUrls?.local ?? [];
if (!devUrl) {
  await server.close();
  throw new Error('Vite did not report a local development URL.');
}
electronEnvironment.VITE_DEV_SERVER_URL = devUrl;
server.printUrls();

const watcher = watch(path.join(root, 'electron'), { recursive: true }, (_event, filename) => {
  if (!filename || (!filename.endsWith('.ts') && !filename.endsWith('.cts'))) return;
  clearTimeout(restartTimer);
  restartTimer = setTimeout(() => void compileAndRestart(), 120);
});

async function shutdown() {
  clearTimeout(restartTimer);
  watcher.close();
  electron?.kill('SIGTERM');
  await server.close();
}

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
launchElectron();
