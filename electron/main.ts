import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, Notification, safeStorage, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AniListClient } from './anilist.js';
import { MetadataWorkerClient, metadataWorkerConfigFromEnv, normalizeMetadataWorkerConfig, savedMetadataWorkerConfig, type MetadataWorkerConfig } from './metadataWorker.js';
import { TmdbClient } from './tmdb.js';
import { hasTmdbHelper, nativeTmdbFetch } from './tmdbNative.js';
import { directTvdbShow, directTvdbShowDetails, selectTvdbSeriesMatch, TvdbClient, tvdbLanguageCode } from './tvdb.js';
import { expandMediaPaths, isImportableVideoFile, isVideoFile, VIDEO_FILE_EXTENSIONS } from './mediaFiles.js';
import { probeMedia } from './mediaProbe.js';
import { fetchArtworkDataUrl, stageGeneratedAssets } from './generatedAssets.js';
import { preflightRenameItems, renamePreflightItems } from './renamePreflight.js';
import { executeRenamePlan, readLatestRenameOperation, renameGroupProgress, resolveRenameCollisions, undoRenameOperation, type RenameBatchPhase, type RenameCollisionGroup, type RenameFileProgress, type RenameOperation } from './renameExecution.js';
import { discoverMediaCompanions } from './mediaCompanions.js';
import { normalizePreferences, readPreferences, writePreferences, type PersistedPreferences } from './preferences.js';
import { MediaFileMonitor, type WatchedFileChange } from './fileMonitor.js';
import { MetadataCache } from './metadataCache.js';
import { discoverExtensions, ensureExtensionWorkspace, inspectExtensionPackage, installExtension, uninstallExtension } from './extensions.js';
import { mergeEpisodeArtwork } from './episodeMetadata.js';
import { ExtensionSecretVault } from './extensionSecrets.js';
import { publishRenameStatistics, readRenameStatistics, recordCompletedRename, summarizeRenameStatistics } from './renameStatistics.js';
import { textEditContextMenu } from './editContextMenu.js';
import { windowChromeOptions } from './windowChrome.js';
import { notificationTestContent, renameCompletionNotification, renameFailureNotification, type NotificationTestKind } from './completionNotification.js';
import { portableDataDirectory } from './portableData.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const portableUserData = portableDataDirectory(process.env, process.platform);
if (portableUserData) {
  fs.mkdirSync(portableUserData, { recursive: true });
  app.setPath('userData', portableUserData);
  app.setPath('sessionData', path.join(portableUserData, 'session'));
}
const appIconPath = path.join(app.getAppPath(), 'assets', 'app-icon.png');
const allowedExternalUrls = new Set([
  'https://github.com/manix84',
  'https://github.com/manix84/media-renamer',
  'https://github.com/sponsors/manix84',
  'https://www.themoviedb.org/',
  'https://thetvdb.com/',
  'https://anilist.co/',
]);
type DebugLevel = 'info' | 'success' | 'warning' | 'error';
type DebugEntry = { id: number; timestamp: number; level: DebugLevel; message: string; detail?: string };

let debugWindow: BrowserWindow | undefined;
let mainWindow: BrowserWindow | undefined;
let debugSequence = 0;
let debugEntries: DebugEntry[] = [];
let lastRename: { operation: RenameOperation; logPath: string } | undefined;
let persistedPreferences: PersistedPreferences | undefined;
let preferenceWrite = Promise.resolve();
let renameRunning = false;
let activeRenameControl: 'stop' | 'undo' | undefined;
type RenameProgressState = { operation: 'rename' | 'undo'; completed: number; total: number; groupCompleted?: number; groupTotal?: number; groupIndex?: number; groupsTotal?: number; file?: RenameFileProgress; batchPhase?: RenameBatchPhase; updatedAt?: number };
type ActiveRenameState = {
  startedAt: number;
  mediaKind: 'movies' | 'shows';
  moved: boolean;
  progress: RenameProgressState;
  control?: 'stop' | 'undo';
  recoveryItems: Array<{ sourcePath: string; targetPath: string }>;
};
let activeRenameState: ActiveRenameState | undefined;
let renameCloseWarningOpen = false;
let metadataStore: MetadataCache | undefined;
let extensionSecretStore: ExtensionSecretVault | undefined;
const PROVIDER_SECRET_OWNER = 'media-renamer.providers';
const METADATA_WORKER_CONFIG_KEY = 'metadata-worker-config';
let savedWorkerConfig: MetadataWorkerConfig | undefined;
let workerConfigError: string | undefined;
const providerSecrets: Partial<Record<'TMDB_ACCESS_TOKEN' | 'TVDB_API_KEY' | 'TVDB_SUBSCRIBER_PIN', string>> = {};
let watchedMediaPaths: string[] = [];
const mediaFileMonitor = new MediaFileMonitor((changes) => {
  const replacements = new Map(changes.filter((change): change is Extract<WatchedFileChange, { type: 'moved' }> => change.type === 'moved').map((change) => [change.previousPath, change.path]));
  const deleted = new Set(changes.filter((change) => change.type === 'deleted').map((change) => change.path));
  watchedMediaPaths = watchedMediaPaths.flatMap((filePath) => deleted.has(filePath) ? [] : [replacements.get(filePath) ?? filePath]);
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('files:changed', changes);
});

function renameHistoryDirectory(): string {
  return path.join(app.getPath('userData'), 'rename-history');
}

function preferencesFilePath(): string {
  return path.join(app.getPath('userData'), 'preferences.json');
}

function installedExtensionsDirectory(): string {
  return path.join(app.getPath('userData'), 'extensions');
}

function extensionSecrets(): ExtensionSecretVault {
  return extensionSecretStore ??= new ExtensionSecretVault(path.join(app.getPath('userData'), 'extension-secrets.json'), {
    available: () => safeStorage.isEncryptionAvailable(),
    seal: (value) => safeStorage.encryptString(value),
    unseal: (value) => safeStorage.decryptString(value),
  });
}

const providerSecretKeys = {
  TMDB_ACCESS_TOKEN: 'tmdb-access-token',
  TVDB_API_KEY: 'tvdb-api-key',
  TVDB_SUBSCRIBER_PIN: 'tvdb-subscriber-pin',
} as const;

