const { contextBridge, ipcRenderer, webUtils } = require('electron') as typeof import('electron');

contextBridge.exposeInMainWorld('mediaRenamer', {
  platform: process.platform,
  getAppVersion: (): Promise<string> => ipcRenderer.invoke('app:version'),
  showTestNotification: (kind: 'success' | 'stopped' | 'error'): Promise<boolean> => ipcRenderer.invoke('debug:test-notification', kind),
  loadPreferences: () => ipcRenderer.invoke('preferences:get'),
  savePreferences: (preferences: unknown) => ipcRenderer.invoke('preferences:set', preferences),
  exportPreferences: (): Promise<string | undefined> => ipcRenderer.invoke('preferences:export'),
  importPreferences: () => ipcRenderer.invoke('preferences:import'),
  setMetadataWorker: (url: string, key: string): Promise<void> => ipcRenderer.invoke('providers:set-worker-config', url, key),
  removeMetadataWorker: (): Promise<boolean> => ipcRenderer.invoke('providers:delete-worker-config'),
  providerCredentialStatus: () => ipcRenderer.invoke('providers:credentials-status'),
  setProviderCredential: (name: 'TMDB_ACCESS_TOKEN' | 'TVDB_API_KEY' | 'TVDB_SUBSCRIBER_PIN', value: string): Promise<void> => ipcRenderer.invoke('providers:set-credential', name, value),
  deleteProviderCredential: (name: 'TMDB_ACCESS_TOKEN' | 'TVDB_API_KEY' | 'TVDB_SUBSCRIBER_PIN'): Promise<boolean> => ipcRenderer.invoke('providers:delete-credential', name),
  listExtensions: () => ipcRenderer.invoke('extensions:list'),
  mediaSize: (filePath: string) => ipcRenderer.invoke('media:size', filePath),
  installExtension: () => ipcRenderer.invoke('extensions:install'),
  uninstallExtension: (id: string) => ipcRenderer.invoke('extensions:uninstall', id),
  openExtensionsDirectory: () => ipcRenderer.invoke('extensions:open-directory'),
  extensionSecretStatus: (extensionId: string, key: string): Promise<{ available: boolean; saved: boolean }> => ipcRenderer.invoke('extensions:secret-status', extensionId, key),
  setExtensionSecret: (extensionId: string, key: string, value: string): Promise<void> => ipcRenderer.invoke('extensions:set-secret', extensionId, key, value),
  deleteExtensionSecret: (extensionId: string, key: string): Promise<boolean> => ipcRenderer.invoke('extensions:delete-secret', extensionId, key),
  publishExtensionStatistics: (extensionId?: string): Promise<number> => ipcRenderer.invoke('extensions:publish-statistics', extensionId),
  pickFiles: (): Promise<string[]> => ipcRenderer.invoke('files:pick'),
  pickFolders: (): Promise<string[]> => ipcRenderer.invoke('folders:pick'),
  pickDestinationFolder: (kind?: 'TV' | 'Movie' | 'Log'): Promise<string | undefined> => ipcRenderer.invoke('destination:pick', kind),
  expandPaths: (paths: string[]): Promise<string[]> => ipcRenderer.invoke('files:expand-paths', paths),
  watchFiles: (paths: string[]): Promise<void> => ipcRenderer.invoke('files:watch', paths),
  onWatchedFilesChanged: (listener: (changes: Array<{ type: 'moved'; previousPath: string; path: string } | { type: 'deleted'; path: string }>) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, changes: Array<{ type: 'moved'; previousPath: string; path: string } | { type: 'deleted'; path: string }>) => listener(changes);
    ipcRenderer.on('files:changed', handler);
    return () => ipcRenderer.removeListener('files:changed', handler);
  },
  pathForFile: (file: File): string => webUtils.getPathForFile(file),
  probeMedia: (filePath: string) => ipcRenderer.invoke('media:probe', filePath),
  stageGeneratedSidecars: (assets: Array<{ targetPath: string; content?: string; url?: string; groupIndex?: number }>) => ipcRenderer.invoke('metadata:stage-sidecars', assets),
  loadArtwork: (url: string): Promise<string> => ipcRenderer.invoke('metadata:load-artwork', url),
  discoverCompanions: (paths: string[]) => ipcRenderer.invoke('media:companions', paths),
  preflightRenamePlan: (items: Array<{ sourcePath: string; targetPath: string }>) => ipcRenderer.invoke('rename:preflight', items),
  resolveRenameCollisions: (groups: Array<{ items: Array<{ sourcePath: string; targetPath: string }>; progressGroupIndex?: number }>) => ipcRenderer.invoke('rename:resolve-collisions', groups),
  executeRenamePlan: (groups: Array<{ items: Array<{ sourcePath: string; targetPath: string }>; originalItems?: Array<{ sourcePath: string; targetPath: string }>; progressGroupIndex?: number; deleteDuplicate?: boolean }>, options?: { clearSourceJunk?: boolean; removeEmptySourceParents?: boolean; createExternalLog?: boolean; externalLogDirectory?: string; mediaKind: 'movies' | 'shows'; moveFiles?: boolean; completionNotification?: boolean; duplicateFileAction?: 'rename' | 'delete' | 'hash' }) => ipcRenderer.invoke('rename:execute', groups, options),
  controlRename: (control: 'stop' | 'undo'): Promise<boolean> => ipcRenderer.invoke('rename:control', control),
  getRenameStatus: () => ipcRenderer.invoke('rename:status'),
  getLastRenameOperation: () => ipcRenderer.invoke('rename:last-operation'),
  undoRenameOperation: (operationId: string) => ipcRenderer.invoke('rename:undo', operationId),
  onRenameProgress: (listener: (progress: { operation: 'rename' | 'undo'; completed: number; total: number; groupCompleted?: number; groupTotal?: number; groupIndex?: number; groupsTotal?: number; file?: { phase: 'preparing' | 'renaming' | 'copying' | 'flushing' | 'publishing' | 'removing-source'; sourcePath: string; targetPath: string; fraction: number; bytesCopied?: number; totalBytes?: number }; batchPhase?: 'preparing' | 'processing' | 'finalising'; updatedAt?: number }) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, progress: { operation: 'rename' | 'undo'; completed: number; total: number; groupCompleted?: number; groupTotal?: number; groupIndex?: number; groupsTotal?: number; file?: { phase: 'preparing' | 'renaming' | 'copying' | 'flushing' | 'publishing' | 'removing-source'; sourcePath: string; targetPath: string; fraction: number; bytesCopied?: number; totalBytes?: number }; batchPhase?: 'preparing' | 'processing' | 'finalising'; updatedAt?: number }) => listener(progress);
    ipcRenderer.on('rename:progress', handler);
    return () => ipcRenderer.removeListener('rename:progress', handler);
  },
  onRenameFinished: (listener: (result: { result?: unknown; moved?: boolean; error?: string }) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, result: { result?: unknown; moved?: boolean; error?: string }) => listener(result);
    ipcRenderer.on('rename:finished', handler);
    return () => ipcRenderer.removeListener('rename:finished', handler);
  },
  exportRenamePlan: (plan: unknown): Promise<string | undefined> => ipcRenderer.invoke('rename:export-plan', plan),
  providerStatus: () => ipcRenderer.invoke('metadata:status'),
  searchShows: (query: string) => ipcRenderer.invoke('tmdb:search-shows', query),
  getShow: (showId: string, language?: string) => ipcRenderer.invoke('tmdb:get-show', showId, language),
  resolveTvdbSeries: (request: { name: string; year?: number; language?: string }) => ipcRenderer.invoke('metadata:resolve-tvdb-series', request),
  searchTvdbShows: (query: string, language?: string) => ipcRenderer.invoke('metadata:search-tvdb-series', query, language),
  getShowEpisodes: (request: { agent: 'tvdb-aired' | 'tmdb-aired'; tmdbId: string; tvdbId?: string; seasons: number[]; language?: string }) => ipcRenderer.invoke('metadata:get-show-episodes', request),
  searchMovies: (query: string) => ipcRenderer.invoke('tmdb:search-movies', query),
  getMovie: (movieId: string, mediaType?: 'movie' | 'tv') => ipcRenderer.invoke('tmdb:get-movie', movieId, mediaType),
  openDebugConsole: (): Promise<void> => ipcRenderer.invoke('debug:open'),
  dockDebugConsole: (): Promise<void> => ipcRenderer.invoke('debug:dock'),
  appendDebug: (entry: { level: string; message: string; detail?: string }): void => ipcRenderer.send('debug:append', entry),
  getDebugEntries: () => ipcRenderer.invoke('debug:list'),
  clearDebugEntries: (): Promise<void> => ipcRenderer.invoke('debug:clear'),
  onDebugEntries: (listener: (entries: unknown[]) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, entries: unknown[]) => listener(entries);
    ipcRenderer.on('debug:entries', handler);
    return () => ipcRenderer.removeListener('debug:entries', handler);
  },
  onDebugDock: (listener: () => void): (() => void) => {
    ipcRenderer.on('debug:dock', listener);
    return () => ipcRenderer.removeListener('debug:dock', listener);
  },
});
