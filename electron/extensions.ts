import fs from 'node:fs';
import path from 'node:path';

const MANIFEST_NAME = 'media-renamer-extension.json';
const MAX_PACKAGE_FILES = 200;
const MAX_PACKAGE_BYTES = 10 * 1024 * 1024;
const EXTENSION_WORKSPACE_README = `# Media Renamer extensions

This is your personal extensions folder. Media Renamer keeps it separate from the application so upgrades do not remove your packages.

## Install an extension

The easiest option is **Preferences > Extensions > Install extension**, then choose the extension folder containing \`media-renamer-extension.json\`.

You can also copy a complete extension folder here and restart Media Renamer. Each extension needs its own folder and a \`media-renamer-extension.json\` manifest.

## Make your own

The \`extension-starter\` folder contains a safe declarative example. Copy that folder, rename \`media-renamer-extension.json.example\` to \`media-renamer-extension.json\`, then edit its name, ID, description, and matching rules.

Extensions are disabled until you enable them in **Preferences > Extensions**.
`;
const EXTENSION_STARTER_MANIFEST = `${JSON.stringify({
  apiVersion: 1,
  id: 'example.my-extension',
  name: 'My extension',
  version: '1.0.0',
  description: 'Describe what this extension identifies or routes.',
  settings: [],
  match: { genres: undefined, mediaKinds: ['show'] },
  badges: [{ label: 'My extension', tone: 'info' }],
}, (_key, value) => value === undefined ? undefined : value, 2)}\n`;

export type ExtensionSource = 'installed' | 'preinstalled' | 'development';
interface ExtensionMatchClause {
  mediaKinds?: Array<'show' | 'movie'>;
  genreIds?: number[];
  originalLanguages?: string[];
  originCountries?: string[];
  resolutions?: string[];
  sources?: string[];
  videoCodecs?: string[];
  audioCodecs?: string[];
  channels?: string[];
  audioLanguages?: string[];
  flags?: string[];
  releaseGroups?: string[];
  editions?: string[];
}
export interface InstalledExtensionManifest {
  apiVersion: 1;
  id: string;
  name: string;
  version: string;
  description: string;
  icon?: string;
  settings: Array<
    { key: string; type: 'directory'; label: string; description: string; pickerKind: 'TV' | 'Movie' }
    | { key: string; type: 'text' | 'secret'; label: string; description: string; placeholder?: string }
  >;
  match: ExtensionMatchClause;
  anyOf?: ExtensionMatchClause[];
  badges?: Array<{ label: string; tone?: 'neutral' | 'info' | 'success' | 'warning' | 'danger' }>;
  warnings?: Array<{ message: string; tone: 'info' | 'warning' | 'danger' }>;
  metadataBooleanFields?: Array<{ key: string; label: string; description: string; filenameToken: string; defaultBelowMb?: number }>;
  capabilities?: Array<{ id: 'network.metadata' | 'home-assistant.statistics'; reason: string; origins?: string[] }>;
  metadataAdapters?: Array<{
    id: string;
    label: string;
    capability: 'network.metadata';
    transport: 'graphql-json';
    origin: string;
    endpointPath: string;
    operations: Array<{
      id: string;
      label: string;
      kind: 'search' | 'details' | 'cross-reference';
      mediaKinds: Array<'show' | 'movie'>;
      query: string;
      inputs: Array<{ name: string; type: 'string'; required: boolean; maximumLength: number }>;
    }>;
  }>;
  statisticsAdapters?: Array<{ id: string; label: string; capability: 'home-assistant.statistics'; transport: 'home-assistant-rest'; urlSettingKey: string; tokenSettingKey: string; entityPrefix: string }>;
  destinations?: Partial<Record<'show' | 'movie', { settingKey: string; label: string }>>;
  mediaSettingsTabs?: Array<{ id: string; label: string; mediaKind: 'show' | 'movie'; note: string; baseFolderSettingKey: string; folderTemplateSettingKey: string; fileTemplateSettingKey: string; defaultFolderTemplate?: string; defaultFileTemplate?: string }>;
  source: ExtensionSource;
  canUninstall: boolean;
}