async function loadProviderSecrets(): Promise<void> {
  try {
    if ((await extensionSecrets().keys(PROVIDER_SECRET_OWNER)).includes(METADATA_WORKER_CONFIG_KEY)) {
      if (!extensionSecrets().available()) throw new Error('Secure storage unavailable.');
      const raw = await extensionSecrets().get(PROVIDER_SECRET_OWNER, METADATA_WORKER_CONFIG_KEY);
      if (!raw) throw new Error('Missing Worker configuration.');
      savedWorkerConfig = savedMetadataWorkerConfig(raw);
    }
  } catch { workerConfigError = 'Saved metadata Worker configuration could not be read. Reconfigure or remove it in Preferences > API keys.'; }
  if (!extensionSecrets().available()) return;
  for (const [name, key] of Object.entries(providerSecretKeys) as Array<[keyof typeof providerSecretKeys, string]>) {
    const value = await extensionSecrets().get(PROVIDER_SECRET_OWNER, key);
    if (value) providerSecrets[name] = value;
  }
}

function renameStatisticsFilePath(): string {
  return path.join(app.getPath('userData'), 'rename-statistics.json');
}

async function publishStatisticsToEnabledExtensions(providedSummary?: ReturnType<typeof summarizeRenameStatistics>, requestedExtensionId?: string): Promise<number> {
  const summary = providedSummary ?? summarizeRenameStatistics(await readRenameStatistics(renameStatisticsFilePath()));
  const [extensions, preferences] = await Promise.all([discoverExtensions(extensionSources()), loadPreferences()]);
  let published = 0;
  for (const extension of extensions) {
    if (requestedExtensionId && extension.id !== requestedExtensionId) continue;
    const preference = preferences.extensions?.[extension.id];
    if (!preference?.enabled) continue;
    for (const adapter of extension.statisticsAdapters ?? []) {
      if (!preference.grantedCapabilities?.includes(adapter.capability)) continue;
      const baseUrl = preference.settings[adapter.urlSettingKey];
      const token = await extensionSecrets().get(extension.id, adapter.tokenSettingKey);
      if (!baseUrl || !token) continue;
      await publishRenameStatistics({ baseUrl, token, entityPrefix: adapter.entityPrefix, applicationVersion: app.getVersion() }, summary);
      published += 1;
    }
  }
  if (requestedExtensionId && published === 0) throw new Error('Home Assistant publishing is not fully configured. Check that the extension, statistics access, URL, and access token are all enabled.');
  return published;
}

function extensionSources(): Array<{ directory: string; source: 'installed' | 'preinstalled' | 'development' }> {
  const preinstalled = app.isPackaged ? path.join(process.resourcesPath, 'extensions') : path.join(app.getAppPath(), 'extensions-preinstalled');
  const development = (process.env.MEDIA_RENAMER_DEV_EXTENSIONS ?? path.join(app.getAppPath(), 'extensions-dev')).split(path.delimiter).filter(Boolean);
  return [
    { directory: preinstalled, source: 'preinstalled' },
    ...(!app.isPackaged ? development.map((directory) => ({ directory: path.resolve(directory), source: 'development' as const })) : []),
    { directory: installedExtensionsDirectory(), source: 'installed' },
  ];
}

function metadataCache(): MetadataCache {
  return metadataStore ??= new MetadataCache(path.join(app.getPath('userData'), 'metadata-cache.json'));
}

const SEARCH_CACHE_AGE = 6 * 60 * 60 * 1000;
const SHOW_SEARCH_CACHE_VERSION = 3;
const DETAILS_CACHE_AGE = 7 * 24 * 60 * 60 * 1000;
// v5 keeps light-background logo selection in TMDB's quality order.
const DETAILS_CACHE_VERSION = 6;
const EPISODE_CACHE_AGE = 30 * 24 * 60 * 60 * 1000;
const EPISODE_CACHE_VERSION = 6;

async function loadPreferences(): Promise<PersistedPreferences> {
  return persistedPreferences ??= await readPreferences(preferencesFilePath());
}

async function latestRename() {
  return lastRename ??= await readLatestRenameOperation(renameHistoryDirectory());
}

