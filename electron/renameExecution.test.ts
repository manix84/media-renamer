import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyFileWithProgress, executeRenamePlan, readLatestRenameOperation, renameGroupProgress, resolveRenameCollisions, undoRenameOperation } from './renameExecution';

const temporaryDirectories: string[] = [];
async function temporaryDirectory() {
  const directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'media-renamer-execution-'));
  temporaryDirectories.push(directory);
  return directory;
}
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(temporaryDirectories.splice(0).map((directory) => fs.promises.rm(directory, { recursive: true, force: true })));
});

describe('rename execution', () => {
  it.each([true, false])('checks an earlier batch destination before deleting a collision (identical: %s)', async (identical) => {
    const root = await temporaryDirectory();
    const first = path.join(root, 'first.mkv');
    const second = path.join(root, 'second.mkv');
    const target = path.join(root, 'Movie.mkv');
    const numbered = path.join(root, 'Movie (2).mkv');
    await fs.promises.writeFile(first, 'original');
    await fs.promises.writeFile(second, identical ? 'original' : 'distinct');
    const { operation } = await executeRenamePlan([
      { sourcePath: first, targetPath: target },
      { sourcePath: second, targetPath: numbered },
    ], path.join(root, 'history'), undefined, {
      hashCollisions: new Map([[second, { originals: [{ sourcePath: second, targetPath: target }], generatedSources: [] }]]),
    });
    expect(operation.status).toBe('completed');
    expect(operation.deletedDuplicateFiles ?? []).toEqual(identical ? [second] : []);
    await expect(fs.promises.readFile(target, 'utf8')).resolves.toBe('original');
    if (identical) await expect(fs.promises.stat(numbered)).rejects.toMatchObject({ code: 'ENOENT' });
    else await expect(fs.promises.readFile(numbered, 'utf8')).resolves.toBe('distinct');
  });
  it('permanently removes explicitly selected duplicate sources while keeping the destination', async () => {
    const root = await temporaryDirectory();
    const source = path.join(root, 'incoming.mkv');
    const destination = path.join(root, 'library.mkv');
    await Promise.all([fs.promises.writeFile(source, 'duplicate'), fs.promises.writeFile(destination, 'existing')]);

    const executed = await executeRenamePlan([], path.join(root, 'history'), undefined, { duplicateDeletePaths: [source] });

    await expect(fs.promises.stat(source)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(fs.promises.readFile(destination, 'utf8')).resolves.toBe('existing');
    expect(executed.operation.deletedDuplicateFiles).toEqual([source]);
    expect(executed.operation.items).toEqual([]);
  });
  it('reports incremental byte progress while copying a file', async () => {
    const root = await temporaryDirectory();
    const source = path.join(root, 'source.bin');
    const target = path.join(root, 'target.bin');
    const contents = Buffer.alloc(512 * 1024, 42);
    await fs.promises.writeFile(source, contents);
    const progress: number[] = [];
    const phases: string[] = [];

    await copyFileWithProgress(source, target, (fraction) => progress.push(fraction), (detail) => phases.push(detail.phase));

    expect(progress.at(-1)).toBe(1);
    expect(progress.some((fraction) => fraction > 0 && fraction < 1)).toBe(true);
    expect(phases).toContain('copying');
    expect(phases.at(-1)).toBe('flushing');
    expect(await fs.promises.readFile(target)).toEqual(contents);
  });

  it('maps overall file progress to the active movie group', () => {
    expect(renameGroupProgress([3, 1, 4], 0)).toEqual({ groupCompleted: 0, groupTotal: 3, groupIndex: 0, groupsTotal: 3 });
    expect(renameGroupProgress([3, 1, 4], 2)).toEqual({ groupCompleted: 2, groupTotal: 3, groupIndex: 0, groupsTotal: 3 });
    expect(renameGroupProgress([3, 1, 4], 3)).toEqual({ groupCompleted: 3, groupTotal: 3, groupIndex: 0, groupsTotal: 3 });
    expect(renameGroupProgress([3, 1, 4], 4)).toEqual({ groupCompleted: 1, groupTotal: 1, groupIndex: 1, groupsTotal: 3 });
    expect(renameGroupProgress([3, 1, 4], 6)).toEqual({ groupCompleted: 2, groupTotal: 4, groupIndex: 2, groupsTotal: 3 });
  });

  it('preserves progress associations without coupling collision names', async () => {
    const root = await temporaryDirectory();
    const videoSource = path.join(root, 'incoming', 'Movie.mkv');
    const posterSource = path.join(root, 'staged', 'poster.jpg');
    const targetDirectory = path.join(root, 'library', 'Movie');
    await fs.promises.mkdir(path.dirname(videoSource), { recursive: true });
    await fs.promises.mkdir(path.dirname(posterSource), { recursive: true });
    await fs.promises.mkdir(targetDirectory, { recursive: true });
    await Promise.all([
      fs.promises.writeFile(videoSource, 'video'),
      fs.promises.writeFile(posterSource, 'poster'),
      fs.promises.writeFile(path.join(targetDirectory, 'Movie.mkv'), 'occupied'),
    ]);

    const groups = await resolveRenameCollisions([
      { items: [{ sourcePath: videoSource, targetPath: path.join(targetDirectory, 'Movie.mkv') }], progressGroupIndex: 0 },
      { items: [{ sourcePath: posterSource, targetPath: path.join(targetDirectory, 'poster.jpg') }], progressGroupIndex: 0 },
    ]);

    expect(groups[0]).toMatchObject({ progressGroupIndex: 0, items: [{ targetPath: path.join(targetDirectory, 'Movie (2).mkv') }] });
    expect(groups[1]).toMatchObject({ progressGroupIndex: 0, items: [{ targetPath: path.join(targetDirectory, 'poster.jpg') }] });
  });

  it('moves files, writes an operation log, and undoes the operation', async () => {
    const root = await temporaryDirectory();
    const source = path.join(root, 'incoming', 'Old.mkv');
    const target = path.join(root, 'library', 'Show', 'New.mkv');
    await fs.promises.mkdir(path.dirname(source), { recursive: true });
    await fs.promises.writeFile(source, 'video');
    const executed = await executeRenamePlan([{ sourcePath: source, targetPath: target }], path.join(root, 'history'));
    await expect(fs.promises.readFile(target, 'utf8')).resolves.toBe('video');
    await expect(fs.promises.stat(source)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(fs.promises.stat(executed.logPath)).resolves.toBeDefined();
    const undone = await undoRenameOperation(executed.operation, executed.logPath);
    expect(undone.status).toBe('undone');
    await expect(fs.promises.readFile(source, 'utf8')).resolves.toBe('video');
    await expect(fs.promises.stat(target)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('reports preparation and finalisation separately from file work', async () => {
    const root = await temporaryDirectory();
    const source = path.join(root, 'incoming', 'Old.mkv');
    const target = path.join(root, 'library', 'Show', 'New.mkv');
    await fs.promises.mkdir(path.dirname(source), { recursive: true });
    await fs.promises.writeFile(source, 'video');
    const progress: Array<{ filePhase?: string; batchPhase?: string }> = [];

    await executeRenamePlan([{ sourcePath: source, targetPath: target }], path.join(root, 'history'), (_completed, _total, _operation, file, batchPhase) => {
      progress.push({ filePhase: file?.phase, batchPhase });
    });

    expect(progress[0]).toEqual({ filePhase: undefined, batchPhase: 'preparing' });
    expect(progress.some((entry) => entry.filePhase && entry.batchPhase === 'processing')).toBe(true);
    expect(progress.at(-1)).toEqual({ filePhase: undefined, batchPhase: 'finalising' });
  });

  it('moves files without requiring hard-link support', async () => {
    const root = await temporaryDirectory();
    const source = path.join(root, 'incoming', 'Old.mkv');
    const target = path.join(root, 'library', 'New.mkv');
    await fs.promises.mkdir(path.dirname(source), { recursive: true });
    await fs.promises.writeFile(source, 'video');
    const link = vi.spyOn(fs.promises, 'link').mockRejectedValue(Object.assign(new Error('Hard links are not supported.'), { code: 'ENOTSUP' }));
    try {
      await executeRenamePlan([{ sourcePath: source, targetPath: target }], path.join(root, 'history'));
      await expect(fs.promises.readFile(target, 'utf8')).resolves.toBe('video');
      expect(link).not.toHaveBeenCalled();
    } finally {
      link.mockRestore();
    }
  });

  it('does not require an immediate destination-directory stat after creating it', async () => {
    const root = await temporaryDirectory();
    const source = path.join(root, 'incoming', 'Old.mkv');
    const targetDirectory = path.join(root, 'library', 'Show');
    const target = path.join(targetDirectory, 'New.mkv');
    await fs.promises.mkdir(path.dirname(source), { recursive: true });
    await fs.promises.writeFile(source, 'video');
    const realStat = fs.promises.stat.bind(fs.promises);
    const stat = vi.spyOn(fs.promises, 'stat');
    stat.mockImplementation(async (filePath, options) => {
      if (filePath === targetDirectory) throw Object.assign(new Error('stale directory metadata'), { code: 'ENOENT' });
      return realStat(filePath, options);
    });
    try {
      await executeRenamePlan([{ sourcePath: source, targetPath: target }], path.join(root, 'history'));
      await expect(fs.promises.readFile(target, 'utf8')).resolves.toBe('video');
    } finally {
      stat.mockRestore();
    }
  });

  it('copies safely when a mounted filesystem rejects an atomic rename with ENOENT', async () => {
    const root = await temporaryDirectory();
    const source = path.join(root, 'incoming', 'Old.mkv');
    const target = path.join(root, 'library', 'Show', 'Season 1', 'New.mkv');
    await fs.promises.mkdir(path.dirname(source), { recursive: true });
    await fs.promises.writeFile(source, 'video');
    const realRename = fs.promises.rename.bind(fs.promises);
    const rename = vi.spyOn(fs.promises, 'rename');
    rename.mockImplementation(async (oldPath, newPath) => {
      if (oldPath === source && newPath === target) throw Object.assign(new Error('mounted filesystem lost the destination parent'), { code: 'ENOENT' });
      return realRename(oldPath, newPath);
    });
    try {
      await executeRenamePlan([{ sourcePath: source, targetPath: target }], path.join(root, 'history'));
      await expect(fs.promises.readFile(target, 'utf8')).resolves.toBe('video');
      await expect(fs.promises.stat(source)).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
      rename.mockRestore();
    }
  });

  it('does not treat a genuinely missing source as a mounted-filesystem rename failure', async () => {
    const root = await temporaryDirectory();
    const source = path.join(root, 'incoming', 'Missing.mkv');
    const target = path.join(root, 'library', 'New.mkv');
    await expect(executeRenamePlan([{ sourcePath: source, targetPath: target }], path.join(root, 'history'))).rejects.toThrow(/source file no longer exists/i);
  });

  it('returns restored files to their renamed paths when the undo log cannot be updated', async () => {
    const root = await temporaryDirectory();
    const source = path.join(root, 'Old.mkv');
    const target = path.join(root, 'New.mkv');
    await fs.promises.writeFile(source, 'video');
    const executed = await executeRenamePlan([{ sourcePath: source, targetPath: target }], path.join(root, 'history'));
    const occupiedParent = path.join(root, 'occupied');
    await fs.promises.writeFile(occupiedParent, 'not a directory');

    await expect(undoRenameOperation(executed.operation, path.join(occupiedParent, 'operation.json'))).rejects.toThrow(/log could not be updated/i);
    await expect(fs.promises.readFile(target, 'utf8')).resolves.toBe('video');
    await expect(fs.promises.stat(source)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('stops after the current file and leaves the completed subset undoable', async () => {
    const root = await temporaryDirectory();
    const firstSource = path.join(root, 'incoming', 'One.mkv');
    const secondSource = path.join(root, 'incoming', 'Two.mkv');
    const firstTarget = path.join(root, 'library', 'One.mkv');
    const secondTarget = path.join(root, 'library', 'Two.mkv');
    await fs.promises.mkdir(path.dirname(firstSource), { recursive: true });
    await Promise.all([fs.promises.writeFile(firstSource, 'one'), fs.promises.writeFile(secondSource, 'two')]);
    let control: 'stop' | undefined;
    const executed = await executeRenamePlan([
      { sourcePath: firstSource, targetPath: firstTarget },
      { sourcePath: secondSource, targetPath: secondTarget },
    ], path.join(root, 'history'), (completed) => { if (completed === 1) control = 'stop'; }, { control: () => control });

    expect(executed.operation.status).toBe('stopped');
    expect(executed.operation.items).toHaveLength(1);
    await expect(fs.promises.readFile(firstTarget, 'utf8')).resolves.toBe('one');
    await expect(fs.promises.readFile(secondSource, 'utf8')).resolves.toBe('two');
    await expect(fs.promises.stat(secondTarget)).rejects.toMatchObject({ code: 'ENOENT' });

    const undone = await undoRenameOperation(executed.operation, executed.logPath);
    expect(undone.status).toBe('undone');
    await expect(fs.promises.readFile(firstSource, 'utf8')).resolves.toBe('one');
  });

  it('aborts the current cross-device copy and keeps earlier completed files', async () => {
    const root = await temporaryDirectory();
    const firstSource = path.join(root, 'incoming', 'One.mkv');
    const secondSource = path.join(root, 'incoming', 'Two.mkv');
    const firstTarget = path.join(root, 'library', 'One.mkv');
    const secondTarget = path.join(root, 'library', 'Two.mkv');
    await fs.promises.mkdir(path.dirname(firstSource), { recursive: true });
    await fs.promises.writeFile(firstSource, 'one');
    await fs.promises.writeFile(secondSource, Buffer.alloc(4 * 1024 * 1024, 2));
    const realRename = fs.promises.rename.bind(fs.promises);
    vi.spyOn(fs.promises, 'rename').mockImplementation(async (oldPath, newPath) => {
      if (oldPath === secondSource && newPath === secondTarget) throw Object.assign(new Error('cross-device move'), { code: 'EXDEV' });
      return realRename(oldPath, newPath);
    });
    let control: 'stop' | undefined;

    const executed = await executeRenamePlan([
      { sourcePath: firstSource, targetPath: firstTarget },
      { sourcePath: secondSource, targetPath: secondTarget },
    ], path.join(root, 'history'), (_completed, _total, _operation, file) => {
      if (file?.sourcePath === secondSource && file.phase === 'copying') control = 'stop';
    }, { control: () => control });

    expect(executed.operation.status).toBe('stopped');
    expect(executed.operation.items).toEqual([{ sourcePath: firstSource, targetPath: firstTarget }]);
    await expect(fs.promises.readFile(firstTarget, 'utf8')).resolves.toBe('one');
    await expect(fs.promises.stat(firstSource)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(fs.promises.stat(secondSource)).resolves.toBeDefined();
    await expect(fs.promises.stat(secondTarget)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(fs.promises.readdir(path.dirname(secondTarget))).resolves.not.toEqual(expect.arrayContaining([expect.stringMatching(/^\.media-renamer-.*\.tmp$/)]));
  });

  it('keeps completed files when a later rename fails and leaves them undoable', async () => {
    const root = await temporaryDirectory();
    const firstSource = path.join(root, 'incoming', 'One.mkv');
    const secondSource = path.join(root, 'incoming', 'Two.mkv');
    const firstTarget = path.join(root, 'library', 'One.mkv');
    const secondTarget = path.join(root, 'library', 'Two.mkv');
    await fs.promises.mkdir(path.dirname(firstSource), { recursive: true });
    await Promise.all([fs.promises.writeFile(firstSource, 'one'), fs.promises.writeFile(secondSource, 'two')]);
    const realRename = fs.promises.rename.bind(fs.promises);
    vi.spyOn(fs.promises, 'rename').mockImplementation(async (oldPath, newPath) => {
      if (oldPath === secondSource && newPath === secondTarget) throw Object.assign(new Error('Destination became unavailable.'), { code: 'EACCES' });
      return realRename(oldPath, newPath);
    });

    const executed = await executeRenamePlan([
      { sourcePath: firstSource, targetPath: firstTarget },
      { sourcePath: secondSource, targetPath: secondTarget },
    ], path.join(root, 'history'));

    expect(executed.operation.status).toBe('failed');
    expect(executed.operation.failure).toBe('Destination became unavailable.');
    expect(executed.operation.items).toEqual([{ sourcePath: firstSource, targetPath: firstTarget }]);
    await expect(fs.promises.readFile(firstTarget, 'utf8')).resolves.toBe('one');
    await expect(fs.promises.readFile(secondSource, 'utf8')).resolves.toBe('two');
    await expect(fs.promises.stat(secondTarget)).rejects.toMatchObject({ code: 'ENOENT' });

    const undone = await undoRenameOperation(executed.operation, executed.logPath);
    expect(undone.status).toBe('undone');
    await expect(fs.promises.readFile(firstSource, 'utf8')).resolves.toBe('one');
  });

  it('undoes completed files immediately when undo is requested during a rename', async () => {
    const root = await temporaryDirectory();
    const firstSource = path.join(root, 'incoming', 'One.mkv');
    const secondSource = path.join(root, 'incoming', 'Two.mkv');
    const firstTarget = path.join(root, 'library', 'One.mkv');
    const secondTarget = path.join(root, 'library', 'Two.mkv');
    await fs.promises.mkdir(path.dirname(firstSource), { recursive: true });
    await Promise.all([fs.promises.writeFile(firstSource, 'one'), fs.promises.writeFile(secondSource, 'two')]);
    let control: 'undo' | undefined;
    const phases: string[] = [];
    const executed = await executeRenamePlan([
      { sourcePath: firstSource, targetPath: firstTarget },
      { sourcePath: secondSource, targetPath: secondTarget },
    ], path.join(root, 'history'), (completed, _total, operation, file) => {
      if (file) return;
      phases.push(`${operation}:${completed}`);
      if (operation === 'rename' && completed === 1) control = 'undo';
    }, { control: () => control });

    expect(executed.operation.status).toBe('undone');
    expect(phases).toEqual(['rename:0', 'rename:1', 'undo:1']);
    await expect(fs.promises.readFile(firstSource, 'utf8')).resolves.toBe('one');
    await expect(fs.promises.readFile(secondSource, 'utf8')).resolves.toBe('two');
    await expect(fs.promises.stat(firstTarget)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(fs.promises.stat(secondTarget)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('optionally removes empty source folders after moving', async () => {
    const root = await temporaryDirectory();
    const emptyAfterMove = path.join(root, 'incoming', 'Some Show');
    const stillOccupied = path.join(root, 'incoming', 'Another Show');
    const firstSource = path.join(emptyAfterMove, 'Episode 1.mkv');
    const secondSource = path.join(stillOccupied, 'Episode 2.mkv');
    await Promise.all([fs.promises.mkdir(emptyAfterMove, { recursive: true }), fs.promises.mkdir(stillOccupied, { recursive: true })]);
    await Promise.all([fs.promises.writeFile(firstSource, 'one'), fs.promises.writeFile(secondSource, 'two'), fs.promises.writeFile(path.join(stillOccupied, 'keep.txt'), 'keep')]);
    const executed = await executeRenamePlan([
      { sourcePath: firstSource, targetPath: path.join(root, 'library', 'Some Show', 'Episode 1.mkv') },
      { sourcePath: secondSource, targetPath: path.join(root, 'library', 'Another Show', 'Episode 2.mkv') },
    ], path.join(root, 'history'), undefined, { removeEmptySourceParents: true });

    await expect(fs.promises.stat(emptyAfterMove)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(fs.promises.readFile(path.join(stillOccupied, 'keep.txt'), 'utf8')).resolves.toBe('keep');
    expect(executed.operation.removedSourceDirectories).toEqual([emptyAfterMove]);
    await undoRenameOperation(executed.operation, executed.logPath);
    await expect(fs.promises.readFile(firstSource, 'utf8')).resolves.toBe('one');
  });

  it('removes an emptied subtitle folder without removing its occupied release folder', async () => {
    const root = await temporaryDirectory();
    const sourceDirectory = path.join(root, 'incoming', 'Movie');
    const subtitlesDirectory = path.join(sourceDirectory, 'Subs');
    const videoSource = path.join(sourceDirectory, 'Movie.mkv');
    const subtitleSource = path.join(subtitlesDirectory, 'English.srt');
    await fs.promises.mkdir(subtitlesDirectory, { recursive: true });
    await Promise.all([
      fs.promises.writeFile(videoSource, 'video'),
      fs.promises.writeFile(subtitleSource, 'subtitle'),
      fs.promises.writeFile(path.join(sourceDirectory, 'keep.txt'), 'keep'),
    ]);

    const executed = await executeRenamePlan([
      { sourcePath: videoSource, targetPath: path.join(root, 'library', 'Movie', 'Movie.mkv') },
      { sourcePath: subtitleSource, targetPath: path.join(root, 'library', 'Movie', 'Movie.srt') },
    ], path.join(root, 'history'), undefined, { removeEmptySourceParents: true });

    await expect(fs.promises.stat(subtitlesDirectory)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(fs.promises.readFile(path.join(sourceDirectory, 'keep.txt'), 'utf8')).resolves.toBe('keep');
    expect(executed.operation.removedSourceDirectories).toContain(subtitlesDirectory);
    expect(executed.operation.removedSourceDirectories).not.toContain(sourceDirectory);
  });

  it('optionally clears only recognized source junk and removes emptied nested folders', async () => {
    const root = await temporaryDirectory();
    const sourceDirectory = path.join(root, 'incoming', 'Movie');
    const nestedDirectory = path.join(sourceDirectory, 'Other');
    const screensDirectory = path.join(sourceDirectory, 'Screens');
    const artworkDirectory = path.join(sourceDirectory, 'Artwork');
    const subtitlesDirectory = path.join(sourceDirectory, 'Subs');
    const featurettesDirectory = path.join(sourceDirectory, 'Featurettes');
    const source = path.join(sourceDirectory, 'Movie.mp4');
    const target = path.join(root, 'library', 'Movie', 'Movie.mp4');
    await Promise.all([fs.promises.mkdir(nestedDirectory, { recursive: true }), fs.promises.mkdir(screensDirectory, { recursive: true }), fs.promises.mkdir(artworkDirectory, { recursive: true }), fs.promises.mkdir(subtitlesDirectory, { recursive: true }), fs.promises.mkdir(featurettesDirectory, { recursive: true })]);
    await Promise.all([
      fs.promises.writeFile(source, 'video'),
      fs.promises.writeFile(path.join(sourceDirectory, 'www.YTS.MX.jpg'), 'advert'),
      fs.promises.writeFile(path.join(sourceDirectory, 'YIFYStatus.com.txt'), 'advert'),
      fs.promises.writeFile(path.join(sourceDirectory, 'YTSProxies.com.txt'), 'advert'),
      fs.promises.writeFile(path.join(sourceDirectory, 'YTS.GG - Official site.jpg'), 'advert'),
      fs.promises.writeFile(path.join(sourceDirectory, 'www.YTS.LT.jpg'), 'advert'),
      fs.promises.writeFile(path.join(sourceDirectory, 'WWW.YTS.RE.jpg'), 'advert'),
      fs.promises.writeFile(path.join(sourceDirectory, 'www.YTS.TO.jpg'), 'advert'),
      fs.promises.writeFile(path.join(sourceDirectory, 'YTSYifyUP.com (TOR).txt'), 'advert'),
      fs.promises.writeFile(path.join(sourceDirectory, 'Movie.mkv.!qB'), 'partial download'),
      fs.promises.writeFile(path.join(sourceDirectory, 'desktop.ini'), 'Windows folder metadata'),
      fs.promises.writeFile(path.join(sourceDirectory, '249511327101773901412003621844249118140389.ico'), 'release icon'),
      fs.promises.writeFile(path.join(sourceDirectory, 'custom-folder-icon.ICO'), 'release icon'),
      fs.promises.writeFile(path.join(sourceDirectory, 'Encoded by Pahe.in.url'), 'internet shortcut'),
      fs.promises.writeFile(path.join(sourceDirectory, 'RARBG_DO_NOT_MIRROR.exe'), 'release advert'),
      fs.promises.writeFile(path.join(sourceDirectory, 'RARBG.txt'), 'release advert'),
      fs.promises.writeFile(path.join(sourceDirectory, 'Assassins.1995.1080p.BluRay.x264.YIFY.srt'), ''),
      fs.promises.writeFile(path.join(sourceDirectory, 'Movie.srt'), '1\n00:00:01,000 --> 00:00:02,000\nSubtitle'),
      fs.promises.writeFile(path.join(nestedDirectory, 'WWW.YIFY-TORRENTS.COM.jpg'), 'advert'),
      fs.promises.writeFile(path.join(nestedDirectory, 'Torrent downloaded from Demonoid.com - Copy.txt'), 'advert'),
      fs.promises.writeFile(path.join(nestedDirectory, 'Torrent Downloaded From ExtraTorrent.com.txt'), 'advert'),
      fs.promises.writeFile(path.join(nestedDirectory, 'Torrent Downloaded From ExtraTorrent.cc.txt'), 'advert'),
      fs.promises.writeFile(path.join(nestedDirectory, 'Torrent Downloaded From     UIndex.org      .txt'), 'advert'),
      fs.promises.writeFile(path.join(nestedDirectory, 'AhaShare.com.txt'), 'advert'),
      fs.promises.writeFile(path.join(nestedDirectory, 'Torrent_downloaded_from_Demonoid_-_www.demonoid.pw_.txt'), 'advert'),
      fs.promises.writeFile(path.join(nestedDirectory, 'Torrent Downloaded From Unlock.org    .txt'), 'advert'),
      fs.promises.writeFile(path.join(nestedDirectory, '__CheerfulTomato.txt'), 'advert'),
      fs.promises.writeFile(path.join(nestedDirectory, 'bilgi.txt'), 'advert'),
      fs.promises.writeFile(path.join(nestedDirectory, 'screenshot_1_1080p.jpg'), 'advert'),
      fs.promises.writeFile(path.join(nestedDirectory, 'screenshot_2_1080p.jpg'), 'advert'),
      fs.promises.writeFile(path.join(nestedDirectory, 'screenshot_3_1080p.jpg'), 'advert'),
      fs.promises.writeFile(path.join(screensDirectory, 'screen0001.png'), 'screenshot'),
      fs.promises.writeFile(path.join(screensDirectory, 'screen0002.jpg'), 'screenshot'),
      fs.promises.writeFile(path.join(screensDirectory, 'preview.webp'), 'screenshot'),
      fs.promises.writeFile(path.join(screensDirectory, 'capture.avif'), 'screenshot'),
      fs.promises.writeFile(path.join(artworkDirectory, 'screen0001.png'), 'keep artwork'),
      fs.promises.writeFile(path.join(nestedDirectory, '[TGx]Downloaded from torrentgalaxy.to .txt'), 'advert'),
      fs.promises.writeFile(path.join(nestedDirectory, 'NEW upcoming releases by Xclusive.txt'), 'advert'),
      fs.promises.writeFile(path.join(nestedDirectory, 'info.txt'), 'advert'),
      fs.promises.writeFile(path.join(nestedDirectory, 'Encoded by JoyBell (UTR).txt'), 'release credit'),
      fs.promises.writeFile(path.join(nestedDirectory, 'folder.png'), 'release artwork'),
      fs.promises.writeFile(path.join(nestedDirectory, 'How to play HEVC (THIS FILE).txt'), 'codec instructions'),
      fs.promises.writeFile(path.join(nestedDirectory, 'Ninite K-Lite Codecs Unattended Silent Installer and Updater.website'), 'installer shortcut'),
      fs.promises.writeFile(path.join(subtitlesDirectory, 'English.srt'), 'subtitle'),
      fs.promises.writeFile(path.join(featurettesDirectory, 'Making Of.mkv'), 'extra video'),
      fs.promises.writeFile(path.join(sourceDirectory, 'keep.txt'), 'keep'),
      fs.promises.writeFile(path.join(sourceDirectory, 'Media.mkv.rejected.txt'), 'Media Renamer diagnostic'),
      fs.promises.writeFile(path.join(sourceDirectory, 'Torrent downloaded from Example.com.txt'), 'keep'),
      fs.promises.writeFile(path.join(sourceDirectory, 'Torrent notes.txt'), 'keep'),
      fs.promises.writeFile(path.join(sourceDirectory, 'www.example.com.jpg'), 'keep'),
      fs.promises.writeFile(path.join(sourceDirectory, 'notes.!qB.txt'), 'keep'),
      fs.promises.writeFile(path.join(sourceDirectory, 'RARBG release notes.txt'), 'keep'),
      fs.promises.writeFile(path.join(sourceDirectory, 'folder.jpg'), 'keep'),
      fs.promises.writeFile(path.join(sourceDirectory, 'Encoded by Pahe.in.txt'), 'keep'),
    ]);

    const executed = await executeRenamePlan([{ sourcePath: source, targetPath: target }], path.join(root, 'history'), undefined, {
      clearSourceJunk: true,
      removeEmptySourceParents: true,
    });

    expect(executed.operation.removedSourceJunkFiles).toHaveLength(46);
    expect(executed.operation.removedSourceJunkFiles).toContain(path.join(sourceDirectory, 'Movie.mkv.!qB'));
    expect(executed.operation.removedSourceJunkFiles).toContain(path.join(sourceDirectory, 'desktop.ini'));
    expect(executed.operation.removedSourceJunkFiles).toContain(path.join(sourceDirectory, '249511327101773901412003621844249118140389.ico'));
    expect(executed.operation.removedSourceJunkFiles).toContain(path.join(sourceDirectory, 'custom-folder-icon.ICO'));
    expect(executed.operation.removedSourceJunkFiles).toContain(path.join(sourceDirectory, 'Encoded by Pahe.in.url'));
    expect(executed.operation.removedSourceJunkFiles).toContain(path.join(sourceDirectory, 'RARBG_DO_NOT_MIRROR.exe'));
    expect(executed.operation.removedSourceJunkFiles).toContain(path.join(sourceDirectory, 'RARBG.txt'));
    expect(executed.operation.removedSourceJunkFiles).toContain(path.join(nestedDirectory, 'Torrent Downloaded From     UIndex.org      .txt'));
    expect(executed.operation.removedSourceJunkFiles).toContain(path.join(nestedDirectory, 'Encoded by JoyBell (UTR).txt'));
    expect(executed.operation.removedSourceJunkFiles).toContain(path.join(nestedDirectory, 'folder.png'));
    expect(executed.operation.removedSourceJunkFiles).toContain(path.join(nestedDirectory, 'How to play HEVC (THIS FILE).txt'));
    expect(executed.operation.removedSourceJunkFiles).toContain(path.join(nestedDirectory, 'Ninite K-Lite Codecs Unattended Silent Installer and Updater.website'));
    expect(executed.operation.removedSourceDirectories).toContain(nestedDirectory);
    expect(executed.operation.removedSourceDirectories).toContain(screensDirectory);
    await expect(fs.promises.stat(nestedDirectory)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(fs.promises.stat(screensDirectory)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(executed.operation.removedSourceJunkFiles).toEqual(expect.arrayContaining([
      path.join(sourceDirectory, 'keep.txt'),
      path.join(sourceDirectory, 'Torrent downloaded from Example.com.txt'),
      path.join(sourceDirectory, 'Torrent notes.txt'),
      path.join(sourceDirectory, 'notes.!qB.txt'),
      path.join(sourceDirectory, 'RARBG release notes.txt'),
      path.join(sourceDirectory, 'Encoded by Pahe.in.txt'),
    ]));
    await expect(fs.promises.readFile(path.join(sourceDirectory, 'Media.mkv.rejected.txt'), 'utf8')).resolves.toBe('Media Renamer diagnostic');
    await expect(fs.promises.readFile(path.join(sourceDirectory, 'www.example.com.jpg'), 'utf8')).resolves.toBe('keep');
    await expect(fs.promises.readFile(path.join(sourceDirectory, 'folder.jpg'), 'utf8')).resolves.toBe('keep');
    await expect(fs.promises.readFile(path.join(artworkDirectory, 'screen0001.png'), 'utf8')).resolves.toBe('keep artwork');
    await expect(fs.promises.readFile(path.join(sourceDirectory, 'Movie.srt'), 'utf8')).resolves.toContain('Subtitle');
    await expect(fs.promises.readFile(path.join(subtitlesDirectory, 'English.srt'), 'utf8')).resolves.toBe('subtitle');
    await expect(fs.promises.readFile(path.join(featurettesDirectory, 'Making Of.mkv'), 'utf8')).resolves.toBe('extra video');
  });

  it('clears Kingdom-RG adverts while preserving ordinary metadata and moving subtitles', async () => {
    const root = await temporaryDirectory();
    const sourceDirectory = path.join(root, 'incoming', 'Movie 2026 1080p BluRay KINGDOM-RG');
    const subtitlesDirectory = path.join(sourceDirectory, 'Subs');
    const firstAdvertDirectory = path.join(sourceDirectory, 'Downloaded At 1337x');
    const secondAdvertDirectory = path.join(sourceDirectory, 'Downloaded At ext.to');
    const destinationDirectory = path.join(root, 'library', 'Movie (2026)');
    const feature = path.join(sourceDirectory, 'Movie 2026.mkv');
    const subtitle = path.join(subtitlesDirectory, 'ID1_en-US.srt');
    await Promise.all([
      fs.promises.mkdir(subtitlesDirectory, { recursive: true }),
      fs.promises.mkdir(firstAdvertDirectory, { recursive: true }),
      fs.promises.mkdir(secondAdvertDirectory, { recursive: true }),
    ]);
    await Promise.all([
      fs.promises.writeFile(feature, 'feature'),
      fs.promises.writeFile(subtitle, 'subtitle'),
      fs.promises.writeFile(path.join(sourceDirectory, 'KINGDOM RG.mkv'), 'advert video'),
      fs.promises.writeFile(path.join(sourceDirectory, 'KINGDOM RG.nfo'), 'advert metadata'),
      fs.promises.writeFile(path.join(sourceDirectory, 'Movie 2026.nfo'), '<?xml version="1.0"?><movie><title>Movie 2026</title></movie>'),
      fs.promises.writeFile(path.join(sourceDirectory, 'Movie 2026 release.nfo'), 'File Format : Matroska\nVideo Format : HEVC\nAudio Format : AC-3'),
      fs.promises.writeFile(path.join(firstAdvertDirectory, '1337x.txt'), 'advert'),
      fs.promises.writeFile(path.join(secondAdvertDirectory, 'Ext.to.txt'), 'advert'),
    ]);

    const executed = await executeRenamePlan([
      { sourcePath: feature, targetPath: path.join(destinationDirectory, 'Movie (2026).mkv') },
      { sourcePath: subtitle, targetPath: path.join(destinationDirectory, 'Movie (2026).en.srt') },
    ], path.join(root, 'history'), undefined, { clearSourceJunk: true, removeEmptySourceParents: true });

    expect(executed.operation.removedSourceJunkFiles).toEqual(expect.arrayContaining([
      path.join(sourceDirectory, 'KINGDOM RG.mkv'),
      path.join(sourceDirectory, 'KINGDOM RG.nfo'),
      path.join(sourceDirectory, 'Movie 2026 release.nfo'),
      path.join(firstAdvertDirectory, '1337x.txt'),
      path.join(secondAdvertDirectory, 'Ext.to.txt'),
    ]));
    await expect(fs.promises.readFile(path.join(sourceDirectory, 'Movie 2026.nfo'), 'utf8')).resolves.toContain('<movie>');
    await expect(fs.promises.readFile(path.join(destinationDirectory, 'Movie (2026).en.srt'), 'utf8')).resolves.toBe('subtitle');
    await expect(fs.promises.stat(firstAdvertDirectory)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(fs.promises.stat(secondAdvertDirectory)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('optionally writes a timestamped log to the common destination folder', async () => {
    const root = await temporaryDirectory();
    const source = path.join(root, 'incoming', 'Episode.mkv');
    const target = path.join(root, 'library', 'Some Show', 'Season 1', 'Episode.mkv');
    await fs.promises.mkdir(path.dirname(source), { recursive: true });
    await fs.promises.writeFile(source, 'video');
    const executed = await executeRenamePlan([{ sourcePath: source, targetPath: target }], path.join(root, 'history'), undefined, { createExternalLog: true });

    expect(executed.operation.externalLogPath).toMatch(new RegExp(`^${path.dirname(target).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}.*media-renamer-`));
    await expect(fs.promises.readFile(executed.operation.externalLogPath!, 'utf8')).resolves.toContain(executed.operation.id);
  });

  it('keeps a successful rename when the optional external log cannot be written', async () => {
    const root = await temporaryDirectory();
    const source = path.join(root, 'incoming', 'Episode.mkv');
    const target = path.join(root, 'library', 'Episode.mkv');
    const invalidLogDirectory = path.join(root, 'not-a-directory');
    await fs.promises.mkdir(path.dirname(source), { recursive: true });
    await fs.promises.writeFile(source, 'video');
    await fs.promises.writeFile(invalidLogDirectory, 'occupied');
    const executed = await executeRenamePlan([{ sourcePath: source, targetPath: target }], path.join(root, 'history'), undefined, { createExternalLog: true, externalLogDirectory: invalidLogDirectory });

    await expect(fs.promises.readFile(target, 'utf8')).resolves.toBe('video');
    expect(executed.operation.externalLogPath).toBeUndefined();
    expect(executed.operation.externalLogWarning).toContain('Could not write');
  });

  it('recovers the latest valid operation from durable history', async () => {
    const root = await temporaryDirectory();
    const history = path.join(root, 'history');
    const source = path.join(root, 'Old.mkv');
    const target = path.join(root, 'New.mkv');
    await fs.promises.writeFile(source, 'video');
    const executed = await executeRenamePlan([{ sourcePath: source, targetPath: target }], history);
    await fs.promises.writeFile(path.join(history, 'zzzz-corrupt.json'), '{not json');
    const recovered = await readLatestRenameOperation(history);
    expect(recovered?.operation.id).toBe(executed.operation.id);
    expect(recovered?.logPath).toBe(executed.logPath);
  });

  it('rejects the full plan before moving anything when a target exists', async () => {
    const root = await temporaryDirectory();
    const first = path.join(root, 'one.mkv');
    const second = path.join(root, 'two.mkv');
    const occupied = path.join(root, 'occupied.mkv');
    await Promise.all([fs.promises.writeFile(first, 'one'), fs.promises.writeFile(second, 'two'), fs.promises.writeFile(occupied, 'occupied')]);
    await expect(executeRenamePlan([
      { sourcePath: first, targetPath: path.join(root, 'renamed.mkv') },
      { sourcePath: second, targetPath: occupied },
    ], path.join(root, 'history'))).rejects.toThrow(/preflight failed/i);
    await expect(fs.promises.readFile(first, 'utf8')).resolves.toBe('one');
  });

  it('increments a colliding video and all of its companions together', async () => {
    const root = await temporaryDirectory();
    const target = path.join(root, 'Show - S01E01.mkv');
    await fs.promises.writeFile(target, 'occupied');
    const [group] = await resolveRenameCollisions([{ items: [
      { sourcePath: path.join(root, 'old.mkv'), targetPath: target },
      { sourcePath: path.join(root, 'old.en.srt'), targetPath: path.join(root, 'Show - S01E01.en.srt') },
    ] }]);
    expect(group.items.map((item) => path.basename(item.targetPath))).toEqual(['Show - S01E01 (2).mkv', 'Show - S01E01 (2).en.srt']);
  });

  it('keeps the first duplicate episode name and increments later duplicates', async () => {
    const root = await temporaryDirectory();
    const firstSource = path.join(root, 'first.mkv');
    const secondSource = path.join(root, 'second.mkv');
    const thirdSource = path.join(root, 'third.mkv');
    await Promise.all([firstSource, secondSource, thirdSource].map((source) => fs.promises.writeFile(source, 'video')));
    const target = path.join(root, 'VisionQuest (2026) - S01E02 - Theseus.mkv');
    const groups = await resolveRenameCollisions([firstSource, secondSource, thirdSource].map((sourcePath) => ({ items: [{ sourcePath, targetPath: target }] })));
    expect(groups.map((group) => path.basename(group.items[0].targetPath))).toEqual([
      'VisionQuest (2026) - S01E02 - Theseus.mkv',
      'VisionQuest (2026) - S01E02 - Theseus (2).mkv',
      'VisionQuest (2026) - S01E02 - Theseus (3).mkv',
    ]);
  });

  it('keeps a reserved long filename within the filesystem limit after incrementing it', async () => {
    const root = await temporaryDirectory();
    const filename = `${'a'.repeat(245)}.mkv`;
    const target = path.join(root, filename);
    await fs.promises.writeFile(target, 'occupied');
    const [group] = await resolveRenameCollisions([{ items: [
      { sourcePath: path.join(root, 'source.mkv'), targetPath: target },
    ] }]);

    expect(new TextEncoder().encode(filename).length).toBe(249);
    expect(new TextEncoder().encode(path.basename(group.items[0].targetPath)).length).toBeLessThanOrEqual(255);
    expect(path.basename(group.items[0].targetPath)).toMatch(/ \(2\)\.mkv$/);
  });
});
