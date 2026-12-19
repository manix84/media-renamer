import { describe, expect, it } from 'vitest';
import { automaticMetadataBoolean } from './index';
import { resolveExtensionBadges, resolveExtensionDestination, resolveExtensionMediaSettings, resolveExtensionMetadataBooleanFields, resolveExtensionWarnings, type ExtensionMediaContext, type InstalledExtension } from './index';

it('applies opt-in size thresholds strictly below the configured decimal MB value', () => {
  const field = { key: 'sort-approved', defaultBelowMb: 250 };
  const enabled = { 'auto-below-mb.sort-approved': 'on' };
  expect(automaticMetadataBoolean(field, {}, 1)).toBe(false);
  expect(automaticMetadataBoolean(field, enabled, undefined)).toBe(false);
  expect(automaticMetadataBoolean(field, enabled, 249_999_999)).toBe(true);
  expect(automaticMetadataBoolean(field, enabled, 250_000_000)).toBe(false);
  expect(automaticMetadataBoolean(field, { ...enabled, 'below-mb.sort-approved': '600' }, 550_000_000)).toBe(true);
  expect(automaticMetadataBoolean(field, { ...enabled, 'below-mb.sort-approved': '0' }, 0)).toBe(false);
});

const animeExtension: InstalledExtension = {
  apiVersion: 1,
  id: 'media-renamer.anime',
  name: 'Anime libraries',
  version: '1.0.0',
  description: 'Routes Japanese animation into separate libraries.',
  settings: [
    { key: 'showBaseFolder', type: 'directory', label: 'Anime shows folder', description: 'Anime shows', pickerKind: 'TV' },
    { key: 'movieBaseFolder', type: 'directory', label: 'Anime movies folder', description: 'Anime movies', pickerKind: 'Movie' },
  ],
  match: { genreIds: [16] },
  anyOf: [{ originalLanguages: ['ja'] }, { originCountries: ['JP'] }],
  badges: [{ label: 'Anime' }],
  destinations: {
    show: { settingKey: 'showBaseFolder', label: 'Anime show' },
    movie: { settingKey: 'movieBaseFolder', label: 'Anime movie' },
  },
  mediaSettingsTabs: [
    { id: 'anime-shows', label: 'Anime Shows', mediaKind: 'show', note: 'Anime shows', baseFolderSettingKey: 'showBaseFolder', folderTemplateSettingKey: 'showFolderTemplate', fileTemplateSettingKey: 'episodeTemplate' },
    { id: 'anime-movies', label: 'Anime Movies', mediaKind: 'movie', note: 'Anime movies', baseFolderSettingKey: 'movieBaseFolder', folderTemplateSettingKey: 'movieFolderTemplate', fileTemplateSettingKey: 'movieTemplate' },
  ],
  source: 'development',
  canUninstall: false,
};
const extensions = [animeExtension];
const enabled = { [animeExtension.id]: { enabled: true, settings: { showBaseFolder: '/Anime Shows', movieBaseFolder: '/Anime Movies' } } };

