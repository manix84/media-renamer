import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { preflightRenameItems, renamePreflightItems, type RenamePreflightItem } from './renamePreflight.js';
import { writeJsonAtomically } from './atomicJson.js';
import { isVideoFile } from './mediaFiles.js';

export type RenameOperation = {
  version: 1;
  id: string;
  createdAt: string;
  completedAt: string;
  undoneAt?: string;
  status: 'completed' | 'stopped' | 'failed' | 'undone';
  failure?: string;
  items: RenamePreflightItem[];
  removedSourceJunkFiles?: string[];
  removedSourceDirectories?: string[];
  sourceDirectoryCleanupWarnings?: string[];
  externalLogPath?: string;
  externalLogWarning?: string;
  deletedDuplicateFiles?: string[];
};

export type RenameControl = 'stop' | 'undo';
export type HashCollision = { originals: RenamePreflightItem[]; generatedSources: string[] };
export type RenameExecutionOptions = { clearSourceJunk?: boolean; removeEmptySourceParents?: boolean; createExternalLog?: boolean; externalLogDirectory?: string; duplicateDeletePaths?: string[]; hashCollisions?: Map<string, HashCollision>; control?: () => RenameControl | undefined };
export type RenameFilePhase = 'preparing' | 'renaming' | 'copying' | 'flushing' | 'publishing' | 'removing-source';
export type RenameFileProgress = { phase: RenameFilePhase; sourcePath: string; targetPath: string; fraction: number; bytesCopied?: number; totalBytes?: number };
export type RenameBatchPhase = 'preparing' | 'processing' | 'finalising';

const subtitleExtensionPattern = /\.(?:srt|ass|ssa|sub|vtt)$/i;
const sourceJunkPatterns = [
  /\.!qb$/i,
  /\.ico$/i,
  /\.url$/i,
  /^desktop\.ini$/i,
  /^rarbg(?:_do_not_mirror\.exe|\.txt)$/i,
  /^www\.(?:yts\.[a-z0-9-]{2,12}|yify-torrents\.com)\.jpe?g$/i,
  /^yts\.[a-z0-9-]{2,12}\s*-\s*official[ ._-]+site\.jpe?g$/i,
  /^ytsyifyup.*\(\s*tor\s*\)\.txt$/i,
  /^(?:yifystatus|ytsproxies)\.com\.txt$/i,
  /^ahashare\.com\.txt$/i,
  /^_+cheerfultomato\.txt$/i,
  /^bilgi\.txt$/i,
  /^screenshots?[ ._-]*\d+(?:[ ._-]+\d+p)?\.jpe?g$/i,
  /^\[tgx\][ ._-]*downloaded[ ._-]+from[ ._-]+torrentgalaxy\.to[ ._-]*\.txt$/i,
  /^new[ ._-]+upcoming[ ._-]+releases[ ._-]+by[ ._-]+xclusive\.txt$/i,
  /^info\.txt$/i,
  /^encoded[ ._-]+by[ ._-]+joybell[ ._-]*\(\s*utr\s*\)\.txt$/i,
  /^folder\.png$/i,
  /^how[ ._-]+to[ ._-]+play[ ._-]+hevc[ ._-]*\(\s*this[ ._-]+file\s*\)\.txt$/i,
  /^ninite[ ._-]+k-lite[ ._-]+codecs[ ._-]+unattended[ ._-]+silent[ ._-]+installer[ ._-]+and[ ._-]+updater\.website$/i,
  /^torrent[ ._-]+downloaded[ ._-]+from[ ._-]+(?:demonoid(?:\.[a-z0-9-]{2,12})?(?:[ ._-]+www\.demonoid\.[a-z0-9-]{2,12})?|extratorrent\.[a-z0-9-]{2,12}|uindex\.[a-z0-9-]{2,12}|unlock\.[a-z0-9-]{2,12})(?:[ ._-]+copy)?[ ._-]*\.txt$/i,
  /^kingdom[ ._-]*rg\.(?:mkv|nfo)$/i,
];

const sourceJunkDirectoryPattern = /^downloaded[ ._-]+at(?:[ ._-]+.+)?$/i;
const screenshotDirectoryPattern = /^(?:screens?|screenshots?)$/i;
const screenshotImagePattern = /\.(?:avif|bmp|gif|jpe?g|png|webp)$/i;

