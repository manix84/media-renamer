import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { normalizePreferences, readPreferences, writePreferences } from './preferences';

const temporaryDirectories: string[] = [];
afterEach(async () => Promise.all(temporaryDirectories.splice(0).map((directory) => fs.promises.rm(directory, { recursive: true, force: true }))));

describe('persistent preferences', () => {
  it('keeps the duplicate-file action and rejects unknown values', () => {
    expect(normalizePreferences({ duplicateFileAction: 'delete' })).toEqual({ duplicateFileAction: 'delete' });
    expect(normalizePreferences({ duplicateFileAction: 'overwrite' })).toEqual({});
  });
  it('round-trips folders, templates, and preference controls', async () => {
    const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'media-renamer-preferences-'));
    temporaryDirectories.push(root);
    const filePath = path.join(root, 'preferences.json');
    const preferences = { tvBaseFolder: '/Media/TV', showFolderTemplate: '{{show.name}}/{{seasonFolder}}', releaseAliasText: 'videoCodec = AVC => H.264', extensions: { 'media-renamer.anime': { enabled: true, settings: { showBaseFolder: '/Media/Anime Shows', movieBaseFolder: '/Media/Anime Movies' } } }, savedLibraryRoots: [{ id: 'shows:/Media/TV', kind: 'shows' as const, name: 'TV', path: '/Media/TV', updatedAt: 3456 }], savedBatchQueues: [{ id: 'queue-1', name: 'Weekly imports', mediaType: 'shows' as const, paths: ['/Downloads/a.mkv'], updatedAt: 4567 }], savedEpisodeTemplates: [{ id: 'template-1', name: 'Plex compact', mediaKind: 'shows' as const, template: '{{show.name}} - {{episode.range}}', updatedAt: 5678 }], savedMatchDecisions: [{ showId: 'tvdb:11', filenameKey: 'episode 03', episodeIds: ['episode-3'], updatedAt: 1234 }], showRules: [{ showId: 'tvdb:11', titleMatching: false, confidenceThreshold: 91, updatedAt: 2345 }], matchConfidenceThreshold: 76, clearSourceJunk: true, removeEmptySourceParents: true, autoClearCompletedBatch: true, completionChime: true, completionNotification: true, completionReport: false, completionReportAutoClose: false, confirmBeforeRename: false, showRenameProgressModal: false, autoScrollRenameProgress: true, createExternalRenameLog: true, developerMode: true, exportNfo: true, exportPlexArtwork: true, renameLogFolder: '/Media/Logs', fileViewMode: 'compact' as const, languagePreference: 'fr' as const, themePreference: 'dark' as const, themePalette: 'ocean' as const, titleMatching: false, showMetadataAgent: 'tvdb-aired' as const, showMetadataAgentDefaultVersion: 2 };
    await writePreferences(filePath, preferences);
    await expect(readPreferences(filePath)).resolves.toEqual(preferences);
  });

  it('ignores unknown and invalid values', () => {
    expect(normalizePreferences({ tvBaseFolder: '/Media/TV', unknown: 'value', matchConfidenceThreshold: 12, removeEmptySourceParents: 'yes', savedMatchDecisions: [{ showId: '', filenameKey: '03', episodeIds: [], updatedAt: 'yesterday' }] })).toEqual({ tvBaseFolder: '/Media/TV', savedMatchDecisions: [] });
  });

  it('persists only supported show metadata agents', () => {
    expect(normalizePreferences({ showMetadataAgent: 'tmdb-aired' })).toEqual({ showMetadataAgent: 'tmdb-aired' });
    expect(normalizePreferences({ showMetadataAgent: 'tvdb-aired' })).toEqual({ showMetadataAgent: 'tvdb-aired' });
    expect(normalizePreferences({ showMetadataAgent: 'unknown' })).toEqual({});
  });

  it('preserves blank favourite names for automatic display labels', () => {
    expect(normalizePreferences({ savedEpisodeTemplates: [{ id: 'template-1', name: '   ', template: '{{show.name}} - {{episode.range}}', updatedAt: 1234 }] }).savedEpisodeTemplates).toEqual([
      { id: 'template-1', name: '', mediaKind: 'shows', template: '{{show.name}} - {{episode.range}}', updatedAt: 1234 },
    ]);
  });

  it('repairs repeated default favourites and keeps distinct custom templates', () => {
    const show = { id: 'default-shows-template', name: '', mediaKind: 'shows', template: '{{show.name}}', updatedAt: 0 };
    const movie = { id: 'default-movies-template', name: '', mediaKind: 'shows', template: '{{movie.name}}', updatedAt: 0 };
    const custom = { ...show, id: 'custom', name: 'My format', updatedAt: 10 };
    const distinct = { ...custom, id: 'distinct', template: '{{show.name}} - {{episode.range}}' };
    const saved = normalizePreferences({ savedEpisodeTemplates: [...Array.from({ length: 60 }, () => [show, movie]).flat(), custom, distinct] });
    expect(saved.savedEpisodeTemplates).toEqual([{ ...movie, mediaKind: 'movies' }, custom, distinct]);
    expect(normalizePreferences(saved)).toEqual(saved);
  });

  it('keeps metadata exports disabled unless explicitly enabled', () => {
    const preferences = normalizePreferences({});
    expect(preferences.exportNfo).toBeUndefined();
    expect(preferences.exportPlexArtwork).toBeUndefined();
  });

  it('persists the multi-episode name compaction flag', () => {
    expect(normalizePreferences({ compactMultiEpisodeNames: false })).toEqual({ compactMultiEpisodeNames: false });
  });

  it('sanitizes extension IDs, setting keys, and values', () => {
    expect(normalizePreferences({ extensions: {
      'media-renamer.anime': { enabled: true, settings: { showBaseFolder: '/Anime', invalid_value: 12 }, grantedCapabilities: ['network.metadata', 'network.metadata', 'bad capability', 42] },
      'bad id': { enabled: true, settings: {} },
    } }).extensions).toEqual({ 'media-renamer.anime': { enabled: true, settings: { showBaseFolder: '/Anime' }, grantedCapabilities: ['network.metadata'] } });
  });

  it('recovers from a malformed settings file', async () => {
    const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'media-renamer-preferences-'));
    temporaryDirectories.push(root);
    const filePath = path.join(root, 'preferences.json');
    await fs.promises.writeFile(filePath, '{broken');
    await expect(readPreferences(filePath)).resolves.toEqual({});
  });
});