describe('extension destination runtime', () => {
  it('routes Japanese animated shows and movies to their separate roots', () => {
    expect(resolveExtensionDestination({ kind: 'show', id: '1', name: 'Anime', genreIds: [16], originalLanguage: 'ja' }, enabled, extensions)?.baseFolder).toBe('/Anime Shows');
    expect(resolveExtensionDestination({ kind: 'movie', id: '2', name: 'Anime Movie', genreIds: [16], originCountries: ['JP'] }, enabled, extensions)?.baseFolder).toBe('/Anime Movies');
  });

  it('recognizes Million Arthur from normalized metadata', () => {
    const context: ExtensionMediaContext = { kind: 'show', id: '83451', name: 'Million Arthur', genreIds: [10759, 16, 10765], originalLanguage: 'ja', originCountries: ['JP'] };
    expect(resolveExtensionDestination(context, enabled, extensions)).toEqual({ baseFolder: '/Anime Shows', extensionId: animeExtension.id, label: 'Anime show' });
    expect(resolveExtensionBadges(context, enabled, extensions)).toEqual([{ extensionId: animeExtension.id, label: 'Anime', tone: 'info' }]);
  });

  it('does not treat all animation or all Japanese media as anime', () => {
    expect(resolveExtensionDestination({ kind: 'movie', id: '3', name: 'Western animation', genreIds: [16], originalLanguage: 'en' }, enabled, extensions)).toBeUndefined();
    expect(resolveExtensionDestination({ kind: 'movie', id: '4', name: 'Japanese live action', genreIds: [18], originalLanguage: 'ja' }, enabled, extensions)).toBeUndefined();
  });

  it('does nothing while disabled or its destination is unset', () => {
    const context = { kind: 'show' as const, id: '1', name: 'Anime', genreIds: [16], originalLanguage: 'ja' };
    expect(resolveExtensionDestination(context, { [animeExtension.id]: { enabled: false, settings: { showBaseFolder: '/Anime' } } }, extensions)).toBeUndefined();
    expect(resolveExtensionDestination(context, { [animeExtension.id]: { enabled: true, settings: {} } }, extensions)).toBeUndefined();
    expect(resolveExtensionBadges(context, { [animeExtension.id]: { enabled: false, settings: {} } }, extensions)).toEqual([]);
    expect(resolveExtensionBadges(context, { [animeExtension.id]: { enabled: true, settings: {} } }, extensions)).toEqual([{ extensionId: animeExtension.id, label: 'Anime', tone: 'info' }]);
  });

  it('matches normalized technical metadata and returns host-rendered warnings', () => {
    const qualityExtension: InstalledExtension = {
      ...animeExtension,
      id: 'example.quality',
      match: { mediaKinds: ['movie'], resolutions: ['2160p'], flags: ['AI Upscale'], audioLanguages: ['eng'] },
      anyOf: undefined,
      badges: [{ label: 'Upscale', tone: 'warning' }],
      warnings: [{ message: 'Review this AI-upscaled source before moving it.', tone: 'warning' }],
    };
    const qualityPreferences = { [qualityExtension.id]: { enabled: true, settings: {} } };
    const context: ExtensionMediaContext = { kind: 'movie', id: '1', name: 'Example', resolution: '2160P', flags: ['AI Upscale'], audioLanguages: ['English', 'eng'] };
    expect(resolveExtensionBadges(context, qualityPreferences, [qualityExtension])).toEqual([{ extensionId: qualityExtension.id, label: 'Upscale', tone: 'warning' }]);
    expect(resolveExtensionWarnings(context, qualityPreferences, [qualityExtension])).toEqual([{ extensionId: qualityExtension.id, message: 'Review this AI-upscaled source before moving it.', tone: 'warning' }]);
    expect(resolveExtensionWarnings({ ...context, kind: 'show' }, qualityPreferences, [qualityExtension])).toEqual([]);
  });

  it('returns boolean metadata fields only for enabled matching extensions', () => {
    const extension: InstalledExtension = {
      ...animeExtension,
      id: 'example.sort-approved',
      match: { mediaKinds: ['show', 'movie'] },
      anyOf: undefined,
      metadataBooleanFields: [{ key: 'sort-approved', label: 'Sort approved', description: 'Bypass the sorter size limit.', filenameToken: '[SORT-APPROVED]' }],
    };
    const context: ExtensionMediaContext = { kind: 'show', id: '1', name: 'Example' };
    expect(resolveExtensionMetadataBooleanFields(context, { [extension.id]: { enabled: true, settings: {} } }, [extension])).toEqual([{
      id: 'example.sort-approved.sort-approved', extensionId: extension.id, key: 'sort-approved', label: 'Sort approved', description: 'Bypass the sorter size limit.', filenameToken: '[SORT-APPROVED]',
    }]);
    expect(resolveExtensionMetadataBooleanFields(context, { [extension.id]: { enabled: false, settings: {} } }, [extension])).toEqual([]);
  });

  it('returns only explicitly customized media settings so the host can inherit the rest', () => {
    const context: ExtensionMediaContext = { kind: 'show', id: '1', name: 'Anime', genreIds: [16], originalLanguage: 'ja' };
    expect(resolveExtensionMediaSettings(context, enabled, extensions)).toEqual({ extensionId: animeExtension.id, tabId: 'anime-shows', mediaKind: 'show', baseFolder: '/Anime Shows', folderTemplate: undefined, fileTemplate: undefined });
    expect(resolveExtensionMediaSettings({ ...context, kind: 'movie' }, enabled, extensions)).toEqual({ extensionId: animeExtension.id, tabId: 'anime-movies', mediaKind: 'movie', baseFolder: '/Anime Movies', folderTemplate: undefined, fileTemplate: undefined });
    const customized = { [animeExtension.id]: { enabled: true, settings: { showFolderTemplate: '{{show.name}}/{{seasonFolder}}', episodeTemplate: '{{show.name}} - {{episode.range}}' } } };
    expect(resolveExtensionMediaSettings(context, customized, extensions)).toMatchObject({ folderTemplate: '{{show.name}}/{{seasonFolder}}', fileTemplate: '{{show.name}} - {{episode.range}}' });
  });

  it('uses extension template defaults until the user customizes them', () => {
    const extension = {
      ...animeExtension,
      mediaSettingsTabs: [{ ...animeExtension.mediaSettingsTabs![0], defaultFolderTemplate: '{{show.name}}/{{seasonFolder}}', defaultFileTemplate: '{{show.name}} - {{episode.range}} - {{title}}' }],
    };
    const context: ExtensionMediaContext = { kind: 'show', id: '1', name: 'Anime', genreIds: [16], originalLanguage: 'ja' };
    expect(resolveExtensionMediaSettings(context, enabled, [extension])).toMatchObject({ folderTemplate: '{{show.name}}/{{seasonFolder}}', fileTemplate: '{{show.name}} - {{episode.range}} - {{title}}' });
    const customized = { [animeExtension.id]: { enabled: true, settings: { episodeTemplate: '{{show.name}} - {{episode.range}}' } } };
    expect(resolveExtensionMediaSettings(context, customized, [extension])?.fileTemplate).toBe('{{show.name}} - {{episode.range}}');
  });

  it('ignores incompatible extension API versions', () => {
    expect(resolveExtensionDestination({ kind: 'show', id: '1', name: 'Example', genreIds: [16], originalLanguage: 'ja' }, enabled, [{ ...animeExtension, apiVersion: 2 } as unknown as InstalledExtension])).toBeUndefined();
  });
});