function isLooseTextJunk(filename: string): boolean {
  return /\.txt$/i.test(filename) && !/\.rejected\.txt$/i.test(filename);
}

async function isPlaintextReleaseNfo(filePath: string): Promise<boolean> {
  if (!/\.nfo$/i.test(filePath)) return false;
  const handle = await fs.promises.open(filePath, 'r');
  try {
    const buffer = Buffer.alloc(64 * 1024);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    const prefix = buffer.subarray(0, bytesRead).toString('utf8').replace(/^\uFEFF/, '').trimStart();
    return !/^<\?xml\b/i.test(prefix) && !/^<(?:movie|tvshow|episodedetails|season|artist|album)\b/i.test(prefix);
  } finally {
    await handle.close();
  }
}

async function exists(filePath: string): Promise<boolean> {
  try { await fs.promises.lstat(filePath); return true; }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

async function targetOccupied(sourcePath: string, targetPath: string): Promise<boolean> {
  if (sourcePath === targetPath) return false;
  let target: fs.Stats;
  try {
    target = await fs.promises.stat(targetPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
  try {
    const source = await fs.promises.stat(sourcePath);
    return source.dev !== target.dev || source.ino !== target.ino;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return true;
    throw error;
  }
}

export type RenameCollisionGroup = { items: RenamePreflightItem[]; progressGroupIndex?: number };

function incrementedGroup(group: RenamePreflightItem[], increment: number): RenamePreflightItem[] {
  const primary = group[0];
  const extension = path.extname(primary.targetPath);
  const root = primary.targetPath.slice(0, -extension.length);
  const incrementedRoot = `${root} (${increment})`;
  return group.map((item) => ({ ...item, targetPath: item.targetPath.startsWith(root) ? `${incrementedRoot}${item.targetPath.slice(root.length)}` : `${item.targetPath.slice(0, -path.extname(item.targetPath).length)} (${increment})${path.extname(item.targetPath)}` }));
}

export async function resolveRenameCollisions(value: unknown): Promise<RenameCollisionGroup[]> {
  if (!Array.isArray(value) || value.length > 5000) throw new Error('Invalid rename groups.');
  const groups = value.map((group) => {
    if (!group || typeof group !== 'object' || !Array.isArray((group as { items?: unknown }).items)) throw new Error('Invalid rename group.');
    const progressGroupIndex = (group as { progressGroupIndex?: unknown }).progressGroupIndex;
    if (progressGroupIndex !== undefined && (!Number.isInteger(progressGroupIndex) || Number(progressGroupIndex) < 0 || Number(progressGroupIndex) >= 5000)) throw new Error('Invalid rename progress group.');
    return { items: renamePreflightItems((group as { items: unknown[] }).items), ...(progressGroupIndex !== undefined ? { progressGroupIndex: Number(progressGroupIndex) } : {}) };
  });
  const reserved = new Set<string>();
  const resolved: RenameCollisionGroup[] = [];
  for (const group of groups) {
    let candidate = group.items;
    for (let increment = 2; ; increment += 1) {
      if (increment > 1000) throw new Error('Could not find an available incremental filename after 999 attempts.');
      const unavailable = await Promise.all(candidate.map(async (item) => {
        const key = item.targetPath.toLocaleLowerCase();
        return reserved.has(key) || await targetOccupied(item.sourcePath, item.targetPath);
      }));
      if (!unavailable.some(Boolean)) break;
      candidate = incrementedGroup(group.items, increment);
    }
    for (const item of candidate) reserved.add(item.targetPath.toLocaleLowerCase());
    resolved.push({ items: candidate, ...(group.progressGroupIndex !== undefined ? { progressGroupIndex: group.progressGroupIndex } : {}) });
  }
  return resolved;
}

class RenameInterruptedError extends Error {
  constructor() { super('Rename operation interrupted.'); this.name = 'RenameInterruptedError'; }
}

export async function copyFileWithProgress(sourcePath: string, targetPath: string, onProgress?: (fraction: number) => void, onDetail?: (detail: { phase: 'copying' | 'flushing'; bytesCopied: number; totalBytes: number }) => void, shouldCancel?: () => boolean): Promise<void> {
  const source = await fs.promises.stat(sourcePath);
  let copied = 0;
  let lastReportedAt = 0;
  const abortController = new AbortController();
  const cancel = () => { if (shouldCancel?.()) abortController.abort(); };
  const cancellationTimer = shouldCancel ? setInterval(cancel, 25) : undefined;
  const readStream = fs.createReadStream(sourcePath);
  const writeStream = fs.createWriteStream(targetPath, { flags: 'wx', mode: source.mode });
  readStream.on('data', (chunk: Buffer) => {
    if (shouldCancel?.()) { abortController.abort(); return; }
    copied += chunk.length;
    const now = Date.now();
    if (now - lastReportedAt < 50 && copied < source.size) return;
    lastReportedAt = now;
    const fraction = source.size > 0 ? Math.min(1, copied / source.size) : 1;
    onProgress?.(fraction);
    onDetail?.({ phase: 'copying', bytesCopied: copied, totalBytes: source.size });
    if (shouldCancel?.()) abortController.abort();
  });
  readStream.once('end', () => onDetail?.({ phase: 'flushing', bytesCopied: source.size, totalBytes: source.size }));
  try { await pipeline(readStream, writeStream, { signal: abortController.signal }); }
  catch (error) {
    if (abortController.signal.aborted && shouldCancel?.()) throw new RenameInterruptedError();
    throw error;
  } finally {
    if (cancellationTimer) clearInterval(cancellationTimer);
  }
  onProgress?.(1);
}

async function copyAcrossDevices(sourcePath: string, targetPath: string, onProgress?: (progress: RenameFileProgress) => void, shouldCancel?: () => boolean): Promise<void> {
  await fs.promises.mkdir(path.dirname(targetPath), { recursive: true });
  const temporaryPath = path.join(path.dirname(targetPath), `.media-renamer-${crypto.randomUUID()}.tmp`);
  let published = false;
  try {
    await copyFileWithProgress(sourcePath, temporaryPath, (fraction) => {
      if (fraction < 1) onProgress?.({ phase: 'copying', sourcePath, targetPath, fraction: Math.min(.99, fraction) });
    }, (detail) => onProgress?.({ ...detail, sourcePath, targetPath, fraction: detail.phase === 'flushing' ? .99 : Math.min(.99, detail.totalBytes > 0 ? detail.bytesCopied / detail.totalBytes : .99) }), shouldCancel);
    if (shouldCancel?.()) throw new RenameInterruptedError();
    if (await exists(targetPath)) throw Object.assign(new Error(`The destination file already exists: ${targetPath}`), { code: 'EEXIST' });
    onProgress?.({ phase: 'publishing', sourcePath, targetPath, fraction: .995 });
    await fs.promises.rename(temporaryPath, targetPath);
    published = true;
    onProgress?.({ phase: 'removing-source', sourcePath, targetPath, fraction: .999 });
    try { await fs.promises.unlink(sourcePath); }
    catch (unlinkError) { await fs.promises.rm(targetPath, { force: true }).catch(() => undefined); throw unlinkError; }
  } catch (copyError) {
    await fs.promises.rm(temporaryPath, { force: true }).catch(() => undefined);
    if (published) await fs.promises.rm(targetPath, { force: true }).catch(() => undefined);
    throw copyError;
  }
}

async function moveFile(sourcePath: string, targetPath: string, onProgress?: (progress: RenameFileProgress) => void, shouldCancel?: () => boolean): Promise<void> {
  if (sourcePath === targetPath) return;
  onProgress?.({ phase: 'preparing', sourcePath, targetPath, fraction: 0 });
  await fs.promises.mkdir(path.dirname(targetPath), { recursive: true });
  const caseOnly = sourcePath.toLocaleLowerCase() === targetPath.toLocaleLowerCase();
  const intermediatePath = caseOnly ? path.join(path.dirname(sourcePath), `.media-renamer-${crypto.randomUUID()}.tmp`) : undefined;
  if (intermediatePath) {
    onProgress?.({ phase: 'renaming', sourcePath, targetPath, fraction: .5 });
    await fs.promises.rename(sourcePath, intermediatePath);
    let published = false;
    try {
      await fs.promises.rename(intermediatePath, targetPath);
      published = true;
    }
    catch (error) {
      if (published) await fs.promises.rm(targetPath, { force: true }).catch(() => undefined);
      await fs.promises.rename(intermediatePath, sourcePath).catch(() => undefined);
      throw error;
    }
    onProgress?.({ phase: 'renaming', sourcePath, targetPath, fraction: .999 });
    return;
  }
  try {
    if (await exists(targetPath)) throw Object.assign(new Error(`The destination file already exists: ${targetPath}`), { code: 'EEXIST' });
    onProgress?.({ phase: 'renaming', sourcePath, targetPath, fraction: .5 });
    await fs.promises.rename(sourcePath, targetPath);
    onProgress?.({ phase: 'renaming', sourcePath, targetPath, fraction: .999 });
  }
  catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' && await exists(sourcePath)) {
      await copyAcrossDevices(sourcePath, targetPath, onProgress, shouldCancel);
      return;
    }
    if (code !== 'EXDEV') throw error;
    await copyAcrossDevices(sourcePath, targetPath, onProgress, shouldCancel);
  }
}

async function writeOperation(historyDirectory: string, operation: RenameOperation): Promise<string> {
  await fs.promises.mkdir(historyDirectory, { recursive: true });
  const logPath = path.join(historyDirectory, `${operation.createdAt.replace(/[:.]/g, '-')}-${operation.id}.json`);
  await writeJsonAtomically(logPath, operation);
  return logPath;
}

function commonTargetDirectory(items: RenamePreflightItem[]): string {
  let common = path.dirname(items[0].targetPath);
  for (const item of items.slice(1)) {
    const directory = path.dirname(item.targetPath);
    while (directory !== common && !directory.startsWith(`${common}${path.sep}`)) {
      const parent = path.dirname(common);
      if (parent === common) return common;
      common = parent;
    }
  }
  return common;
}

async function writeExternalOperation(directory: string, operation: RenameOperation): Promise<string> {
  await fs.promises.mkdir(directory, { recursive: true });
  const timestamp = operation.completedAt.replace(/[:.]/g, '-');
  const logPath = path.join(directory, `media-renamer-${timestamp}-${operation.id}.json`);
  await writeJsonAtomically(logPath, operation);
  return logPath;
}

async function removeEmptySourceParents(items: RenamePreflightItem[]): Promise<{ removed: string[]; warnings: string[] }> {
  const movedItems = items.filter((item) => path.dirname(item.sourcePath) !== path.dirname(item.targetPath));
  const sourceRoots = [...new Set(movedItems
    .filter((item) => isVideoFile(item.sourcePath))
    .map((item) => path.dirname(item.sourcePath)))];
  const isWithin = (directory: string, root: string): boolean => {
    const relative = path.relative(root, directory);
    return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
  };
  const directories = [...new Set(movedItems.flatMap((item) => {
    const immediateParent = path.dirname(item.sourcePath);
    const matchingRoot = sourceRoots
      .filter((root) => isWithin(immediateParent, root))
      .sort((left, right) => right.length - left.length)[0];
    if (!matchingRoot) return [immediateParent];
    const candidates: string[] = [];
    let directory = immediateParent;
    while (isWithin(directory, matchingRoot)) {
      candidates.push(directory);
      if (directory === matchingRoot) break;
      const parent = path.dirname(directory);
      if (parent === directory) break;
      directory = parent;
    }
    return candidates;
  }))]
    .filter((directory) => directory !== path.parse(directory).root)
    .sort((left, right) => right.length - left.length);
  const removed: string[] = [];
  const warnings: string[] = [];
  for (const directory of directories) {
    try {
      await fs.promises.rmdir(directory);
      removed.push(directory);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT' && code !== 'ENOTEMPTY' && code !== 'EEXIST') warnings.push(`Could not remove empty source folder ${directory}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return { removed, warnings };
}

async function clearSourceJunk(items: RenamePreflightItem[]): Promise<{ files: string[]; directories: string[]; warnings: string[] }> {
  const roots = [...new Set(items
    .filter((item) => isVideoFile(item.sourcePath) && path.dirname(item.sourcePath) !== path.dirname(item.targetPath))
    .map((item) => path.dirname(item.sourcePath)))]
    .filter((directory) => directory !== path.parse(directory).root);
  const files: string[] = [];
  const directories: string[] = [];
  const warnings: string[] = [];
  const visit = async (directory: string, removeDirectory: boolean): Promise<void> => {
    let entries: fs.Dirent[];
    try { entries = await fs.promises.readdir(directory, { withFileTypes: true }); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') warnings.push(`Could not inspect source folder ${directory}: ${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    const junkDirectory = sourceJunkDirectoryPattern.test(path.basename(directory));
    const screenshotDirectory = screenshotDirectoryPattern.test(path.basename(directory));
    for (const entry of entries) {
      const entryPath = path.join(directory, entry.name);
      if (entry.isDirectory()) await visit(entryPath, true);
      else if (entry.isFile()) {
        let isJunk = junkDirectory
          || (screenshotDirectory && screenshotImagePattern.test(entry.name))
          || isLooseTextJunk(entry.name)
          || sourceJunkPatterns.some((pattern) => pattern.test(entry.name));
        if (!isJunk && /\.nfo$/i.test(entry.name)) {
          try { isJunk = await isPlaintextReleaseNfo(entryPath); }
          catch (error) { warnings.push(`Could not inspect possible release-info NFO ${entryPath}: ${error instanceof Error ? error.message : String(error)}`); }
        }
        if (!isJunk && subtitleExtensionPattern.test(entry.name)) {
          try { isJunk = (await fs.promises.stat(entryPath)).size === 0; }
          catch (error) { warnings.push(`Could not inspect possible source junk file ${entryPath}: ${error instanceof Error ? error.message : String(error)}`); }
        }
        if (isJunk) {
          try { await fs.promises.unlink(entryPath); files.push(entryPath); }
          catch (error) { warnings.push(`Could not remove source junk file ${entryPath}: ${error instanceof Error ? error.message : String(error)}`); }
        }
      }
    }
    if (!removeDirectory) return;
    try { await fs.promises.rmdir(directory); directories.push(directory); }
    catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT' && code !== 'ENOTEMPTY' && code !== 'EEXIST') warnings.push(`Could not remove empty source folder ${directory}: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  for (const root of roots) await visit(root, false);
  return { files, directories, warnings };
}

async function hashesMatch({ sourcePath, targetPath }: RenamePreflightItem, control?: RenameExecutionOptions['control']): Promise<boolean> {
  try {
    const [source, target] = await Promise.all([fs.promises.lstat(sourcePath), fs.promises.lstat(targetPath)]);
    if (!source.isFile() || !target.isFile() || source.size !== target.size || (source.dev === target.dev && source.ino === target.ino)) return false;
    const digest = async (filePath: string) => {
      const hash = crypto.createHash('sha256');
      for await (const chunk of fs.createReadStream(filePath)) {
        if (control?.()) throw new RenameInterruptedError();
        hash.update(chunk);
      }
      return hash.digest('hex');
    };
    if (await digest(sourcePath) !== await digest(targetPath)) return false;
    const unchanged = async (filePath: string, before: fs.Stats) => {
      const after = await fs.promises.lstat(filePath);
      return before.dev === after.dev && before.ino === after.ino && before.size === after.size && before.mtimeMs === after.mtimeMs && before.ctimeMs === after.ctimeMs;
    };
    return await unchanged(sourcePath, source) && await unchanged(targetPath, target);
  } catch (error) {
    if (error instanceof RenameInterruptedError) throw error;
    return false;
  }
}

async function findIdenticalDestination(originals: RenamePreflightItem[], numberedTarget: string, control?: RenameExecutionOptions['control']): Promise<boolean> {
  const sourceKeys = new Set(originals.map(({ sourcePath }) => path.resolve(sourcePath).toLowerCase()));
  if (sourceKeys.size !== originals.length) return false;
  const stem = path.basename(numberedTarget, path.extname(numberedTarget));
  const limit = Number(stem.match(/ \((\d+)\)$/)?.[1] ?? 2);
  for (let number = 1; number < Math.min(limit, 1000); number += 1) {
    const candidate = number === 1 ? originals : incrementedGroup(originals, number);
    let identical = true;
    for (const item of candidate) {
      if (control?.()) throw new RenameInterruptedError();
      if (sourceKeys.has(path.resolve(item.targetPath).toLowerCase()) || !await hashesMatch(item, control)) {
        identical = false;
        break;
      }
    }
    if (identical) return true;
  }
  return false;
}

export async function executeRenamePlan(value: unknown, historyDirectory: string, onProgress?: (completed: number, total: number, operation?: 'rename' | 'undo', file?: RenameFileProgress, batchPhase?: RenameBatchPhase) => void, options: RenameExecutionOptions = {}): Promise<{ operation: RenameOperation; logPath: string }> {
  const items = renamePreflightItems(value).filter((item) => item.sourcePath !== item.targetPath);
  const duplicateDeletePaths = [...new Set(options.duplicateDeletePaths ?? [])];
  if (!items.length && !duplicateDeletePaths.length) throw new Error('The rename plan has no file operations.');
  const totalOperations = items.length + duplicateDeletePaths.length;
  onProgress?.(0, totalOperations, 'rename', undefined, 'preparing');
  const issues = await preflightRenameItems(items);
  if (issues.length) throw new Error(`Rename preflight failed: ${issues[0].message}`);
  const completed: RenamePreflightItem[] = [];
  const deletedDuplicateFiles: string[] = [];
  const skippedSources = new Set<string>();
  let processed = 0;
  let control: RenameControl | undefined;
  let failure: string | undefined;
  try {
    for (const item of items) {
      control = options.control?.();
      if (control) break;
      const collision = options.hashCollisions?.get(item.sourcePath);
      if (collision) {
        const identical = await findIdenticalDestination(collision.originals, item.targetPath, options.control);
        control = options.control?.();
        if (control) break;
        if (identical) {
          for (const { sourcePath } of collision.originals) {
            await fs.promises.unlink(sourcePath);
            deletedDuplicateFiles.push(sourcePath);
            skippedSources.add(sourcePath);
          }
          for (const sourcePath of collision.generatedSources) skippedSources.add(sourcePath);
        }
      }
      if (!skippedSources.has(item.sourcePath)) {
        await moveFile(item.sourcePath, item.targetPath, (file) => onProgress?.(processed + file.fraction, totalOperations, 'rename', file, 'processing'), () => Boolean(options.control?.()));
        completed.push(item);
      }
      onProgress?.(++processed, totalOperations, 'rename', undefined, 'processing');
      control = options.control?.();
      if (control) break;
    }
    if (!control) for (const duplicatePath of duplicateDeletePaths) {
      control = options.control?.();
      if (control) break;
      await fs.promises.unlink(duplicatePath);
      deletedDuplicateFiles.push(duplicatePath);
      onProgress?.(completed.length + deletedDuplicateFiles.length, totalOperations, 'rename', undefined, 'processing');
    }
  } catch (error) {
    control = options.control?.();
    if (!(error instanceof RenameInterruptedError && control)) failure = error instanceof Error ? error.message : String(error);
  }
  if (control === 'undo') {
    const rollbackErrors: string[] = [];
    let restored = 0;
    for (const item of [...completed].reverse()) {
      try {
        await moveFile(item.targetPath, item.sourcePath);
        restored += 1;
        onProgress?.(restored, completed.length, 'undo');
      } catch (error) {
        rollbackErrors.push(error instanceof Error ? error.message : String(error));
      }
    }
    if (rollbackErrors.length) throw new Error(`Undo was requested, but some completed renames could not be restored: ${rollbackErrors.join('; ')}`);
  }
  const status = control === 'undo' ? 'undone' : control === 'stop' ? 'stopped' : failure ? 'failed' : 'completed';
  if (status === 'completed') onProgress?.(totalOperations, totalOperations, 'rename', undefined, 'finalising');
  const junkCleanup = status === 'completed' && options.clearSourceJunk ? await clearSourceJunk(items) : { files: [], directories: [], warnings: [] };
  const emptyCleanup = status === 'completed' && options.removeEmptySourceParents ? await removeEmptySourceParents(items) : { removed: [], warnings: [] };
  const cleanup = { removed: [...new Set([...junkCleanup.directories, ...emptyCleanup.removed])], warnings: [...junkCleanup.warnings, ...emptyCleanup.warnings] };
  const now = new Date().toISOString();
  const operation: RenameOperation = {
    version: 1,
    id: crypto.randomUUID(),
    createdAt: now,
    completedAt: now,
    status,
    items: completed,
    ...(failure ? { failure } : {}),
    ...(status === 'undone' ? { undoneAt: now } : {}),
    ...(junkCleanup.files.length ? { removedSourceJunkFiles: junkCleanup.files } : {}),
    ...(cleanup.removed.length ? { removedSourceDirectories: cleanup.removed } : {}),
    ...(cleanup.warnings.length ? { sourceDirectoryCleanupWarnings: cleanup.warnings } : {}),
    ...(deletedDuplicateFiles.length ? { deletedDuplicateFiles } : {}),
  };
  try {
    const logPath = await writeOperation(historyDirectory, operation);
    if (options.createExternalLog) {
      try {
        operation.externalLogPath = await writeExternalOperation(options.externalLogDirectory ?? commonTargetDirectory(items), operation);
      } catch (error) {
        operation.externalLogWarning = `Could not write the requested operation log: ${error instanceof Error ? error.message : String(error)}`;
      }
      await writeJsonAtomically(logPath, operation).catch(() => undefined);
    }
    return { operation, logPath };
  } catch (error) {
    throw new Error(`Could not write the operation log. Completed files were kept at their renamed paths, but automatic undo is unavailable. ${error instanceof Error ? error.message : String(error)}`);
  }
}

export type RenameGroupProgress = { groupCompleted: number; groupTotal: number; groupIndex: number; groupsTotal: number };

export function renameGroupProgress(groupSizes: number[], completed: number): RenameGroupProgress | undefined {
  const sizes = groupSizes.filter((size) => Number.isInteger(size) && size > 0);
  if (!sizes.length) return undefined;
  const boundedCompleted = Math.max(0, Math.min(completed, sizes.reduce((total, size) => total + size, 0)));
  let previous = 0;
  for (const [index, size] of sizes.entries()) {
    const end = previous + size;
    if (boundedCompleted <= end || index === sizes.length - 1) {
      return { groupCompleted: boundedCompleted - previous, groupTotal: size, groupIndex: index, groupsTotal: sizes.length };
    }
    previous = end;
  }
  return undefined;
}

export async function undoRenameOperation(operation: RenameOperation, logPath: string, onProgress?: (completed: number, total: number) => void): Promise<RenameOperation> {
  if (operation.status !== 'completed' && operation.status !== 'stopped' && operation.status !== 'failed') throw new Error('This rename operation has already been undone.');
  for (const item of operation.items) {
    if (!(await exists(item.targetPath))) throw new Error(`Cannot undo because a renamed file is missing: ${item.targetPath}`);
    if (await exists(item.sourcePath)) throw new Error(`Cannot undo because the original path is occupied: ${item.sourcePath}`);
  }
  const restored: RenamePreflightItem[] = [];
  try {
    for (const item of [...operation.items].reverse()) {
      await moveFile(item.targetPath, item.sourcePath);
      restored.push(item);
      onProgress?.(restored.length, operation.items.length);
    }
  } catch (error) {
    for (const item of restored.reverse()) await moveFile(item.sourcePath, item.targetPath).catch(() => undefined);
    throw new Error(`Undo failed; restored files were moved back to their renamed paths. ${error instanceof Error ? error.message : String(error)}`);
  }
  const undone = { ...operation, status: 'undone' as const, undoneAt: new Date().toISOString() };
  try {
    await writeJsonAtomically(logPath, undone);
  } catch (error) {
    for (const item of [...restored].reverse()) await moveFile(item.sourcePath, item.targetPath).catch(() => undefined);
    throw new Error(`Undo log could not be updated; restored files were moved back to their renamed paths. ${error instanceof Error ? error.message : String(error)}`);
  }
  return undone;
}

export async function readLatestRenameOperation(historyDirectory: string): Promise<{ operation: RenameOperation; logPath: string } | undefined> {
  let names: string[];
  try { names = await fs.promises.readdir(historyDirectory); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
  const candidates = names.filter((name) => name.endsWith('.json')).sort().reverse();
  for (const name of candidates) {
    const logPath = path.join(historyDirectory, name);
    try {
      const value = JSON.parse(await fs.promises.readFile(logPath, 'utf8')) as Partial<RenameOperation>;
      if (value.version !== 1 || typeof value.id !== 'string' || typeof value.createdAt !== 'string' || typeof value.completedAt !== 'string' || (value.status !== 'completed' && value.status !== 'stopped' && value.status !== 'failed' && value.status !== 'undone')) continue;
      const items = renamePreflightItems(value.items);
      return { operation: { ...value, items } as RenameOperation, logPath };
    } catch {
      // Ignore incomplete or unrelated files and continue to the previous log.
    }
  }
  return undefined;
}