function localEnv(name: string): string | undefined {
  const saved = providerSecrets[name as keyof typeof providerSecrets];
  if (saved) return saved;
  if (process.env[name]) return process.env[name];
  for (const filePath of [path.join(app.getPath('userData'), '.env'), path.join(app.getAppPath(), '.env')]) {
    try {
      const env = fs.readFileSync(filePath, 'utf8');
      const line = env.split(/\r?\n/).find((entry) => entry.trimStart().startsWith(`${name}=`));
      const value = line?.split('=').slice(1).join('=').trim().replace(/^(['"])(.*)\1$/, '$2');
      if (value) return value;
    } catch { /* Try the next supported environment file. */ }
  }
  return undefined;
}

async function tmdbLogoLuminance(value: string): Promise<number | undefined> {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.hostname !== 'image.tmdb.org') return undefined;
  const response = await fetch(url, { headers: { accept: 'image/png,image/webp,image/*' }, signal: AbortSignal.timeout(8_000) });
  if (!response.ok || !response.headers.get('content-type')?.toLocaleLowerCase().startsWith('image/')) return undefined;
  const declaredSize = Number(response.headers.get('content-length'));
  if (Number.isFinite(declaredSize) && declaredSize > 5_000_000) return undefined;
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!bytes.length || bytes.length > 5_000_000) return undefined;
  const image = nativeImage.createFromBuffer(bytes);
  if (image.isEmpty()) return undefined;
  const size = image.getSize();
  const sample = size.width > 96 ? image.resize({ width: 96, quality: 'good' }) : image;
  const bitmap = sample.toBitmap();
  let luminance = 0;
  let weight = 0;
  for (let index = 0; index + 3 < bitmap.length; index += 4) {
    const alpha = bitmap[index + 3] / 255;
    if (alpha < .2) continue;
    luminance += ((bitmap[index] + bitmap[index + 1] + bitmap[index + 2]) / (3 * 255)) * alpha;
    weight += alpha;
  }
  return weight ? luminance / weight : undefined;
}

function metadataWorkerConfig(): MetadataWorkerConfig | undefined {
  if (workerConfigError) throw new Error(workerConfigError);
  return savedWorkerConfig ?? metadataWorkerConfigFromEnv(localEnv('MEDIA_RENAMER_WORKER_URL'), localEnv('MEDIA_RENAMER_WORKER_KEY'));
}

function metadataWorker(): MetadataWorkerClient | undefined {
  const config = metadataWorkerConfig();
  return config ? new MetadataWorkerClient(config) : undefined;
}

async function metadataProviderStatus() {
  const direct = { configured: Boolean(localEnv('TMDB_ACCESS_TOKEN')) || (app.isPackaged && hasTmdbHelper(process.resourcesPath)), tvdbConfigured: Boolean(localEnv('TVDB_API_KEY')) };
  let config: MetadataWorkerConfig | undefined;
  try { config = metadataWorkerConfig(); } catch (reason) {
    return { configured: false, tvdbConfigured: false, workerActive: true, workerSaved: Boolean(savedWorkerConfig || workerConfigError), workerError: reason instanceof Error ? reason.message : 'Worker configuration is invalid.', workerUrl: undefined };
  }
  if (!config) return { ...direct, workerActive: false, workerSaved: false, workerUrl: undefined, workerError: undefined };
  try {
    const status = await new MetadataWorkerClient(config).status();
    return { configured: status.tmdb, tvdbConfigured: status.tvdb, workerActive: true, workerSaved: Boolean(savedWorkerConfig), workerUrl: config.url, workerError: undefined };
  } catch (reason) {
    // Configured is not a connectivity assertion: keep cache-based workflows usable during outages.
    return { configured: true, tvdbConfigured: true, workerActive: true, workerSaved: Boolean(savedWorkerConfig), workerUrl: config.url, workerError: reason instanceof Error ? reason.message : 'Worker status unavailable.' };
  }
}

function tmdb(): TmdbClient {
  const worker = metadataWorker();
  if (worker) return new TmdbClient(undefined, worker.providerFetch('tmdb'), tmdbLogoLuminance);
  const token = localEnv('TMDB_ACCESS_TOKEN');
  if (token) return new TmdbClient(token, fetch, tmdbLogoLuminance);
  if (app.isPackaged && hasTmdbHelper(process.resourcesPath)) return new TmdbClient(undefined, nativeTmdbFetch(process.resourcesPath), tmdbLogoLuminance);
  throw new Error('TMDB is not configured. Add a TMDB access token in Preferences > API keys.');
}

let tvdbClient: TvdbClient | undefined;
function aniList(): AniListClient {
  const worker = metadataWorker();
  return worker ? new AniListClient(worker.providerFetch('anilist')) : new AniListClient();
}
function tvdb(): TvdbClient {
  const worker = metadataWorker();
  if (worker) return new TvdbClient(undefined, undefined, worker.providerFetch('tvdb'), true);
  const apiKey = localEnv('TVDB_API_KEY');
  if (!apiKey) throw new Error('TVDB is not configured. Add a TVDB API key in Preferences > API keys.');
  return tvdbClient ??= new TvdbClient(apiKey, localEnv('TVDB_SUBSCRIBER_PIN'));
}

function textArgument(value: unknown, name: string): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 200) throw new Error(`Invalid ${name}.`);
  return value.trim();
}

function mediaPathArgument(value: unknown): string {
  if (typeof value !== 'string' || !path.isAbsolute(value) || value.length > 32_768 || !isVideoFile(value)) throw new Error('Invalid media file path.');
  return value;
}