function shortText(value: unknown, name: string, maximum = 500): string {
  if (typeof value !== 'string' || !value.trim() || value.length > maximum) throw new Error(`Extension ${name} is invalid.`);
  return value.trim();
}

function stringList(value: unknown, pattern: RegExp, maximum: number): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > maximum || value.some((entry) => typeof entry !== 'string' || !pattern.test(entry))) throw new Error('Extension matching rule is invalid.');
  return [...new Set(value as string[])];
}

function matchClause(value: unknown): InstalledExtensionManifest['match'] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Extension match rule is required.');
  const source = value as Record<string, unknown>;
  const genreIds = source.genreIds === undefined ? undefined : Array.isArray(source.genreIds) && source.genreIds.length <= 50 && source.genreIds.every((id) => Number.isInteger(id) && Number(id) > 0) ? [...new Set(source.genreIds as number[])] : null;
  if (genreIds === null) throw new Error('Extension genre rule is invalid.');
  const result = {
    ...(stringList(source.mediaKinds, /^(show|movie)$/, 2)?.length ? { mediaKinds: stringList(source.mediaKinds, /^(show|movie)$/, 2) as Array<'show' | 'movie'> } : {}),
    ...(genreIds?.length ? { genreIds } : {}),
    ...(stringList(source.originalLanguages, /^[a-z]{2,3}$/i, 50)?.length ? { originalLanguages: stringList(source.originalLanguages, /^[a-z]{2,3}$/i, 50) } : {}),
    ...(stringList(source.originCountries, /^[a-z]{2}$/i, 50)?.length ? { originCountries: stringList(source.originCountries, /^[a-z]{2}$/i, 50) } : {}),
    ...(stringList(source.resolutions, /^[\w .+-]{1,40}$/, 50)?.length ? { resolutions: stringList(source.resolutions, /^[\w .+-]{1,40}$/, 50) } : {}),
    ...(stringList(source.sources, /^[\w .+-]{1,40}$/, 50)?.length ? { sources: stringList(source.sources, /^[\w .+-]{1,40}$/, 50) } : {}),
    ...(stringList(source.videoCodecs, /^[\w .+-]{1,40}$/, 50)?.length ? { videoCodecs: stringList(source.videoCodecs, /^[\w .+-]{1,40}$/, 50) } : {}),
    ...(stringList(source.audioCodecs, /^[\w .+-]{1,40}$/, 50)?.length ? { audioCodecs: stringList(source.audioCodecs, /^[\w .+-]{1,40}$/, 50) } : {}),
    ...(stringList(source.channels, /^[\w .+-]{1,40}$/, 50)?.length ? { channels: stringList(source.channels, /^[\w .+-]{1,40}$/, 50) } : {}),
    ...(stringList(source.audioLanguages, /^[\w .+-]{1,80}$/, 50)?.length ? { audioLanguages: stringList(source.audioLanguages, /^[\w .+-]{1,80}$/, 50) } : {}),
    ...(stringList(source.flags, /^[\w .+:'()-]{1,80}$/, 50)?.length ? { flags: stringList(source.flags, /^[\w .+:'()-]{1,80}$/, 50) } : {}),
    ...(stringList(source.releaseGroups, /^[\w .+-]{1,80}$/, 50)?.length ? { releaseGroups: stringList(source.releaseGroups, /^[\w .+-]{1,80}$/, 50) } : {}),
    ...(stringList(source.editions, /^[\w .+:'()-]{1,100}$/, 50)?.length ? { editions: stringList(source.editions, /^[\w .+:'()-]{1,100}$/, 50) } : {}),
  };
  if (!Object.keys(result).length) throw new Error('Extension match rule must contain at least one condition.');
  return result;
}