function createWindow() {
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 980,
    minHeight: 640,
    ...windowChromeOptions(process.platform),
    backgroundColor: '#0b0e14',
    icon: appIconPath,
    webPreferences: {
      preload: path.join(here, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  mainWindow = window;
  installTextEditContextMenu(window);
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (allowedExternalUrls.has(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  window.on('close', (event) => {
    if (!renameRunning) return;
    event.preventDefault();
    if (renameCloseWarningOpen) return;
    renameCloseWarningOpen = true;
    void dialog.showMessageBox(window, {
      type: 'warning',
      buttons: ['Keep Media Renamer open'],
      defaultId: 0,
      title: 'File operation in progress',
      message: 'Media Renamer cannot close or restart while files are being moved.',
      detail: 'Wait for the operation to finish, or use Stop or Undo in the progress window first.',
    }).finally(() => { renameCloseWarningOpen = false; });
  });
  window.on('closed', () => { if (mainWindow === window) mainWindow = undefined; });

  const devUrl = process.env.VITE_DEV_SERVER_URL ?? 'http://localhost:5173';
  if (!app.isPackaged) void window.loadURL(devUrl);
  else void window.loadFile(path.join(here, '../dist/index.html'));
}

function showCompletionNotification(content: { title: string; body: string }): boolean {
  if (!Notification.isSupported()) return false;
  try {
    const notification = new Notification({ ...content, icon: appIconPath });
    notification.on('click', () => {
      if (!mainWindow || mainWindow.isDestroyed()) createWindow();
      mainWindow?.show();
      mainWindow?.focus();
    });
    notification.show();
    return true;
  } catch (error) {
    debugEntries = [...debugEntries.slice(-499), { id: ++debugSequence, timestamp: Date.now(), level: 'warning', message: 'System notification could not be shown', detail: error instanceof Error ? error.message : String(error) }];
    publishDebugEntries();
    return false;
  }
}

function createDebugWindow() {
  if (debugWindow && !debugWindow.isDestroyed()) {
    debugWindow.show();
    debugWindow.focus();
    return;
  }

  debugWindow = new BrowserWindow({
    width: 620,
    height: 700,
    minWidth: 420,
    minHeight: 320,
    title: 'Media Renamer Debug Console',
    backgroundColor: '#0a0d14',
    webPreferences: {
      preload: path.join(here, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  installTextEditContextMenu(debugWindow);
  debugWindow.on('closed', () => { debugWindow = undefined; });

  const devUrl = process.env.VITE_DEV_SERVER_URL ?? 'http://localhost:5173';
  if (!app.isPackaged) void debugWindow.loadURL(`${devUrl}#debug`);
  else void debugWindow.loadFile(path.join(here, '../dist/index.html'), { hash: 'debug' });
}

function installTextEditContextMenu(window: BrowserWindow): void {
  window.webContents.on('context-menu', (_event, context) => {
    const template = textEditContextMenu(context);
    if (template) Menu.buildFromTemplate(template).popup({ window });
  });
}

function publishDebugEntries() {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('debug:entries', debugEntries);
  if (debugWindow && !debugWindow.isDestroyed()) debugWindow.webContents.send('debug:entries', debugEntries);
}

function resumeMediaFileMonitoring(): void {
  // Destination paths may live on slow or temporarily unavailable volumes. Monitoring is
  // best-effort and must not hold the completed rename/undo IPC response open.
  void mediaFileMonitor.setPaths(watchedMediaPaths).catch((error) => {
    debugEntries = [...debugEntries.slice(-499), {
      id: ++debugSequence,
      timestamp: Date.now(),
      level: 'warning',
      message: 'Could not resume media file monitoring',
      detail: error instanceof Error ? error.message : String(error),
    }];
    publishDebugEntries();
  });
}

ipcMain.handle('files:pick', async () => {
  const result = await dialog.showOpenDialog({
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Video files', extensions: [...VIDEO_FILE_EXTENSIONS] }],
  });
  return result.canceled ? [] : result.filePaths.filter(isImportableVideoFile);
});

ipcMain.handle('folders:pick', async () => {
  const result = await dialog.showOpenDialog({ properties: ['openDirectory', 'multiSelections'] });
  return result.canceled ? [] : expandMediaPaths(result.filePaths);
});

ipcMain.handle('destination:pick', async (_event, kind: unknown) => {
  const result = await dialog.showOpenDialog({ title: kind === 'Movie' ? 'Choose movie base folder' : kind === 'Log' ? 'Choose operation log folder' : 'Choose TV base folder', properties: ['openDirectory', 'createDirectory'] });
  return result.canceled ? undefined : result.filePaths[0];
});

ipcMain.handle('files:expand-paths', (_event, values: unknown) => {
  if (!Array.isArray(values) || values.length > 5000 || values.some((value) => typeof value !== 'string' || !path.isAbsolute(value))) {
    throw new Error('Invalid dropped file paths.');
  }
  return expandMediaPaths(values);
});
ipcMain.handle('files:watch', async (_event, values: unknown) => {
  if (!Array.isArray(values) || values.length > 5000) throw new Error('Invalid watched media paths.');
  watchedMediaPaths = values.map(mediaPathArgument);
  if (renameRunning) return;
  await mediaFileMonitor.setPaths(watchedMediaPaths);
});

ipcMain.handle('debug:open', () => createDebugWindow());
ipcMain.handle('debug:dock', () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('debug:dock');
    mainWindow.show();
    mainWindow.focus();
  }
  debugWindow?.close();
});
ipcMain.handle('debug:list', () => debugEntries);
ipcMain.handle('debug:clear', () => {
  debugEntries = [];
  publishDebugEntries();
});
ipcMain.on('debug:append', (_event, value: unknown) => {
  if (!value || typeof value !== 'object') return;
  const candidate = value as { level?: unknown; message?: unknown; detail?: unknown };
  const levels: DebugLevel[] = ['info', 'success', 'warning', 'error'];
  if (!levels.includes(candidate.level as DebugLevel) || typeof candidate.message !== 'string') return;
  const detail = typeof candidate.detail === 'string' ? candidate.detail.slice(0, 2000) : undefined;
  debugEntries = [...debugEntries.slice(-499), {
    id: ++debugSequence,
    timestamp: Date.now(),
    level: candidate.level as DebugLevel,
    message: candidate.message.slice(0, 500),
    detail,
  }];
  publishDebugEntries();
});

ipcMain.handle('metadata:status', async () => {
  const { configured, tvdbConfigured } = await metadataProviderStatus();
  return { configured, tvdbConfigured };
});
ipcMain.handle('providers:credentials-status', async () => {
  const { configured, ...status } = await metadataProviderStatus();
  return {
    available: extensionSecrets().available(),
    tmdbBuiltIn: app.isPackaged && hasTmdbHelper(process.resourcesPath),
    tmdbSaved: Boolean(providerSecrets.TMDB_ACCESS_TOKEN),
    tvdbSaved: Boolean(providerSecrets.TVDB_API_KEY),
    tvdbPinSaved: Boolean(providerSecrets.TVDB_SUBSCRIBER_PIN),
    tmdbConfigured: configured,
    ...status,
  };
});
ipcMain.handle('providers:set-worker-config', async (_event, url: unknown, key: unknown) => {
  const config = normalizeMetadataWorkerConfig(url, key);
  // Verify the authenticated endpoint before committing the URL/key pair to secure storage.
  const status = await new MetadataWorkerClient(config).status();
  if (!status.tmdb) throw new Error('Add TMDB_ACCESS_TOKEN to the Worker runtime secrets first.');
  await extensionSecrets().set(PROVIDER_SECRET_OWNER, METADATA_WORKER_CONFIG_KEY, JSON.stringify(config));
  savedWorkerConfig = config;
  workerConfigError = undefined;
  tvdbClient = undefined;
});
ipcMain.handle('providers:delete-worker-config', async () => {
  const removed = await extensionSecrets().delete(PROVIDER_SECRET_OWNER, METADATA_WORKER_CONFIG_KEY);
  savedWorkerConfig = undefined;
  workerConfigError = undefined;
  tvdbClient = undefined;
  return removed;
});
ipcMain.handle('providers:set-credential', async (_event, name: unknown, value: unknown) => {
  if (name !== 'TMDB_ACCESS_TOKEN' && name !== 'TVDB_API_KEY' && name !== 'TVDB_SUBSCRIBER_PIN') throw new Error('Unknown provider credential.');
  if (typeof value !== 'string' || !value.trim()) throw new Error('Provider credential is empty.');
  await extensionSecrets().set(PROVIDER_SECRET_OWNER, providerSecretKeys[name], value.trim());
  providerSecrets[name] = value.trim();
  tvdbClient = undefined;
});
ipcMain.handle('providers:delete-credential', async (_event, name: unknown) => {
  if (name !== 'TMDB_ACCESS_TOKEN' && name !== 'TVDB_API_KEY' && name !== 'TVDB_SUBSCRIBER_PIN') throw new Error('Unknown provider credential.');
  const removed = await extensionSecrets().delete(PROVIDER_SECRET_OWNER, providerSecretKeys[name]);
  delete providerSecrets[name];
  tvdbClient = undefined;
  return removed;
});
ipcMain.handle('app:version', () => app.getVersion());
ipcMain.handle('debug:test-notification', (_event, kind: unknown) => {
  if (kind !== 'success' && kind !== 'stopped' && kind !== 'error') throw new Error('Invalid notification test.');
  return showCompletionNotification(notificationTestContent(kind as NotificationTestKind));
});
ipcMain.handle('preferences:get', () => loadPreferences());
ipcMain.handle('preferences:set', async (_event, value: unknown) => {
  const next = normalizePreferences(value);
  preferenceWrite = preferenceWrite.catch(() => undefined).then(async () => {
    persistedPreferences = { ...await loadPreferences(), ...next };
    await writePreferences(preferencesFilePath(), persistedPreferences);
  });
  await preferenceWrite;
});
ipcMain.handle('preferences:export', async () => {
  const now = new Date();
  const timestamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}_${String(now.getHours()).padStart(2, '0')}-${String(now.getMinutes()).padStart(2, '0')}-${String(now.getSeconds()).padStart(2, '0')}`;
  const options = { title: 'Export all settings', defaultPath: `media-renamer-settings-${timestamp}.json`, filters: [{ name: 'JSON', extensions: ['json'] }] };
  const result = mainWindow ? await dialog.showSaveDialog(mainWindow, options) : await dialog.showSaveDialog(options);
  if (result.canceled || !result.filePath) return undefined;
  await fs.promises.writeFile(result.filePath, `${JSON.stringify(await loadPreferences(), null, 2)}\n`, { encoding: 'utf8', flag: 'w' });
  return result.filePath;
});
ipcMain.handle('preferences:import', async () => {
  const warningOptions = {
    type: 'warning' as const,
    buttons: ['Choose settings file', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    title: 'Replace all settings?',
    message: 'Importing a settings file will replace all existing application settings.',
    detail: 'Library paths, templates, saved queues, rules, appearance, and extension settings will be overwritten. API keys are stored separately and will not be changed.',
    noLink: true,
  };
  const confirmation = mainWindow ? await dialog.showMessageBox(mainWindow, warningOptions) : await dialog.showMessageBox(warningOptions);
  if (confirmation.response !== 0) return undefined;
  const options: Electron.OpenDialogOptions = { title: 'Import all settings', properties: ['openFile'], filters: [{ name: 'JSON', extensions: ['json'] }] };
  const result = mainWindow ? await dialog.showOpenDialog(mainWindow, options) : await dialog.showOpenDialog(options);
  if (result.canceled || !result.filePaths[0]) return undefined;
  const contents = await fs.promises.readFile(result.filePaths[0], 'utf8');
  if (contents.length > 5_000_000) throw new Error('Settings file is too large.');
  const parsed = JSON.parse(contents) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Settings file must contain a JSON object.');
  const imported = normalizePreferences(parsed);
  preferenceWrite = preferenceWrite.catch(() => undefined).then(async () => {
    persistedPreferences = imported;
    await writePreferences(preferencesFilePath(), imported);
  });
  await preferenceWrite;
  return { filePath: result.filePaths[0], preferences: imported };
});
ipcMain.handle('extensions:list', () => discoverExtensions(extensionSources()));
ipcMain.handle('extensions:install', async () => {
  const result = await dialog.showOpenDialog({ title: 'Install Media Renamer extension', message: 'Choose a folder containing media-renamer-extension.json', properties: ['openDirectory'] });
  if (result.canceled || !result.filePaths[0]) return undefined;
  const sourceDirectory = result.filePaths[0];
  const candidate = await inspectExtensionPackage(sourceDirectory);
  const existing = (await discoverExtensions([{ directory: installedExtensionsDirectory(), source: 'installed' }])).find((extension) => extension.id === candidate.id);
  if (existing) {
    const confirmation = await dialog.showMessageBox({
      type: 'warning',
      buttons: ['Replace extension', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      title: `Replace ${existing.name}?`,
      message: `${existing.name} v${existing.version} is already installed.`,
      detail: `Replace it with v${candidate.version}? Saved extension settings will be kept.`,
    });
    if (confirmation.response !== 0) return undefined;
  }
  const manifest = await installExtension(sourceDirectory, installedExtensionsDirectory());
  return manifest;
});
ipcMain.handle('extensions:uninstall', async (_event, id: unknown) => {
  const extensionId = textArgument(id, 'extension ID');
  await uninstallExtension(extensionId, installedExtensionsDirectory());
  await extensionSecrets().delete(extensionId);
});
ipcMain.handle('extensions:open-directory', async () => {
  await ensureExtensionWorkspace(installedExtensionsDirectory());
  const error = await shell.openPath(installedExtensionsDirectory());
  if (error) throw new Error(error);
});
ipcMain.handle('extensions:secret-status', async (_event, extensionId: unknown, key: unknown) => {
  const id = textArgument(extensionId, 'extension ID');
  const secretKey = textArgument(key, 'secret key');
  return { available: extensionSecrets().available(), saved: (await extensionSecrets().keys(id)).includes(secretKey) };
});
ipcMain.handle('extensions:set-secret', async (_event, extensionId: unknown, key: unknown, value: unknown) => {
  const id = textArgument(extensionId, 'extension ID');
  const secretKey = textArgument(key, 'secret key');
  if (typeof value !== 'string') throw new Error('Invalid extension secret.');
  await extensionSecrets().set(id, secretKey, value.trim());
});
ipcMain.handle('extensions:delete-secret', async (_event, extensionId: unknown, key: unknown) => extensionSecrets().delete(textArgument(extensionId, 'extension ID'), textArgument(key, 'secret key')));
ipcMain.handle('extensions:publish-statistics', (_event, extensionId?: unknown) => publishStatisticsToEnabledExtensions(undefined, extensionId === undefined ? undefined : textArgument(extensionId, 'extension ID')));
ipcMain.handle('media:probe', (_event, filePath: unknown) => probeMedia(mediaPathArgument(filePath), localEnv('FFPROBE_PATH')));
ipcMain.handle('media:size', async (_event, filePath: unknown) => {
  const info = await fs.promises.stat(mediaPathArgument(filePath));
  return info.isFile() ? info.size : undefined;
});
ipcMain.handle('metadata:stage-sidecars', (_event, assets: unknown) => stageGeneratedAssets(assets, path.join(app.getPath('temp'), 'media-renamer-sidecars')));
ipcMain.handle('metadata:load-artwork', (_event, url: unknown) => fetchArtworkDataUrl(url));
ipcMain.handle('media:companions', (_event, values: unknown) => {
  if (!Array.isArray(values) || values.length > 5000) throw new Error('Invalid media paths.');
  return discoverMediaCompanions(values.map(mediaPathArgument));
});
ipcMain.handle('rename:preflight', (_event, items: unknown) => preflightRenameItems(items));
ipcMain.handle('rename:resolve-collisions', (_event, groups: unknown) => resolveRenameCollisions(groups));
ipcMain.handle('rename:execute', async (event, groups: unknown, options: unknown) => {
  if (renameRunning) throw new Error('A rename operation is already running.');
  if (options !== undefined && (!options || typeof options !== 'object')) throw new Error('Invalid rename options.');
  const renameOptions = options as { clearSourceJunk?: unknown; removeEmptySourceParents?: unknown; createExternalLog?: unknown; externalLogDirectory?: unknown; mediaKind?: unknown; moveFiles?: unknown; completionNotification?: unknown; duplicateFileAction?: unknown } | undefined;
  if (renameOptions?.clearSourceJunk !== undefined && typeof renameOptions.clearSourceJunk !== 'boolean') throw new Error('Invalid rename options.');
  if (renameOptions?.removeEmptySourceParents !== undefined && typeof renameOptions.removeEmptySourceParents !== 'boolean') throw new Error('Invalid rename options.');
  if (renameOptions?.createExternalLog !== undefined && typeof renameOptions.createExternalLog !== 'boolean') throw new Error('Invalid rename options.');
  if (renameOptions?.externalLogDirectory !== undefined && (typeof renameOptions.externalLogDirectory !== 'string' || !path.isAbsolute(renameOptions.externalLogDirectory))) throw new Error('Invalid rename log directory.');
  if (renameOptions?.mediaKind !== 'movies' && renameOptions?.mediaKind !== 'shows') throw new Error('Invalid rename media kind.');
  if (renameOptions?.moveFiles !== undefined && typeof renameOptions.moveFiles !== 'boolean') throw new Error('Invalid rename options.');
  if (renameOptions?.completionNotification !== undefined && typeof renameOptions.completionNotification !== 'boolean') throw new Error('Invalid rename options.');
  if (renameOptions?.duplicateFileAction !== undefined && renameOptions.duplicateFileAction !== 'rename' && renameOptions.duplicateFileAction !== 'delete' && renameOptions.duplicateFileAction !== 'hash') throw new Error('Invalid duplicate file action.');
  renameRunning = true;
  activeRenameControl = undefined;
  mediaFileMonitor.close();
  let executed: { operation: RenameOperation; logPath: string } | undefined;
  let failure: string | undefined;
  try {
    const rawGroups = groups as Array<{ deleteDuplicate?: unknown; items?: Array<{ targetPath?: unknown }>; originalItems?: Array<{ targetPath?: unknown }> }>;
    const collisionInputs = rawGroups.map((group) => ({ ...group, items: group.originalItems ?? group.items }));
    const resolved = await resolveRenameCollisions(collisionInputs);
    const isConfirmedCollision = (group: RenameCollisionGroup, index: number) => rawGroups[index]?.deleteDuplicate === true
      && rawGroups[index]?.originalItems !== undefined
      && group.items.some((item, itemIndex) => rawGroups[index].originalItems?.[itemIndex]?.targetPath !== item.targetPath);
    const duplicateDeletePaths = renameOptions?.duplicateFileAction === 'delete'
      ? resolved.flatMap((group, index) => isConfirmedCollision(group, index) ? group.items.map((item) => item.sourcePath) : [])
      : [];
    const items = resolved.flatMap((group, index) => isConfirmedCollision(group, index) && renameOptions?.duplicateFileAction === 'delete' ? [] : group.items);
    const hashCollisions = new Map<string, import('./renameExecution.js').HashCollision>();
    if (renameOptions.duplicateFileAction === 'hash') {
      for (const [index, group] of resolved.entries()) {
        const primary = group.items[0];
        if (!primary || !isVideoFile(primary.sourcePath) || !isConfirmedCollision(group, index)) continue;
        const generatedSources = group.progressGroupIndex === undefined ? [] : resolved
          .filter((candidate, candidateIndex) => candidate.progressGroupIndex === group.progressGroupIndex && !rawGroups[candidateIndex].originalItems)
          .flatMap((candidate) => candidate.items.map((item) => item.sourcePath));
        hashCollisions.set(primary.sourcePath, { originals: renamePreflightItems(rawGroups[index].originalItems), generatedSources });
      }
    }
    const groupSizes: number[] = [];
    let previousProgressGroup: number | string | undefined;
    for (const [index, group] of resolved.entries()) {
      const size = group.items.filter((item) => item.sourcePath !== item.targetPath).length;
      if (!size) continue;
      const progressGroup = group.progressGroupIndex ?? `standalone-${index}`;
      if (progressGroup === previousProgressGroup) groupSizes[groupSizes.length - 1] += size;
      else groupSizes.push(size);
      previousProgressGroup = progressGroup;
    }
    activeRenameState = {
      startedAt: Date.now(),
      mediaKind: renameOptions.mediaKind,
      moved: renameOptions.moveFiles ?? false,
      progress: { operation: 'rename', completed: 0, total: items.filter((item) => item.sourcePath !== item.targetPath).length, groupsTotal: groupSizes.length, batchPhase: 'preparing', updatedAt: Date.now() },
      recoveryItems: items
        .filter((item) => isVideoFile(item.sourcePath) || isVideoFile(item.targetPath))
        .map(({ sourcePath, targetPath }) => ({ sourcePath, targetPath })),
    };
    executed = await executeRenamePlan(items, renameHistoryDirectory(), (completed, total, operation = 'rename', file, batchPhase) => {
      const progress = { operation, completed, total, ...(operation === 'rename' && batchPhase === 'processing' ? renameGroupProgress(groupSizes, completed) : { groupsTotal: groupSizes.length }), ...(file ? { file } : {}), ...(batchPhase ? { batchPhase } : {}), updatedAt: Date.now() };
      if (activeRenameState) activeRenameState.progress = progress;
      if (!event.sender.isDestroyed()) event.sender.send('rename:progress', progress);
    }, {
      clearSourceJunk: renameOptions?.clearSourceJunk ?? false,
      removeEmptySourceParents: renameOptions?.removeEmptySourceParents ?? false,
      createExternalLog: renameOptions?.createExternalLog ?? false,
      externalLogDirectory: renameOptions?.externalLogDirectory as string | undefined,
      control: () => activeRenameControl,
      duplicateDeletePaths,
      hashCollisions,
    });
    lastRename = executed;
    if (executed.operation.status !== 'undone' && executed.operation.items.length) void recordCompletedRename(renameStatisticsFilePath(), renameOptions.mediaKind, executed.operation.items.map((item) => item.targetPath))
      .then((summary) => publishStatisticsToEnabledExtensions(summary))
      .catch((error) => {
        debugEntries = [...debugEntries.slice(-499), { id: ++debugSequence, timestamp: Date.now(), level: 'warning', message: 'Rename statistics could not be recorded or published', detail: error instanceof Error ? error.message : String(error) }];
        publishDebugEntries();
      });
    return executed;
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
    throw error;
  } finally {
    renameRunning = false;
    activeRenameControl = undefined;
    const finishedState = activeRenameState;
    activeRenameState = undefined;
    if (!event.sender.isDestroyed()) event.sender.send('rename:finished', executed
      ? { result: executed, moved: finishedState?.moved ?? false }
      : { error: failure ?? 'The rename operation ended unexpectedly.' });
    if (executed) {
      const replacements = new Map(executed.operation.status === 'undone' ? [] : executed.operation.items.map((item) => [item.sourcePath, item.targetPath]));
      const deleted = new Set(executed.operation.deletedDuplicateFiles);
      watchedMediaPaths = watchedMediaPaths.filter((filePath) => !deleted.has(filePath)).map((filePath) => replacements.get(filePath) ?? filePath);
    }
    if (renameOptions?.completionNotification) showCompletionNotification(executed
      ? renameCompletionNotification(executed.operation, renameOptions.moveFiles ?? false)
      : renameFailureNotification(failure ?? 'The rename operation ended unexpectedly.'));
    resumeMediaFileMonitoring();
  }
});
ipcMain.handle('rename:control', (_event, control: unknown) => {
  if (control !== 'stop' && control !== 'undo') throw new Error('Invalid rename control.');
  if (!renameRunning) return false;
  activeRenameControl = control;
  if (activeRenameState) activeRenameState.control = control;
  return true;
});
ipcMain.handle('rename:status', () => {
  if (!activeRenameState) return { running: false };
  const { recoveryItems, ...status } = activeRenameState;
  return {
    running: true,
    ...status,
    paths: [...new Set(recoveryItems.map((item) => fs.existsSync(item.targetPath) ? item.targetPath : item.sourcePath))],
  };
});
ipcMain.handle('rename:last-operation', () => latestRename());
ipcMain.handle('rename:undo', async (event, operationId: unknown) => {
  if (typeof operationId !== 'string') throw new Error('Invalid rename operation.');
  const recorded = await latestRename();
  if (!recorded || recorded.operation.id !== operationId) throw new Error('That rename operation is no longer the latest operation.');
  mediaFileMonitor.close();
  try {
    const operation = await undoRenameOperation(recorded.operation, recorded.logPath, (completed, total) => event.sender.send('rename:progress', { operation: 'undo', completed, total }));
    const replacements = new Map(recorded.operation.items.map((item) => [item.targetPath, item.sourcePath]));
    watchedMediaPaths = watchedMediaPaths.map((filePath) => replacements.get(filePath) ?? filePath);
    lastRename = { ...recorded, operation };
    return lastRename;
  } finally {
    resumeMediaFileMonitoring();
  }
});
ipcMain.handle('rename:export-plan', async (_event, value: unknown) => {
  if (!value || typeof value !== 'object') throw new Error('Invalid rename plan.');
  const serialized = `${JSON.stringify(value, null, 2)}\n`;
  if (serialized.length > 5_000_000) throw new Error('Rename plan is too large to export.');
  const options = { title: 'Export rename plan', defaultPath: 'rename-plan.json', filters: [{ name: 'JSON', extensions: ['json'] }] };
  const result = mainWindow ? await dialog.showSaveDialog(mainWindow, options) : await dialog.showSaveDialog(options);
  if (result.canceled || !result.filePath) return undefined;
  await fs.promises.writeFile(result.filePath, serialized, { encoding: 'utf8', flag: 'w' });
  return result.filePath;
});
ipcMain.handle('tmdb:search-shows', async (_event, query: unknown) => {
  const search = textArgument(query, 'search query');
  return metadataCache().get(`search:v${SHOW_SEARCH_CACHE_VERSION}:shows:${search.toLocaleLowerCase()}`, SEARCH_CACHE_AGE, async () => {
    const client = tmdb();
    const results = await client.searchShows(search);
    const tvdbId = search.match(/^tvdb-(\d+)$/i)?.[1];
    if (results.length) return results;
    if (tvdbId) {
      const series = await tvdb().getSeries(tvdbId);
      if (series.tmdbId) {
        const candidates = await client.searchShows(`tmdb-${series.tmdbId}`);
        if (candidates.length) return candidates.map((candidate) => ({ ...candidate, tvdbId: series.id }));
      }
      return [directTvdbShow(series)];
    }
    if (!metadataWorker() && !localEnv('TVDB_API_KEY')) return [];
    try {
      const seriesMatches = await tvdb().searchSeries(search);
      if (seriesMatches.length) return seriesMatches.map(directTvdbShow);
      const aliases = await aniList().searchAnimeTitles(search);
      for (const alias of aliases) {
        const seriesMatches = await tvdb().searchSeries(alias);
        for (const match of seriesMatches.slice(0, 3)) {
          const series = await tvdb().getSeries(match.id);
          if (!series.tmdbId) continue;
          const [candidate] = await client.searchShows(`tmdb-${series.tmdbId}`);
          if (candidate) return [{ ...candidate, tvdbId: series.id }];
        }
      }
    } catch {
      // Optional anime alias discovery must not turn an empty search into an error.
    }
    return [];
  });
});
ipcMain.handle('tmdb:get-show', (_event, showId: unknown, requestedLanguage: unknown) => {
  const id = textArgument(showId, 'show ID');
  const tvdbId = id.match(/^tvdb-(\d+)$/i)?.[1];
  const language = requestedLanguage === undefined ? 'eng' : tvdbLanguageCode(textArgument(requestedLanguage, 'metadata language'));
  if (tvdbId) return metadataCache().get(`tvdb:v${DETAILS_CACHE_VERSION}:show:${language}:${tvdbId}`, DETAILS_CACHE_AGE, async () => {
    const [series, episodes] = await Promise.all([
      tvdb().getSeries(tvdbId, language),
      metadataCache().get(`tvdb:v${EPISODE_CACHE_VERSION}:episodes:aired:eng:${tvdbId}`, EPISODE_CACHE_AGE, () => tvdb().getSeriesEpisodes(tvdbId)),
    ]);
    return directTvdbShowDetails(series, episodes);
  });
  return metadataCache().get(`tmdb:v${DETAILS_CACHE_VERSION}:show:${id}`, DETAILS_CACHE_AGE, () => tmdb().getShow(id));
});
ipcMain.handle('metadata:resolve-tvdb-series', async (_event, value: unknown) => {
  if (!value || typeof value !== 'object') throw new Error('Invalid TVDB series lookup.');
  const request = value as { name?: unknown; year?: unknown; language?: unknown };
  const name = textArgument(request.name, 'show name');
  const year = request.year === undefined ? undefined : Number(request.year);
  if (year !== undefined && (!Number.isInteger(year) || year < 1800 || year > 3000)) throw new Error('Invalid show year.');
  const language = request.language === undefined ? 'eng' : tvdbLanguageCode(textArgument(request.language, 'metadata language'));
  return selectTvdbSeriesMatch(await tvdb().searchSeries(name, language), name, year);
});
ipcMain.handle('metadata:search-tvdb-series', async (_event, query: unknown, requestedLanguage: unknown) => {
  const search = textArgument(query, 'TVDB search query');
  const language = requestedLanguage === undefined ? 'eng' : tvdbLanguageCode(textArgument(requestedLanguage, 'metadata language'));
  return metadataCache().get(`search:v${SHOW_SEARCH_CACHE_VERSION}:tvdb:${language}:${search.toLocaleLowerCase()}`, SEARCH_CACHE_AGE, async () => (
    (await tvdb().searchSeries(search, language)).map(directTvdbShow)
  ));
});
ipcMain.handle('tmdb:search-movies', (_event, query: unknown) => {
  const search = textArgument(query, 'search query');
  return metadataCache().get(`search:movies:${search.toLocaleLowerCase()}`, SEARCH_CACHE_AGE, () => tmdb().searchMovies(search));
});
ipcMain.handle('tmdb:get-movie', (_event, movieId: unknown, mediaType: unknown) => {
  const id = textArgument(movieId, 'movie ID');
  if (mediaType !== undefined && mediaType !== 'movie' && mediaType !== 'tv') throw new Error('Invalid movie media type.');
  const type = mediaType === 'tv' ? 'tv' : 'movie';
  return metadataCache().get(`tmdb:v${DETAILS_CACHE_VERSION}:${type}:${id}`, DETAILS_CACHE_AGE, () => tmdb().getMovie(id, type));
});
ipcMain.handle('metadata:get-show-episodes', async (_event, value: unknown) => {
  if (!value || typeof value !== 'object') throw new Error('Invalid show metadata request.');
  const request = value as { agent?: unknown; tmdbId?: unknown; tvdbId?: unknown; seasons?: unknown; language?: unknown };
  if (!Array.isArray(request.seasons) || request.seasons.length > 100 || request.seasons.some((season) => !Number.isInteger(season) || Number(season) < 0 || Number(season) > 999)) throw new Error('Invalid season list.');
  const seasons = request.seasons.map(Number).sort((left, right) => left - right);
  if (request.agent === 'tvdb-aired') {
    const seriesId = textArgument(request.tvdbId, 'TVDB series ID');
    const showId = textArgument(request.tmdbId, 'TMDB show ID');
    const language = request.language === undefined ? 'eng' : tvdbLanguageCode(textArgument(request.language, 'metadata language'));
    return metadataCache().get(`tvdb:v${EPISODE_CACHE_VERSION}:episodes:aired:${language}:${seriesId}:tmdb-artwork:${showId}:${seasons.join(',')}`, EPISODE_CACHE_AGE, async () => {
      const series = await tvdb().getSeries(seriesId);
      const episodesPromise = tvdb().getSeriesEpisodes(seriesId, language).catch((reason) => {
        const message = reason instanceof Error ? reason.message : String(reason);
        const nativeLanguage = series.originalLanguage;
        if (!/TVDB episodes for series \d+ were not found\./i.test(message) || !nativeLanguage || nativeLanguage === language) throw reason;
        return tvdb().getSeriesEpisodes(seriesId, nativeLanguage);
      });
      const [episodes, artwork] = await Promise.all([
        episodesPromise,
        Promise.all(seasons.map((season) => tmdb().getSeasonEpisodes(showId, season))).then((results) => results.flat()).catch(() => []),
      ]);
      return mergeEpisodeArtwork(episodes, artwork);
    });
  }
  if (request.agent === 'tmdb-aired') {
    const showId = textArgument(request.tmdbId, 'TMDB show ID');
    return metadataCache().get(`tmdb:v${EPISODE_CACHE_VERSION}:episodes:aired:${showId}:${seasons.join(',')}`, EPISODE_CACHE_AGE, async () => (await Promise.all(seasons.map((season) => tmdb().getSeasonEpisodes(showId, season)))).flat());
  }
  throw new Error('Unsupported show metadata agent.');
});

app.whenReady().then(async () => {
  app.setName('Media Renamer');
  await loadProviderSecrets();
  const appIcon = nativeImage.createFromPath(appIconPath);
  if (!appIcon.isEmpty() && process.platform === 'darwin') app.dock?.setIcon(appIcon);
  createWindow();
  app.on('activate', () => BrowserWindow.getAllWindows().length === 0 && createWindow());
});

app.on('window-all-closed', () => process.platform !== 'darwin' && app.quit());
app.on('before-quit', (event) => {
  if (renameRunning) {
    event.preventDefault();
    mainWindow?.show();
    mainWindow?.focus();
    return;
  }
  mediaFileMonitor.close();
});