function networkOrigin(value: unknown): string {
  if (typeof value !== 'string' || value.length > 500) throw new Error('Extension network origin is invalid.');
  let parsed: URL;
  try { parsed = new URL(value); } catch { throw new Error('Extension network origin is invalid.'); }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.pathname !== '/' || parsed.search || parsed.hash) throw new Error('Extension network origins must be exact HTTPS origins.');
  return parsed.origin;
}

function identifier(value: unknown, name: string): string {
  const result = shortText(value, name, 200);
  if (!/^[a-z0-9][a-z0-9.-]*$/i.test(result)) throw new Error(`Extension ${name} is invalid.`);
  return result;
}

export function normalizeExtensionManifest(value: unknown, source: ExtensionSource): InstalledExtensionManifest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Extension manifest is invalid.');
  const item = value as Record<string, unknown>;
  if (item.apiVersion !== 1) throw new Error('This extension uses an unsupported API version.');
  const id = shortText(item.id, 'ID', 200);
  if (!/^[a-z0-9][a-z0-9.-]*$/i.test(id)) throw new Error('Extension ID is invalid.');
  const settings = Array.isArray(item.settings) ? item.settings.map((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error('Extension setting is invalid.');
    const setting = entry as Record<string, unknown>;
    const key = shortText(setting.key, 'setting key', 200);
    if (!/^[a-z0-9][a-z0-9.-]*$/i.test(key) || !['directory', 'text', 'secret'].includes(String(setting.type))) throw new Error('Extension setting is invalid.');
    const common = { key, label: shortText(setting.label, 'setting label', 200), description: shortText(setting.description, 'setting description') };
    if (setting.type === 'directory') {
      if (setting.pickerKind !== 'TV' && setting.pickerKind !== 'Movie') throw new Error('Extension setting is invalid.');
      return { ...common, type: 'directory' as const, pickerKind: setting.pickerKind as 'TV' | 'Movie' };
    }
    return { ...common, type: setting.type as 'text' | 'secret', ...(setting.placeholder === undefined ? {} : { placeholder: shortText(setting.placeholder, 'setting placeholder', 300) }) };
  }) : [];
  if (settings.length > 50 || new Set(settings.map((setting) => setting.key)).size !== settings.length) throw new Error('Extension settings are invalid.');
  const settingKeys = new Set(settings.map((setting) => setting.key));
  const destinations = item.destinations && typeof item.destinations === 'object' && !Array.isArray(item.destinations)
    ? Object.fromEntries(Object.entries(item.destinations as Record<string, unknown>).flatMap(([kind, value]) => {
      if ((kind !== 'show' && kind !== 'movie') || !value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Extension destination is invalid.');
      const destination = value as Record<string, unknown>;
      const settingKey = shortText(destination.settingKey, 'destination setting key', 200);
      if (!settingKeys.has(settingKey)) throw new Error('Extension destination references an unknown setting.');
      return [[kind, { settingKey, label: shortText(destination.label, 'destination label', 200) }]];
    })) as InstalledExtensionManifest['destinations']
    : undefined;
  const badges = item.badges === undefined ? undefined : Array.isArray(item.badges) && item.badges.length <= 20
    ? item.badges.map((entry) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error('Extension badge is invalid.');
      const badge = entry as Record<string, unknown>;
      if (badge.tone !== undefined && !['neutral', 'info', 'success', 'warning', 'danger'].includes(String(badge.tone))) throw new Error('Extension badge tone is invalid.');
      return { label: shortText(badge.label, 'badge label', 40), ...(badge.tone ? { tone: badge.tone as 'neutral' | 'info' | 'success' | 'warning' | 'danger' } : {}) };
    })
    : (() => { throw new Error('Extension badges are invalid.'); })();
  const warnings = item.warnings === undefined ? undefined : Array.isArray(item.warnings) && item.warnings.length <= 20
    ? item.warnings.map((entry) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error('Extension warning is invalid.');
      const warning = entry as Record<string, unknown>;
      if (!['info', 'warning', 'danger'].includes(String(warning.tone))) throw new Error('Extension warning tone is invalid.');
      return { message: shortText(warning.message, 'warning message', 300), tone: warning.tone as 'info' | 'warning' | 'danger' };
    })
    : (() => { throw new Error('Extension warnings are invalid.'); })();
  const metadataBooleanFields = item.metadataBooleanFields === undefined ? undefined : Array.isArray(item.metadataBooleanFields) && item.metadataBooleanFields.length <= 20
    ? item.metadataBooleanFields.map((entry) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error('Extension metadata boolean field is invalid.');
      const field = entry as Record<string, unknown>;
      const key = identifier(field.key, 'metadata boolean field key');
      const filenameToken = shortText(field.filenameToken, 'metadata boolean filename token', 80);
      if (!/^\[[A-Z0-9][A-Z0-9-]*\]$/.test(filenameToken)) throw new Error('Extension metadata boolean filename token is invalid.');
      const defaultBelowMb = field.defaultBelowMb;
      if (defaultBelowMb !== undefined && (typeof defaultBelowMb !== 'number' || !Number.isFinite(defaultBelowMb) || defaultBelowMb < 0)) throw new Error('Extension size threshold is invalid.');
      return { key, label: shortText(field.label, 'metadata boolean field label', 100), description: shortText(field.description, 'metadata boolean field description', 300), filenameToken, defaultBelowMb };
    })
    : (() => { throw new Error('Extension metadata boolean fields are invalid.'); })();
  if (metadataBooleanFields && new Set(metadataBooleanFields.map((field) => field.key)).size !== metadataBooleanFields.length) throw new Error('Extension metadata boolean field keys must be unique.');
  const capabilities = item.capabilities === undefined ? undefined : Array.isArray(item.capabilities) && item.capabilities.length <= 20
    ? item.capabilities.map((entry) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error('Extension capability is invalid.');
      const capability = entry as Record<string, unknown>;
      if (capability.id === 'network.metadata') {
        if (!Array.isArray(capability.origins) || !capability.origins.length || capability.origins.length > 20) throw new Error('Extension capability is invalid.');
        return { id: 'network.metadata' as const, reason: shortText(capability.reason, 'capability reason', 300), origins: [...new Set(capability.origins.map(networkOrigin))] };
      }
      if (capability.id !== 'home-assistant.statistics' || capability.origins !== undefined) throw new Error('Extension capability is invalid.');
      return { id: 'home-assistant.statistics' as const, reason: shortText(capability.reason, 'capability reason', 300) };
    })
    : (() => { throw new Error('Extension capabilities are invalid.'); })();
  if (capabilities && new Set(capabilities.map((capability) => capability.id)).size !== capabilities.length) throw new Error('Extension capability IDs must be unique.');
  const metadataAdapters: InstalledExtensionManifest['metadataAdapters'] = item.metadataAdapters === undefined ? undefined : Array.isArray(item.metadataAdapters) && item.metadataAdapters.length <= 10
    ? item.metadataAdapters.map((entry) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error('Extension metadata adapter is invalid.');
      const adapter = entry as Record<string, unknown>;
      if (adapter.capability !== 'network.metadata' || adapter.transport !== 'graphql-json') throw new Error('Extension metadata adapter is invalid.');
      const origin = networkOrigin(adapter.origin);
      if (!capabilities?.some((capability) => capability.id === 'network.metadata' && capability.origins.includes(origin))) throw new Error('Extension metadata adapter origin must be declared by its capability.');
      if (typeof adapter.endpointPath !== 'string' || !/^\/(?!\/)[^?#]{0,499}$/.test(adapter.endpointPath)) throw new Error('Extension metadata adapter endpoint is invalid.');
      if (!Array.isArray(adapter.operations) || !adapter.operations.length || adapter.operations.length > 20) throw new Error('Extension metadata adapter operations are invalid.');
      const operations = adapter.operations.map((rawOperation) => {
        if (!rawOperation || typeof rawOperation !== 'object' || Array.isArray(rawOperation)) throw new Error('Extension metadata adapter operation is invalid.');
        const operation = rawOperation as Record<string, unknown>;
        if (!['search', 'details', 'cross-reference'].includes(String(operation.kind))) throw new Error('Extension metadata adapter operation is invalid.');
        const mediaKinds = stringList(operation.mediaKinds, /^(show|movie)$/, 2);
        if (!mediaKinds?.length || typeof operation.query !== 'string' || !operation.query.trim() || operation.query.length > 20_000) throw new Error('Extension metadata adapter operation is invalid.');
        if (!Array.isArray(operation.inputs) || operation.inputs.length > 20) throw new Error('Extension metadata adapter inputs are invalid.');
        const inputs = operation.inputs.map((rawInput) => {
          if (!rawInput || typeof rawInput !== 'object' || Array.isArray(rawInput)) throw new Error('Extension metadata adapter input is invalid.');
          const input = rawInput as Record<string, unknown>;
          const name = identifier(input.name, 'metadata input name');
          if (input.type !== 'string' || typeof input.required !== 'boolean' || !Number.isInteger(input.maximumLength) || Number(input.maximumLength) < 1 || Number(input.maximumLength) > 2_000) throw new Error('Extension metadata adapter input is invalid.');
          return { name, type: 'string' as const, required: input.required, maximumLength: Number(input.maximumLength) };
        });
        if (new Set(inputs.map((input) => input.name)).size !== inputs.length) throw new Error('Extension metadata adapter input names must be unique.');
        return {
          id: identifier(operation.id, 'metadata operation ID'),
          label: shortText(operation.label, 'metadata operation label', 200),
          kind: operation.kind as 'search' | 'details' | 'cross-reference',
          mediaKinds: mediaKinds as Array<'show' | 'movie'>,
          query: operation.query.trim(),
          inputs,
        };
      });
      if (new Set(operations.map((operation) => operation.id)).size !== operations.length) throw new Error('Extension metadata adapter operation IDs must be unique.');
      return {
        id: identifier(adapter.id, 'metadata adapter ID'),
        label: shortText(adapter.label, 'metadata adapter label', 200),
        capability: 'network.metadata' as const,
        transport: 'graphql-json' as const,
        origin,
        endpointPath: adapter.endpointPath,
        operations,
      };
    })
    : (() => { throw new Error('Extension metadata adapters are invalid.'); })();
  if (metadataAdapters && new Set(metadataAdapters.map((adapter) => adapter.id)).size !== metadataAdapters.length) throw new Error('Extension metadata adapter IDs must be unique.');
  const statisticsAdapters: InstalledExtensionManifest['statisticsAdapters'] = item.statisticsAdapters === undefined ? undefined : Array.isArray(item.statisticsAdapters) && item.statisticsAdapters.length <= 10
    ? item.statisticsAdapters.map((entry) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error('Extension statistics adapter is invalid.');
      const adapter = entry as Record<string, unknown>;
      if (adapter.capability !== 'home-assistant.statistics' || adapter.transport !== 'home-assistant-rest'
        || !capabilities?.some((capability) => capability.id === 'home-assistant.statistics')) throw new Error('Extension statistics adapter is invalid.');
      const urlSettingKey = identifier(adapter.urlSettingKey, 'statistics URL setting key');
      const tokenSettingKey = identifier(adapter.tokenSettingKey, 'statistics token setting key');
      if (!settings.some((setting) => setting.key === urlSettingKey && setting.type === 'text')
        || !settings.some((setting) => setting.key === tokenSettingKey && setting.type === 'secret')) throw new Error('Extension statistics adapter references invalid settings.');
      const entityPrefix = shortText(adapter.entityPrefix, 'statistics entity prefix', 100);
      if (!/^[a-z][a-z0-9_]*$/.test(entityPrefix)) throw new Error('Extension statistics entity prefix is invalid.');
      return { id: identifier(adapter.id, 'statistics adapter ID'), label: shortText(adapter.label, 'statistics adapter label', 200), capability: 'home-assistant.statistics' as const, transport: 'home-assistant-rest' as const, urlSettingKey, tokenSettingKey, entityPrefix };
    }) : (() => { throw new Error('Extension statistics adapters are invalid.'); })();
  const anyOf = item.anyOf === undefined ? undefined : Array.isArray(item.anyOf) && item.anyOf.length <= 20 ? item.anyOf.map(matchClause) : (() => { throw new Error('Extension alternative rules are invalid.'); })();
  const mediaSettingsTabs = item.mediaSettingsTabs === undefined ? undefined : Array.isArray(item.mediaSettingsTabs) && item.mediaSettingsTabs.length <= 10
    ? item.mediaSettingsTabs.map((entry) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error('Extension media settings tab is invalid.');
      const tab = entry as Record<string, unknown>;
      const tabId = shortText(tab.id, 'media settings tab ID', 100);
      if (!/^[a-z0-9][a-z0-9-]*$/i.test(tabId) || (tab.mediaKind !== 'show' && tab.mediaKind !== 'movie')) throw new Error('Extension media settings tab is invalid.');
      const baseFolderSettingKey = shortText(tab.baseFolderSettingKey, 'base folder setting key', 200);
      if (!settingKeys.has(baseFolderSettingKey)) throw new Error('Extension media settings tab references an unknown directory setting.');
      return {
        id: tabId,
        label: shortText(tab.label, 'media settings tab label', 100),
        mediaKind: tab.mediaKind as 'show' | 'movie',
        note: shortText(tab.note, 'media settings tab note'),
        baseFolderSettingKey,
        folderTemplateSettingKey: shortText(tab.folderTemplateSettingKey, 'folder template setting key', 200),
        fileTemplateSettingKey: shortText(tab.fileTemplateSettingKey, 'file template setting key', 200),
        ...(tab.defaultFolderTemplate === undefined ? {} : { defaultFolderTemplate: shortText(tab.defaultFolderTemplate, 'default folder template', 5000) }),
        ...(tab.defaultFileTemplate === undefined ? {} : { defaultFileTemplate: shortText(tab.defaultFileTemplate, 'default file template', 5000) }),
      };
    })
    : (() => { throw new Error('Extension media settings tabs are invalid.'); })();
  if (mediaSettingsTabs && new Set(mediaSettingsTabs.map((tab) => tab.id)).size !== mediaSettingsTabs.length) throw new Error('Extension media settings tab IDs must be unique.');
  return {
    apiVersion: 1,
    id,
    name: shortText(item.name, 'name', 200),
    version: shortText(item.version, 'version', 100),
    description: shortText(item.description, 'description'),
    ...(typeof item.icon === 'string' && /^mdi:[a-z0-9-]{1,80}$/.test(item.icon) ? { icon: item.icon } : {}),
    settings,
    match: matchClause(item.match),
    ...(anyOf?.length ? { anyOf } : {}),
    ...(badges?.length ? { badges } : {}),
    ...(warnings?.length ? { warnings } : {}),
    ...(metadataBooleanFields?.length ? { metadataBooleanFields } : {}),
    ...(capabilities?.length ? { capabilities } : {}),
    ...(metadataAdapters?.length ? { metadataAdapters } : {}),
    ...(statisticsAdapters?.length ? { statisticsAdapters } : {}),
    ...(destinations && Object.keys(destinations).length ? { destinations } : {}),
    ...(mediaSettingsTabs?.length ? { mediaSettingsTabs } : {}),
    source,
    canUninstall: source === 'installed',
  };
}

async function readManifest(directory: string, source: ExtensionSource): Promise<InstalledExtensionManifest> {
  const raw = await fs.promises.readFile(path.join(directory, MANIFEST_NAME), 'utf8');
  if (raw.length > 256 * 1024) throw new Error('Extension manifest is too large.');
  return normalizeExtensionManifest(JSON.parse(raw), source);
}

export function inspectExtensionPackage(directory: string): Promise<InstalledExtensionManifest> {
  return readManifest(directory, 'installed');
}

async function packageDirectories(root: string): Promise<string[]> {
  try {
    if ((await fs.promises.stat(path.join(root, MANIFEST_NAME))).isFile()) return [root];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  try {
    const entries = await fs.promises.readdir(root, { withFileTypes: true });
    return entries.filter((entry) => entry.isDirectory() && !entry.isSymbolicLink()).map((entry) => path.join(root, entry.name));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

export async function discoverExtensions(sources: Array<{ directory: string; source: ExtensionSource }>): Promise<InstalledExtensionManifest[]> {
  const extensions = new Map<string, InstalledExtensionManifest>();
  for (const { directory, source } of sources) {
    for (const packageDirectory of await packageDirectories(directory)) {
      try {
        const manifest = await readManifest(packageDirectory, source);
        extensions.set(manifest.id, manifest);
      } catch {
        // Invalid packages are ignored during discovery and remain visible on disk for repair.
      }
    }
  }
  return [...extensions.values()].sort((left, right) => left.name.localeCompare(right.name));
}

export async function ensureExtensionWorkspace(directory: string): Promise<void> {
  const starterDirectory = path.join(directory, 'extension-starter');
  await fs.promises.mkdir(starterDirectory, { recursive: true });
  const files = [
    [path.join(directory, 'README.md'), EXTENSION_WORKSPACE_README],
    [path.join(starterDirectory, `${MANIFEST_NAME}.example`), EXTENSION_STARTER_MANIFEST],
  ] as const;
  await Promise.all(files.map(async ([filePath, content]) => {
    try {
      await fs.promises.writeFile(filePath, content, { flag: 'wx' });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }));
}

async function validatePackageTree(directory: string): Promise<void> {
  let files = 0;
  let bytes = 0;
  const visit = async (current: string): Promise<void> => {
    for (const entry of await fs.promises.readdir(current, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) throw new Error('Extension packages cannot contain symbolic links.');
      const entryPath = path.join(current, entry.name);
      if (entry.isDirectory()) await visit(entryPath);
      else if (entry.isFile()) {
        files += 1;
        bytes += (await fs.promises.stat(entryPath)).size;
        if (files > MAX_PACKAGE_FILES || bytes > MAX_PACKAGE_BYTES) throw new Error('Extension package is too large.');
      }
    }
  };
  await visit(directory);
}

export async function installExtension(sourceDirectory: string, installedRoot: string): Promise<InstalledExtensionManifest> {
  if (!path.isAbsolute(sourceDirectory)) throw new Error('Invalid extension directory.');
  const manifest = await readManifest(sourceDirectory, 'installed');
  await validatePackageTree(sourceDirectory);
  await fs.promises.mkdir(installedRoot, { recursive: true });
  const destination = path.join(installedRoot, manifest.id);
  const temporary = path.join(installedRoot, `.${manifest.id}-${Date.now()}.installing`);
  await fs.promises.cp(sourceDirectory, temporary, { recursive: true, errorOnExist: true });
  await fs.promises.rm(destination, { recursive: true, force: true });
  await fs.promises.rename(temporary, destination);
  return manifest;
}

export async function uninstallExtension(id: string, installedRoot: string): Promise<void> {
  if (!/^[a-z0-9][a-z0-9.-]{0,199}$/i.test(id)) throw new Error('Invalid extension ID.');
  await fs.promises.rm(path.join(installedRoot, id), { recursive: true, force: true });
}
