import { ExtensionIcon } from './extensions/ExtensionIcon';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent as ReactDragEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { basicSetup } from 'codemirror';
import { EditorSelection, EditorState, Prec } from '@codemirror/state';
import { crosshairCursor, Decoration, EditorView, keymap, MatchDecorator, rectangularSelection, ViewPlugin, type DecorationSet } from '@codemirror/view';
import { selectNextOccurrence, selectSelectionMatches } from '@codemirror/search';
import { AlertCircle, BellRing, Bug, Captions, Check, ChevronRight, Clock3, Download, ExternalLink, FileCheck2, FileImage, FilePenLine, FileText, FileVideo, Film, FolderOpen, FolderPlus, FolderTree, Heart, Info, KeyRound, ListChecks, LoaderCircle, Monitor, Moon, RefreshCw, RotateCcw, Search, Settings, ShieldCheck, SlidersHorizontal, Sparkles, Square, SquareTerminal, Sun, Trash2, TriangleAlert, Tv, Upload, Volume2, X } from 'lucide-react';
import { prepareCompletionChime, prepareErrorChime } from './completionChime';
import { COLLISION_INCREMENT_RESERVE_BYTES, DEFAULT_EPISODE_TEMPLATE, DEFAULT_MOVIE_FOLDER_TEMPLATE, DEFAULT_MOVIE_TEMPLATE, DEFAULT_SHOW_FOLDER_TEMPLATE, FILESYSTEM_FILENAME_BYTES, formatEpisode, formatEpisodeFilename, formatMovie, formatMovieFilename, formatMovieFolder, formatShowFolder, movieFolderTemplateError, movieTemplateError, PREVIOUS_DEFAULT_EPISODE_TEMPLATE, PREVIOUS_DEFAULT_MOVIE_FOLDER_TEMPLATE, PREVIOUS_DEFAULT_MOVIE_TEMPLATE, PREVIOUS_EDITION_DEFAULT_MOVIE_TEMPLATE, PREVIOUS_LAYOUT_DEFAULT_EPISODE_TEMPLATE, PREVIOUS_TVDB_DEFAULT_EPISODE_TEMPLATE, showFolderTemplateError, templateError } from './core/formatter';
import { createRenamePlan, destinationDirectoryForSource, filenameProblem, unchangedRenameItemPaths } from './core/renamePlan';
import { applyReleaseOverrides, parseMovieEdition, parseReleaseTags } from './core/releaseTags';
import { parseReleaseAliasText } from './core/releaseAliases';
import { formatSeasonLabel } from './core/seasonLabel';
import { inferShowQuery } from './core/showInference';
import { automaticTvdbFallback, requestedEpisodeSeasons, seasonCompatibleShow } from './core/showSelection';
import { loadShowEpisodesWithFallback } from './core/showEpisodeLoading';
import { inferMovieQuery, inferMovieQueryCandidates } from './core/movieInference';
import { appendMovieVideoSuffix, classifyMovieVideoRoles, movieVideoSuffix } from './core/movieVideoRole';
import { classifyMediaBatch, classifyMediaFile } from './core/mediaClassification';
import { appendFilenameTokens, optionalMetadataNumber, validateMediaMetadata, type MediaMetadataOverride } from './core/metadataEditing';
import { movieMatchConfirmationState, tvMatchConfirmationState } from './core/matchConfirmation';
import { matchReviewExplanation } from './core/matchPresentation';
import { renameFilePhaseLabel, renameFileProgressPresentation, type RenameFileProgressView } from './core/renameProgressPresentation';
import { chooseMovieMatch, confirmSuggestedMovie, manuallySelectMovie, pendingMovieDetectionPaths, type MovieFileMatch } from './core/movieMatching';
import { applySavedMatchDecision, saveMatchDecision, showDecisionId } from './core/savedMatchDecisions';
import { displayEpisodeTitle, episodesForFilename, searchEpisodeReviewCandidates, splitEpisodeReviewCandidates, updateEpisodeReviewSelection } from './core/splitEpisodes';
import { episodeNfo, movieNfo, parentDirectory, plexArtworkAssets, plexMovieArtworkAssets, plexSeasonArtworkAsset, plexShowDirectories, showNfo, siblingPath, type PlexGeneratedAsset } from './core/plexSidecars';
import type { CompanionScan, Episode, ExtensionPreferences, FileMatch, MatchCandidate, MediaTechnicalTags, MovieSearchResult, ProviderCredentialStatus, ProviderStatus, ReleaseTags, RenamePlanIssue, SavedBatchQueue, SavedLibraryRoot, SavedMatchDecision, ShowDetails, ShowMetadataAgent, ShowRule, ShowSearchResult, Source } from './core/types';
import { movieBatchFilterMatches, type MovieBatchFilter } from './core/movieBatch';
import { DebugPanel, type DebugEntry, type DockPosition } from './DebugConsole';
import { SeasonalEffects } from './SeasonalEffects';
import { availablePalettes, isPaletteAvailable, STANDARD_PALETTES } from './seasonalThemes';
import { useTheme, type ThemePalette } from './theme';
import { LANGUAGE_OPTIONS, useI18n, type LanguagePreference } from './i18n';
import { registerDeveloperVersionClick } from './core/developerMode';
import { logoShadowForPixels, type LogoShadow } from './core/logoContrast';
import { episodeTemplateFavouriteName } from './core/episodeTemplateFavourites';
import { DEBUG_DEMO_MOVIE_SAMPLE, DEBUG_DEMO_SHOW_SAMPLE, parseDebugDemo, type DebugDemoItem, type DebugDemoMediaKind } from './core/debugDemo';
import { automaticMetadataBoolean, resolveExtensionBadges, resolveExtensionDestination, resolveExtensionMediaSettings, resolveExtensionMetadataBooleanFields, resolveExtensionWarnings, type ExtensionMediaContext, type InstalledExtension } from './extensions';
import { DEFAULT_SHOW_METADATA_AGENT, resolveShowMetadataAgentPreference, SHOW_METADATA_AGENT_DEFAULT_VERSION } from './core/showMetadataAgentPreference';
import { audioLanguagePresentation } from './core/audioLanguagePresentation';

type WorkProgress = { operation: 'Scanning' | 'Importing' | 'Renaming' | 'Undoing'; completed: number; total: number; groupCompleted?: number; groupTotal?: number; groupIndex?: number; groupsTotal?: number; file?: RenameFileProgressView; batchPhase?: 'preparing' | 'processing' | 'finalising'; updatedAt?: number };
type RenameOperationRecord = { operation: { id: string; status: 'completed' | 'stopped' | 'failed' | 'undone'; failure?: string; items: Array<{ sourcePath: string; targetPath: string }>; removedSourceJunkFiles?: string[]; deletedDuplicateFiles?: string[]; removedSourceDirectories?: string[]; sourceDirectoryCleanupWarnings?: string[]; externalLogPath?: string; externalLogWarning?: string }; logPath: string };
type DebugLevel = 'info' | 'success' | 'warning' | 'error';
type TemplateField = { name: string; description: string; example: string };
type FileViewMode = 'detailed' | 'summary' | 'compact';
type MediaTab = 'shows' | 'movies';
type PreferenceMediaTab = MediaTab | `extension:${string}:${string}`;
type PreferenceSection = 'general' | 'providers' | 'libraries' | 'renaming' | 'extensions' | 'advanced' | 'debugging' | 'about';
type RenameReport = { result: RenameOperationRecord; moved: boolean };
type SavedEpisodeTemplate = { id: string; name: string; mediaKind: MediaTab; template: string; updatedAt: number };
const DEFAULT_TEMPLATE_FAVOURITES: SavedEpisodeTemplate[] = [
  { id: 'default-shows-template', name: '', mediaKind: 'shows', template: DEFAULT_EPISODE_TEMPLATE, updatedAt: 0 },
  { id: 'default-movies-template', name: '', mediaKind: 'movies', template: DEFAULT_MOVIE_TEMPLATE, updatedAt: 0 },
];
type BatchReleaseField = 'edition' | 'resolution' | 'videoCodec' | 'audioCodec' | 'channels' | 'webOrigin' | 'webOriginShort' | 'group' | 'flags';
type BatchReleaseOverrides = Partial<Record<BatchReleaseField, string>>;
type ExtensionPublishState = { status: 'publishing' | 'success' | 'error'; message: string };
type ActiveDebugDemo = { mediaKind: DebugDemoMediaKind; items: DebugDemoItem[]; paths: string[]; stepMilliseconds: number };
type ProviderCredentialName = 'TMDB_ACCESS_TOKEN' | 'TVDB_API_KEY' | 'TVDB_SUBSCRIBER_PIN';

const bundledAsset = (name: string) => `${import.meta.env.BASE_URL}${name}`;

const BATCH_RELEASE_FIELDS: Array<{ key: BatchReleaseField; label: string; placeholder: string }> = [
  { key: 'edition', label: 'Edition', placeholder: 'Optional' },
  { key: 'resolution', label: 'Resolution', placeholder: '1080p' },
  { key: 'videoCodec', label: 'Video codec', placeholder: 'H.264' },
  { key: 'audioCodec', label: 'Audio codec', placeholder: 'AAC' },
  { key: 'channels', label: 'Channels', placeholder: '2.0' },
  { key: 'webOrigin', label: 'Web origin', placeholder: 'Netflix' },
  { key: 'webOriginShort', label: 'Origin shorthand', placeholder: 'NF' },
  { key: 'group', label: 'Release group', placeholder: 'QxR' },
  { key: 'flags', label: 'Flags', placeholder: 'Comma-separated' },
];

function applyBatchReleaseMetadata(tags: ReleaseTags, overrides: BatchReleaseOverrides): ReleaseTags {
  const next = { ...tags };
  for (const field of BATCH_RELEASE_FIELDS) {
    if (!Object.hasOwn(overrides, field.key)) continue;
    const value = overrides[field.key]!.trim();
    if (field.key === 'flags') next.flags = value.split(',').map((flag) => flag.trim()).filter(Boolean);
    else next[field.key] = value || undefined;
  }
  return next;
}

function summarizeBatchValues(values: Array<string | number | undefined>): { common?: string; mixed: boolean } {
  const unique = [...new Set(values.map((value) => value === undefined ? '' : String(value)))];
  return { common: unique.length === 1 ? unique[0] : undefined, mixed: unique.length > 1 };
}

const TEMPLATE_FIELDS: Array<{ label: string; fields: TemplateField[] }> = [
  { label: 'Show', fields: [
    { name: 'show.name', description: 'Series title', example: 'Star Trek: The Next Generation' },
    { name: 'show.year', description: 'Premiere year, when known', example: '1987' },
    { name: 'show.tvdbId', description: 'Canonical TVDB series ID', example: '71470' },
  ] },
  { label: 'Episode', fields: [
    { name: 'episode.range', description: 'Combined season and episode range', example: 'S01E01-E02' },
    { name: 'episodes', description: 'Repeating section for merged episodes', example: '2 items' },
    { name: 'title', description: 'Title inside an episodes section', example: 'Encounter at Farpoint' },
    { name: 'code', description: 'Episode code inside an episodes section', example: 'S01E01' },
    { name: 'season', description: 'Unpadded season number', example: '1' },
    { name: 'seasonPadded', description: 'Two-digit season number', example: '01' },
    { name: 'number', description: 'Unpadded episode number', example: '1' },
    { name: 'numberPadded', description: 'Two-digit episode number', example: '01' },
    { name: 'first', description: 'True for the first repeated episode', example: 'true' },
    { name: 'last', description: 'True for the last repeated episode', example: 'false' },
  ] },
  { label: 'Release', fields: [
    { name: 'technical', description: 'Detected video/audio details plus release tags', example: '1080p WEB-DL H.264 AAC 2.0' },
    { name: 'release.edition', description: 'Episode or movie edition', example: "Director's Cut" },
    { name: 'release.resolution', description: 'Video resolution', example: '1080p' },
    { name: 'release.source', description: 'Release source', example: 'WEB-DL' },
    { name: 'release.videoCodec', description: 'Video codec', example: 'H.264' },
    { name: 'release.audioCodec', description: 'Audio codec', example: 'AAC' },
    { name: 'release.channels', description: 'Audio channel layout', example: '2.0' },
    { name: 'audio.languageNames', description: 'Comma-separated audio language names', example: 'English, Japanese' },
    { name: 'audio.languageCodes3', description: 'Comma-separated ISO 639 three-letter codes', example: 'eng, jpn' },
    { name: 'audio.languageCodes2', description: 'Comma-separated ISO 639 two-letter codes', example: 'en, ja' },
    { name: 'audio.languages', description: 'Repeating audio-language section with name, code3, and code2', example: '2 items' },
    { name: 'release.group', description: 'Release group', example: 'GROUP' },
    { name: 'release.webOrigin', description: 'Full web service name', example: 'Netflix' },
    { name: 'release.webOriginShort', description: 'Web service shorthand', example: 'NF' },
    { name: 'release.flags', description: 'Detected flags', example: 'AI Upscale' },
  ] },
];
const MOVIE_TEMPLATE_FIELDS: Array<{ label: string; fields: TemplateField[] }> = [
  { label: 'Movie', fields: [
    { name: 'movie.name', description: 'Movie title', example: 'Blade Runner: 2049' },
    { name: 'movie.year', description: 'Release year, when known', example: '2017' },
    { name: 'movie.tmdbId', description: 'Canonical TMDB movie ID', example: '335984' },
    { name: 'movie.imdbId', description: 'Canonical IMDb movie ID', example: 'tt1856101' },
    { name: 'movie.collection.name', description: 'TMDB collection title, when present', example: 'Blade Runner Collection' },
    { name: 'movie.collection.tmdbId', description: 'TMDB collection ID', example: '422837' },
    { name: 'release.edition', description: 'Detected Plex edition name', example: "Director's Cut" },
  ] },
  TEMPLATE_FIELDS.find((group) => group.label === 'Release')!,
];
const SHOW_FOLDER_FIELDS: TemplateField[] = [
  { name: 'show.name', description: 'Series title', example: 'Star Trek: The Next Generation' },
  { name: 'show.year', description: 'Premiere year', example: '1987' },
  { name: 'show.tvdbId', description: 'TVDB series ID', example: '71470' },
  { name: 'season', description: 'Unpadded season number', example: '5' },
  { name: 'seasonPadded', description: 'Two-digit season number', example: '05' },
  { name: 'seasonFolder', description: 'Season folder or Specials', example: 'Season 5' },
  { name: 'isSpecial', description: 'True for season zero', example: 'false' },
];
const MOVIE_FOLDER_FIELDS: TemplateField[] = [
  { name: 'movie.name', description: 'Movie title', example: 'Blade Runner: 2049' },
  { name: 'movie.year', description: 'Release year', example: '2017' },
  { name: 'movie.tmdbId', description: 'TMDB movie ID', example: '335984' },
  { name: 'movie.imdbId', description: 'IMDb movie ID', example: 'tt1856101' },
  { name: 'movie.collection.name', description: 'TMDB collection title', example: 'Blade Runner Collection' },
  { name: 'movie.collection.tmdbId', description: 'TMDB collection ID', example: '422837' },
  { name: 'movie.edition', description: 'Detected Plex edition name', example: "Director's Cut" },
];

const SOURCE_GROUPS: Array<{ label: string; sources: Source[] }> = [
  { label: 'Ultra High Quality', sources: ['BluRay', 'BDRip', 'BRRip', 'HD-DVD', 'WEB-DL'] },
  { label: 'High Quality', sources: ['HDTV', 'WEBRip'] },
  { label: 'Standard Quality', sources: ['DVD', 'DVDRip', 'PDTV', 'DSRip'] },
  { label: 'Low Quality', sources: ['TVRip', 'PPVRip', 'VODRip', 'LaserDisc'] },
  { label: 'Poor / Bootleg Quality', sources: ['WP', 'TS', 'CAMRip', 'VHS'] },
];
const SOURCE_QUALITY_LABELS = Object.fromEntries(SOURCE_GROUPS.flatMap((group) => group.sources.map((source) => [source, group.label]))) as Partial<Record<Source, string>>;

function releaseQualityLabel(source: Source, resolution?: string): string | undefined {
  const quality = SOURCE_QUALITY_LABELS[source];
  if (resolution && quality) return `${resolution} · ${quality}`;
  return resolution ?? quality;
}
const SOURCE_LABELS: Record<Source, string> = {
  Unknown: 'Unknown', PDTV: 'PDTV — Pure digital television', HDTV: 'HDTV — High-definition television', 'WEB-DL': 'WEB-DL — Web download', WEBRip: 'WEBRip — Web rip',
  BluRay: 'Blu-ray disc', BDRip: 'BDRip — Blu-ray disc rip', BRRip: 'BRRip — Blu-ray rip', DVD: 'DVD', DVDRip: 'DVDRip — DVD rip', DSRip: 'DSRip — Digital satellite rip', TVRip: 'TVRip — Television rip',
  CAMRip: 'CAMRip — Camera recording', TS: 'TS — Telesync', WP: 'WP — Workprint', PPVRip: 'PPVRip — Pay-per-view rip', VODRip: 'VODRip — Video-on-demand rip',
  'HD-DVD': 'HD-DVD', LaserDisc: 'LaserDisc rip', VHS: 'VHS rip',
};

function TriStateCheckbox({ value, onChange, label }: { value: 'auto' | 'on' | 'off'; onChange: (value: 'auto' | 'on' | 'off') => void; label: string }) {
  const next = value === 'auto' ? 'on' : value === 'on' ? 'off' : 'auto';
  return <button type="button" className={`tri-state-checkbox ${value}`} role="checkbox" aria-checked={value === 'auto' ? 'mixed' : value === 'on'} aria-label={label} title={value === 'auto' ? 'Mixed or detected values — click to set Yes' : value === 'on' ? 'Yes — click to set No' : 'No — click to leave unchanged'} onClick={() => onChange(next)}><span>{value === 'on' ? <Check size={13}/> : value === 'auto' ? '—' : null}</span><em>{value === 'auto' ? 'Unchanged' : value === 'on' ? 'Yes' : 'No'}</em></button>;
}

function errorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
}

function movieResultKey(movie: MovieSearchResult): string {
  return `${movie.mediaType ?? 'movie'}:${movie.id}`;
}

function formatDuration(milliseconds: number): string {
  const seconds = Math.max(0, Math.round(milliseconds / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return remainder ? `${minutes}m ${remainder}s` : `${minutes}m`;
}

function filenameFromPath(filePath: string): string {
  return filePath.split(/[\\/]/).pop() ?? filePath;
}

function isVideoPath(filePath: string): boolean {
  return /\.(?:mkv|mp4|avi|m4v|mov|webm)$/i.test(filePath);
}

function episodeCode(episode: Episode): string {
  return `S${String(episode.season).padStart(2, '0')}E${String(episode.number).padStart(2, '0')}`;
}

function candidateEpisodes(candidate: MatchCandidate): Episode[] {
  return candidate.episodes?.length ? candidate.episodes : [candidate.episode];
}

function candidateKey(candidate: MatchCandidate): string {
  return candidateEpisodes(candidate).map((episode) => episode.id).join('|');
}

function candidateLabel(candidate: MatchCandidate): string {
  const episodes = candidateEpisodes(candidate);
  const first = episodes[0];
  return `${episodeCode(first)}${episodes.slice(1).map((episode) => `-${episode.season === first.season ? `E${String(episode.number).padStart(2, '0')}` : episodeCode(episode)}`).join('')}`;
}

function candidateTitle(candidate: MatchCandidate): string {
  return displayEpisodeTitle(candidate);
}

function joinPath(directory: string, relativePath: string): string {
  if (!relativePath) return directory.replace(/[\\/]+$/, '');
  const separator = directory.includes('\\') && !directory.includes('/') ? '\\' : '/';
  return `${directory.replace(/[\\/]+$/, '')}${separator}${relativePath.replace(/[\\/]+/g, separator)}`;
}

function pathLeaf(value: string): string {
  return value.replace(/[\\/]+$/, '').split(/[\\/]/).at(-1) || value;
}

function fullSizeArtworkUrl(url: string): string {
  return url.replace(/\/t\/p\/(?:w\d+|h\d+|original)\//, '/t/p/original/');
}

const templateTokenMatcher = new MatchDecorator({ regexp: /{{[^{}]*}}/g, decoration: (match) => Decoration.mark({ class: /^{{\s*[#/^]/.test(match[0]) ? 'template-section' : 'template-variable' }) });
const templateHighlighting = ViewPlugin.fromClass(class {
  decorations: DecorationSet;
  constructor(view: EditorView) { this.decorations = templateTokenMatcher.createDeco(view); }
  update(update: { view: EditorView; docChanged: boolean; viewportChanged: boolean }) {
    if (update.docChanged || update.viewportChanged) this.decorations = templateTokenMatcher.createDeco(update.view);
  }
}, { decorations: (value) => value.decorations });

function selectAllClickedWord(event: MouseEvent, view: EditorView): boolean {
  if (event.button !== 0 || event.detail !== 2 || (!event.metaKey && !event.ctrlKey)) return false;
  const position = view.posAtCoords({ x: event.clientX, y: event.clientY });
  if (position === null) return false;
  const word = view.state.wordAt(position);
  if (!word || word.empty) return false;
  const text = view.state.sliceDoc(word.from, word.to);
  const documentText = view.state.doc.toString();
  const ranges = [];
  for (let from = documentText.indexOf(text); from >= 0; from = documentText.indexOf(text, from + text.length)) ranges.push(EditorSelection.range(from, from + text.length));
  if (ranges.length < 2) return false;
  event.preventDefault();
  view.dispatch({ selection: EditorSelection.create(ranges, ranges.findIndex((range) => range.from === word.from)), scrollIntoView: true });
  view.focus();
  return true;
}

function TemplateEditor({ value, onChange, ariaLabel = 'Filename template' }: { value: string; onChange: (value: string) => void; ariaLabel?: string }) {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  useEffect(() => {
    if (!host.current) return;
    const view = new EditorView({ parent: host.current, state: EditorState.create({ doc: value, extensions: [
      basicSetup,
      EditorState.allowMultipleSelections.of(true),
      EditorView.clickAddsSelectionRange.of((event) => event.metaKey || event.ctrlKey),
      rectangularSelection(),
      crosshairCursor({ key: 'Alt' }),
      Prec.high(keymap.of([
        { key: 'Mod-d', run: selectNextOccurrence, preventDefault: true },
        { key: 'Mod-Shift-l', run: selectSelectionMatches, preventDefault: true },
      ])),
      EditorView.domEventHandlers({ mousedown: selectAllClickedWord }),
      EditorView.contentAttributes.of({ 'aria-label': ariaLabel, spellcheck: 'false' }),
      EditorView.lineWrapping,
      templateHighlighting,
      EditorView.updateListener.of((update) => { if (update.docChanged) onChangeRef.current(update.state.doc.toString()); }),
    ] }) });
    editor.current = view;
    return () => { editor.current = null; view.destroy(); };
  }, []);
  useEffect(() => {
    const view = editor.current;
    if (!view || view.state.doc.toString() === value) return;
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value } });
  }, [value]);
  return <><div className="template-editor" ref={host}/><small className="template-multiselect-hint">Multi-edit: Cmd/Ctrl+D next · Cmd/Ctrl+Shift+L all · Alt/Option-click or drag for additional cursors</small></>;
}

function ReferenceVariables({ fields }: { fields: Array<{ label: string; fields: TemplateField[] }> }) {
  return <>
    <div className="syntax-legend">
      <div><code>{'{{field}}'}</code><span>Insert a value</span></div>
      <div><code>{'{{#field}}…{{/field}}'}</code><span>Show when present, or repeat a list</span></div>
      <div><code>{'{{^field}}…{{/field}}'}</code><span>Show when empty or false</span></div>
    </div>
    {fields.map((group) => <section className="variable-group" key={group.label}>
      <h4>{group.label}</h4>
      <div className="variable-list">{group.fields.map((field) => <div className="variable-row" key={field.name}>
        <code>{`{{${field.name}}}`}</code><span>{field.description}</span><samp>{field.example}</samp>
      </div>)}</div>
    </section>)}
  </>;
}

function TemplateReferencePanel({ tab, onClose }: { tab: MediaTab; onClose: () => void }) {
  const shows = tab === 'shows';
  const filenameFields = shows ? TEMPLATE_FIELDS : MOVIE_TEMPLATE_FIELDS;
  const folderFields = shows ? SHOW_FOLDER_FIELDS : MOVIE_FOLDER_FIELDS;
  return <aside className="template-reference-popout" aria-label={`${shows ? 'Shows' : 'Movies'} template reference`}>
    <div className="template-reference-heading"><div><p className="eyebrow">{shows ? 'SHOWS' : 'MOVIES'}</p><h2>Template reference</h2></div><button className="icon-button" aria-label="Close template reference" onClick={onClose}><X size={18}/></button></div>
    <div className="template-reference-content">
      <section className="reference-scope"><h3>Destination folder</h3><p>Available in the {shows ? 'show' : 'movie'} folder pattern.</p><ReferenceVariables fields={[{ label: 'Folder fields', fields: folderFields }]}/></section>
      <section className="reference-scope"><h3>{shows ? 'Episode' : 'Movie'} filename</h3><p>Available in the filename template.</p><ReferenceVariables fields={filenameFields}/></section>
    </div>
  </aside>;
}

function SmoothProgress({ value, max, className = '', label, indeterminate = false, active = false }: { value: number; max: number; className?: string; label?: string; indeterminate?: boolean; active?: boolean }) {
  const boundedMax = Math.max(1, max);
  const boundedValue = Math.max(0, Math.min(value, boundedMax));
  return <div className={`smooth-progress ${indeterminate ? 'indeterminate' : ''} ${active ? 'active-progress' : ''} ${className}`.trim()} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={indeterminate ? undefined : Math.min(value, max)} aria-valuetext={indeterminate ? 'Processing' : undefined}>
    <span style={{ width: `${(boundedValue / boundedMax) * 100}%` }}/>
  </div>;
}

const logoShadowCache = new Map<string, Promise<LogoShadow>>();

function inspectLogoShadow(src: string, theme: 'light' | 'dark'): Promise<LogoShadow> {
  const key = `${theme}:${src}`;
  const cached = logoShadowCache.get(key);
  if (cached) return cached;
  const result = window.mediaRenamer?.loadArtwork
    ? window.mediaRenamer.loadArtwork(src).then((dataUrl) => new Promise<LogoShadow>((resolve) => {
      const image = new Image();
      image.onload = () => {
        if (!image.naturalWidth || !image.naturalHeight) return resolve('none');
        const scale = Math.min(1, 160 / Math.max(image.naturalWidth, image.naturalHeight));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        const context = canvas.getContext('2d', { willReadFrequently: true });
        if (!context) return resolve('none');
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        resolve(logoShadowForPixels(context.getImageData(0, 0, canvas.width, canvas.height).data, theme === 'light' ? .92 : .015));
      };
      image.onerror = () => resolve('none');
      image.src = dataUrl;
    })).catch(() => 'none' as const)
    : Promise.resolve('none' as const);
  logoShadowCache.set(key, result);
  return result;
}

function ContrastAwareLogo({ src, className, alt, title, theme }: { src: string; className: string; alt: string; title?: string; theme: 'light' | 'dark' }) {
  const [shadow, setShadow] = useState<LogoShadow>('none');

  useEffect(() => {
    let active = true;
    setShadow('none');
    void inspectLogoShadow(src, theme).then((result) => { if (active) setShadow(result); });
    return () => { active = false; };
  }, [src, theme]);

  return <img className={`${className} logo-shadow-${shadow}`} src={src} alt={alt} title={title}/>;
}

const PRESENCE_EXIT_MS = 280;
const PRESENCE_HANDOFF_MS = 140;
const GROUP_PROGRESS_COMPLETION_HOLD_MS = 350;

const WEBSITE_SCREENSHOT_PATHS = [
  '/Demo/Severance.S02E01.2160p.WEB-DL.DDP5.1.H.265-DEMO.mkv',
  '/Demo/severance 2x02 hdr x265.mkv',
  '/Demo/Severance - Chikhai Bardo.mkv',
];
const WEBSITE_SCREENSHOT_EPISODES: Episode[] = [
  { id: 'demo-s01e01', season: 1, number: 1, title: 'Good News About Hell' },
  { id: 'demo-s01e02', season: 1, number: 2, title: 'Half Loop' },
  { id: 'demo-s01e03', season: 1, number: 3, title: 'In Perpetuity' },
  { id: 'demo-s01e04', season: 1, number: 4, title: 'The You You Are' },
  { id: 'demo-s01e05', season: 1, number: 5, title: 'The Grim Barbarity of Optics and Design' },
  { id: 'demo-s01e06', season: 1, number: 6, title: 'Hide and Seek' },
  { id: 'demo-s01e07', season: 1, number: 7, title: 'Defiant Jazz' },
  { id: 'demo-s01e08', season: 1, number: 8, title: "What's for Dinner?" },
  { id: 'demo-s01e09', season: 1, number: 9, title: 'The We We Are' },
  { id: 'demo-s02e01', season: 2, number: 1, title: 'Hello, Ms. Cobel' },
  { id: 'demo-s02e02', season: 2, number: 2, title: 'Goodbye, Mrs. Selvig' },
  { id: 'demo-s02e03', season: 2, number: 3, title: 'Who Is Alive?' },
  { id: 'demo-s02e04', season: 2, number: 4, title: "Woe's Hollow" },
  { id: 'demo-s02e05', season: 2, number: 5, title: "Trojan's Horse" },
  { id: 'demo-s02e06', season: 2, number: 6, title: 'Attila' },
  { id: 'demo-s02e07', season: 2, number: 7, title: 'Chikhai Bardo' },
  { id: 'demo-s02e08', season: 2, number: 8, title: 'Sweet Vitriol' },
  { id: 'demo-s02e09', season: 2, number: 9, title: 'The After Hours' },
  { id: 'demo-s02e10', season: 2, number: 10, title: 'Cold Harbor' },
];
const WEBSITE_SCREENSHOT_SHOW: ShowDetails = {
  id: 'demo-severance',
  name: 'Severance',
  year: 2022,
  overview: 'Development-only sample metadata used to create the website screenshots.',
  posterUrl: 'https://image.tmdb.org/t/p/w500/pPHpeI2X1qEd1CS1SeyrdhZ4qnT.jpg',
  logoUrl: 'https://image.tmdb.org/t/p/w500/yyS1tALk7t3YdTNMOvR5gsnXINA.png',
  lightBackgroundLogoUrl: 'https://image.tmdb.org/t/p/w500/ygo4s437axWFO04ksOX0kAexi2n.png',
  backgroundUrl: 'https://image.tmdb.org/t/p/original/ixgFmf1X59PUZam2qbAfskx2gQr.jpg',
  seasons: [
    { number: 1, name: 'Season 1', episodeCount: 9 },
    { number: 2, name: 'Season 2', episodeCount: 10 },
  ],
};

function AnimatedPresence({ show, className = '', children }: { show: boolean; className?: string; children: ReactNode }) {
  const [mounted, setMounted] = useState(show);
  const [visible, setVisible] = useState(show);
  const retainedChildren = useRef(children);
  if (show) retainedChildren.current = children;

  useEffect(() => {
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (show) {
      setMounted(true);
      setVisible(true);
      return;
    }
    if (!mounted) return;
    const handoff = reducedMotion ? 0 : PRESENCE_HANDOFF_MS;
    const hideTimeout = window.setTimeout(() => setVisible(false), handoff);
    const unmountTimeout = window.setTimeout(() => setMounted(false), handoff + (reducedMotion ? 0 : PRESENCE_EXIT_MS));
    return () => {
      window.clearTimeout(hideTimeout);
      window.clearTimeout(unmountTimeout);
    };
  }, [mounted, show]);

  if (!mounted) return null;
  return <div className={`animated-presence ${visible ? 'present' : 'leaving'} ${className}`.trim()} aria-hidden={!visible}>
    <div className="animated-presence-inner">{retainedChildren.current}</div>
  </div>;
}

export default function App() {
  const { preference, resolvedTheme, palette, setPreference, setPalette } = useTheme();
  const { language, preference: languagePreference, setPreference: setLanguagePreference, t } = useI18n();
  const [showMetadataAgent, setShowMetadataAgent] = useState<ShowMetadataAgent>(DEFAULT_SHOW_METADATA_AGENT);
  const [paths, setPaths] = useState<string[]>([]);
  const [titleMatching, setTitleMatching] = useState(true);
  const [compactMultiEpisodeNames, setCompactMultiEpisodeNames] = useState(true);
  const [duplicateFileAction, setDuplicateFileAction] = useState<'rename' | 'delete' | 'hash'>('rename');
  const [matchConfidenceThreshold, setMatchConfidenceThreshold] = useState(() => {
    const saved = Number(localStorage.getItem('media-renamer-match-confidence-threshold'));
    return Number.isFinite(saved) && saved >= 50 && saved <= 100 ? Math.round(saved) : 80;
  });
  const [sourceOverride, setSourceOverride] = useState<Source | 'auto'>('auto');
  const [batchReleaseOverrides, setBatchReleaseOverrides] = useState<BatchReleaseOverrides>({});
  const [releaseAliasText, setReleaseAliasText] = useState('');
  const [savedMatchDecisions, setSavedMatchDecisions] = useState<SavedMatchDecision[]>([]);
  const [savedLibraryRoots, setSavedLibraryRoots] = useState<SavedLibraryRoot[]>([]);
  const [savedBatchQueues, setSavedBatchQueues] = useState<SavedBatchQueue[]>([]);
  const [savedEpisodeTemplates, setSavedEpisodeTemplates] = useState<SavedEpisodeTemplate[]>(DEFAULT_TEMPLATE_FAVOURITES);
  const [templateRenameTarget, setTemplateRenameTarget] = useState<SavedEpisodeTemplate>();
  const [templateRenameDraft, setTemplateRenameDraft] = useState('');
  const [extensionPreferences, setExtensionPreferences] = useState<ExtensionPreferences>({});
  const [installedExtensions, setInstalledExtensions] = useState<InstalledExtension[]>([]);
  const [extensionOperation, setExtensionOperation] = useState(false);
  const [extensionSecretStatuses, setExtensionSecretStatuses] = useState<Record<string, { available: boolean; saved: boolean }>>({});
  const [extensionSecretDrafts, setExtensionSecretDrafts] = useState<Record<string, string>>({});
  const [extensionPublishStates, setExtensionPublishStates] = useState<Record<string, ExtensionPublishState>>({});
  const extensionPublishTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const [showRules, setShowRules] = useState<ShowRule[]>([]);
  const [aiUpscaleOverride, setAiUpscaleOverride] = useState<'auto' | 'on' | 'off'>('auto');
  const [moveFiles, setMoveFiles] = useState(true);
  const [removeEmptySourceParents, setRemoveEmptySourceParents] = useState(() => localStorage.getItem('media-renamer-remove-empty-source-parents') === 'true');
  const [autoClearCompletedBatch, setAutoClearCompletedBatch] = useState(false);
  const [completionChime, setCompletionChime] = useState(false);
  const [completionNotification, setCompletionNotification] = useState(false);
  const [completionReport, setCompletionReport] = useState(true);
  const [completionReportAutoClose, setCompletionReportAutoClose] = useState(true);
  const [confirmBeforeRename, setConfirmBeforeRename] = useState(true);
  const [showRenameProgressModal, setShowRenameProgressModal] = useState(true);
  const [autoScrollRenameProgress, setAutoScrollRenameProgress] = useState(false);
  const [clearSourceJunk, setClearSourceJunk] = useState(false);
  const [createExternalRenameLog, setCreateExternalRenameLog] = useState(false);
  const [exportNfo, setExportNfo] = useState(false);
  const [exportPlexArtwork, setExportPlexArtwork] = useState(false);
  const [renameLogFolder, setRenameLogFolder] = useState('');
  const [batchRenameCompleted, setBatchRenameCompleted] = useState(false);
  const [activeMediaTab, setActiveMediaTab] = useState<MediaTab>('shows');
  const [preferencesOpen, setPreferencesOpen] = useState(false);
  const [providerCredentialStatus, setProviderCredentialStatus] = useState<ProviderCredentialStatus>();
  const [workerUrlDraft, setWorkerUrlDraft] = useState('');
  const [workerKeyDraft, setWorkerKeyDraft] = useState('');
  const [workerConfigBusy, setWorkerConfigBusy] = useState(false);
  const [providerCredentialDrafts, setProviderCredentialDrafts] = useState<Partial<Record<ProviderCredentialName, string>>>({});
  const [providerCredentialMessage, setProviderCredentialMessage] = useState<{ status: 'success' | 'error'; message: string }>();
  const [settingsTransferMessage, setSettingsTransferMessage] = useState<{ status: 'success' | 'error'; message: string }>();
  const [appVersion, setAppVersion] = useState(__APP_VERSION__);
  const [developerMode, setDeveloperMode] = useState(false);
  const [developerVersionClicks, setDeveloperVersionClicks] = useState(0);
  const [developerUnlockMessage, setDeveloperUnlockMessage] = useState<string>();
  const [debugTestResult, setDebugTestResult] = useState<{ status: 'success' | 'warning' | 'error'; message: string }>();
  const [seasonalDate, setSeasonalDate] = useState(() => new Date());
  const [preferenceMediaTab, setPreferenceMediaTab] = useState<PreferenceMediaTab>('shows');
  const [preferenceSection, setPreferenceSection] = useState<PreferenceSection>('general');
  const [templateReferenceOpen, setTemplateReferenceOpen] = useState(false);
  const [batchMetadataOpen, setBatchMetadataOpen] = useState(false);
  const [posterPreview, setPosterPreview] = useState<{ url: string; name: string; year?: number; kind: 'poster' | 'clearart' }>();
  const [posterZoomed, setPosterZoomed] = useState(false);
  const [posterCanZoom, setPosterCanZoom] = useState(false);
  const [refreshConfirmation, setRefreshConfirmation] = useState(false);
  const [clearConfirmation, setClearConfirmation] = useState(false);
  const [confirmAllOpen, setConfirmAllOpen] = useState(false);
  const [confirmAllResult, setConfirmAllResult] = useState<{ confirmed: number; remaining: Array<{ path: string; reason: string }> }>();
  const [renameConfirmationOpen, setRenameConfirmationOpen] = useState(false);
  const [undoConfirmationOpen, setUndoConfirmationOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [failedRenameGroupIndex, setFailedRenameGroupIndex] = useState<number>();
  const [undoing, setUndoing] = useState(false);
  const [lastRename, setLastRename] = useState<RenameOperationRecord>();
  const [renameReport, setRenameReport] = useState<RenameReport>();
  const [renameReportCountdown, setRenameReportCountdown] = useState<number>();
  const [fileViewMode, setFileViewMode] = useState<FileViewMode>(() => {
    const saved = localStorage.getItem('media-renamer-file-view-mode');
    return saved === 'detailed' || saved === 'compact' ? saved : 'summary';
  });
  const [tvBaseFolder, setTvBaseFolder] = useState(() => localStorage.getItem('media-renamer-tv-base-folder') ?? '');
  const [showFolderTemplate, setShowFolderTemplate] = useState(() => localStorage.getItem('media-renamer-show-folder-template') ?? DEFAULT_SHOW_FOLDER_TEMPLATE);
  const [movieBaseFolder, setMovieBaseFolder] = useState(() => localStorage.getItem('media-renamer-movie-base-folder') ?? '');
  const [movieFolderTemplate, setMovieFolderTemplate] = useState(() => {
    const saved = localStorage.getItem('media-renamer-movie-folder-template');
    return !saved || saved === PREVIOUS_DEFAULT_MOVIE_FOLDER_TEMPLATE ? DEFAULT_MOVIE_FOLDER_TEMPLATE : saved;
  });
  const [movieTemplate, setMovieTemplate] = useState(() => {
    const saved = localStorage.getItem('media-renamer-movie-template');
    return !saved || saved === PREVIOUS_DEFAULT_MOVIE_TEMPLATE || saved === PREVIOUS_EDITION_DEFAULT_MOVIE_TEMPLATE ? DEFAULT_MOVIE_TEMPLATE : saved;
  });
  const [episodeTemplate, setEpisodeTemplate] = useState(() => {
    const saved = localStorage.getItem('media-renamer-episode-template');
    return !saved || saved === PREVIOUS_DEFAULT_EPISODE_TEMPLATE || saved === PREVIOUS_TVDB_DEFAULT_EPISODE_TEMPLATE || saved === PREVIOUS_LAYOUT_DEFAULT_EPISODE_TEMPLATE ? DEFAULT_EPISODE_TEMPLATE : saved;
  });
  const [preferencesHydrated, setPreferencesHydrated] = useState(false);
  const [provider, setProvider] = useState<ProviderStatus>();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<ShowSearchResult[]>([]);
  const [activeSearchResult, setActiveSearchResult] = useState(-1);
  const [searching, setSearching] = useState(false);
  const [show, setShow] = useState<ShowDetails>();
  const [activeShowMetadataAgent, setActiveShowMetadataAgent] = useState<ShowMetadataAgent>(showMetadataAgent);
  const [movieMatches, setMovieMatches] = useState<Record<string, MovieFileMatch>>({});
  const [forcedMoviePaths, setForcedMoviePaths] = useState<Set<string>>(() => new Set());
  const [movieBatchFilter, setMovieBatchFilter] = useState<MovieBatchFilter>('all');
  const [movieDetectionAttempt, setMovieDetectionAttempt] = useState(0);
  const [movieReviewPath, setMovieReviewPath] = useState<string>();
  const [movieReviewQuery, setMovieReviewQuery] = useState('');
  const [movieReviewResults, setMovieReviewResults] = useState<MovieSearchResult[]>([]);
  const [movieReviewSelection, setMovieReviewSelection] = useState<string>();
  const [movieReviewSearching, setMovieReviewSearching] = useState(false);
  const [movieReviewLoading, setMovieReviewLoading] = useState(false);
  const [movieReviewError, setMovieReviewError] = useState<string>();
  const [metadataOverrides, setMetadataOverrides] = useState<Record<string, MediaMetadataOverride>>({});
  const [editingMetadataPath, setEditingMetadataPath] = useState<string>();
  const [metadataDraft, setMetadataDraft] = useState<MediaMetadataOverride>();
  const [filenameOverrides, setFilenameOverrides] = useState<Record<string, string>>({});
  const [editingFilenamePath, setEditingFilenamePath] = useState<string>();
  const [filenameDraft, setFilenameDraft] = useState('');
  const [filenameDraftError, setFilenameDraftError] = useState<string>();
  const [episodes, setEpisodes] = useState<Episode[]>([]);
  const [matches, setMatches] = useState<FileMatch[]>([]);
  const [matchOverrides, setMatchOverrides] = useState<Record<string, MatchCandidate>>({});
  const [confirmedPaths, setConfirmedPaths] = useState<Set<string>>(() => new Set());
  const [heldConfirmationPaths, setHeldConfirmationPaths] = useState<Set<string>>(() => new Set());
  const [reviewingPath, setReviewingPath] = useState<string>();
  const [reviewSearch, setReviewSearch] = useState('');
  const [reviewCandidate, setReviewCandidate] = useState<MatchCandidate>();
  const [reviewSelectionAnchor, setReviewSelectionAnchor] = useState<string>();
  const [pinnedPreviewPath, setPinnedPreviewPath] = useState<string>();
  const [linkedSelection, setLinkedSelection] = useState<{ episodeIds: string[]; paths: string[]; source: 'episode' | 'file'; sourceId: string }>();
  const [selectedMoviePath, setSelectedMoviePath] = useState<string>();
  const [episodeArtwork, setEpisodeArtwork] = useState<{ url: string; dataUrl?: string; failed?: boolean }>();
  const [removingPaths, setRemovingPaths] = useState<Set<string>>(() => new Set());
  const [fileDropActive, setFileDropActive] = useState(false);
  const [technicalTags, setTechnicalTags] = useState<Record<string, MediaTechnicalTags>>({});
  const [companionScan, setCompanionScan] = useState<CompanionScan>({ byVideo: {}, ambiguous: [] });
  const [probeStates, setProbeStates] = useState<Record<string, 'loading' | 'complete' | 'error'>>({});
  const [work, setWork] = useState<WorkProgress>();
  const [debugDemoKind, setDebugDemoKind] = useState<DebugDemoMediaKind>('shows');
  const [debugDemoText, setDebugDemoText] = useState(DEBUG_DEMO_SHOW_SAMPLE);
  const [debugDemoStepMilliseconds, setDebugDemoStepMilliseconds] = useState(500);
  const [activeDebugDemo, setActiveDebugDemo] = useState<ActiveDebugDemo>();
  const [groupProgressVisible, setGroupProgressVisible] = useState(false);
  const [renameStartedAt, setRenameStartedAt] = useState<number>();
  const [renameClock, setRenameClock] = useState(0);
  const [renameControl, setRenameControl] = useState<'stop' | 'undo'>();
  const [filesystemIssues, setFilesystemIssues] = useState<RenamePlanIssue[]>([]);
  const [resolvedTargets, setResolvedTargets] = useState<Record<string, string>>({});
  const [checkingPlan, setCheckingPlan] = useState(false);
  const [preflightError, setPreflightError] = useState<string>();
  const [preflightAttempt, setPreflightAttempt] = useState(0);
  const [loadingEpisodes, setLoadingEpisodes] = useState(false);
  const [error, setError] = useState<string>();
  const [debugDocked, setDebugDocked] = useState(() => localStorage.getItem('media-renamer-debug-docked') === 'true');
  const [debugEntries, setDebugEntries] = useState<DebugEntry[]>([]);
  const [dockPosition, setDockPosition] = useState<DockPosition>(() => {
    const saved = localStorage.getItem('media-renamer-debug-dock-position');
    return saved === 'left' || saved === 'right' ? saved : 'bottom';
  });
  const [dockSizes, setDockSizes] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('media-renamer-debug-dock-sizes') ?? 'null') as Partial<Record<DockPosition, unknown>> | null;
      const restoredSize = (value: unknown, fallback: number, maximum: number) => typeof value === 'number' && Number.isFinite(value) ? Math.max(170, Math.min(maximum, value)) : fallback;
      const sideMaximum = Math.max(170, window.innerWidth - 560);
      const bottomMaximum = Math.max(170, window.innerHeight - 300);
      return {
        left: restoredSize(saved?.left, Math.min(420, sideMaximum), sideMaximum),
        right: restoredSize(saved?.right, Math.min(420, sideMaximum), sideMaximum),
        bottom: restoredSize(saved?.bottom, Math.min(270, bottomMaximum), bottomMaximum),
      };
    } catch { return { left: 420, right: 420, bottom: 270 }; }
  });
  const websiteScreenshotMode = import.meta.env.DEV && new URLSearchParams(window.location.search).get('demo') === 'website';
  const debugDemoStopRequested = useRef(false);
  const searchSequence = useRef(0);
  const seasonSequence = useRef(0);
  const movieBatchSequence = useRef(0);
  const movieReviewSequence = useRef(0);
  const autoSelectResult = useRef(false);
  const searchInput = useRef<HTMLInputElement>(null);
  const searchResultButtons = useRef<Array<HTMLButtonElement | null>>([]);
  const posterPreviewDialog = useRef<HTMLElement>(null);
  const posterPreviewImage = useRef<HTMLImageElement>(null);
  const probedPaths = useRef(new Set<string>());

  useEffect(() => {
    if (!websiteScreenshotMode) return;
    const screenshotTheme = new URLSearchParams(window.location.search).get('theme');
    if (screenshotTheme === 'light' || screenshotTheme === 'dark') setPreference(screenshotTheme);
    setPaths(WEBSITE_SCREENSHOT_PATHS);
    setQuery('Severance');
    setShow(WEBSITE_SCREENSHOT_SHOW);
    setEpisodes(WEBSITE_SCREENSHOT_EPISODES);
    setActiveShowMetadataAgent('tmdb-aired');
    setTechnicalTags(Object.fromEntries(WEBSITE_SCREENSHOT_PATHS.map((path) => [path, {
      resolution: '2160p',
      videoCodec: 'H.265',
      audioCodec: 'E-AC-3',
      channels: '5.1',
    }])));
  }, [setPreference, websiteScreenshotMode]);
  const probeRuns = useRef<Record<string, number>>({});
  const reportedSavedDecisionConflicts = useRef(new Set<string>());
  const matchRowElements = useRef(new Map<string, HTMLElement>());
  const episodeElements = useRef(new Map<string, HTMLElement>());
  const removalTimers = useRef<Record<string, number>>({});
  const recoveredRename = useRef(false);
  const renameProgressRef = useRef<WorkProgress | undefined>(undefined);
  const fileDropDepth = useRef(0);
  const extensionMediaTabs = installedExtensions.flatMap((extension) => extensionPreferences[extension.id]?.enabled
    ? (extension.mediaSettingsTabs ?? []).map((tab) => ({ extension, tab, preferenceKey: `extension:${extension.id}:${tab.id}` as PreferenceMediaTab }))
    : []);
  const selectedExtensionMediaTab = extensionMediaTabs.find((item) => item.preferenceKey === preferenceMediaTab);

  useEffect(() => () => {
    for (const timer of Object.values(extensionPublishTimers.current)) clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (preferenceMediaTab.startsWith('extension:') && !selectedExtensionMediaTab) setPreferenceMediaTab('shows');
  }, [preferenceMediaTab, selectedExtensionMediaTab]);

  useEffect(() => {
    if (activeSearchResult < 0) return;
    searchResultButtons.current[activeSearchResult]?.scrollIntoView({ block: 'nearest' });
  }, [activeSearchResult]);

  useEffect(() => {
    if (!linkedSelection) return;
    const clearSelection = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest('.episode, .episode-detail, .file-content')) return;
      setLinkedSelection(undefined);
    };
    const expiry = window.setTimeout(() => setLinkedSelection(undefined), 40_000);
    document.addEventListener('pointerdown', clearSelection);
    return () => {
      window.clearTimeout(expiry);
      document.removeEventListener('pointerdown', clearSelection);
    };
  }, [linkedSelection]);

  const enterFileDropTarget = (event: ReactDragEvent<HTMLElement>) => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    fileDropDepth.current += 1;
    setFileDropActive(true);
  };

  const leaveFileDropTarget = (event: ReactDragEvent<HTMLElement>) => {
    fileDropDepth.current = Math.max(0, fileDropDepth.current - 1);
    if (fileDropDepth.current === 0) setFileDropActive(false);
  };

  const dropFilesOnPanel = (event: ReactDragEvent<HTMLElement>) => {
    event.preventDefault();
    fileDropDepth.current = 0;
    setFileDropActive(false);
    if (event.dataTransfer.files.length) void addDroppedItems(event.dataTransfer.files);
  };

  const dropFilesOnRenameReport = (event: ReactDragEvent<HTMLElement>) => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    event.stopPropagation();
    setRenameReport(undefined);
    if (event.dataTransfer.files.length) void addDroppedItems(event.dataTransfer.files);
  };

  const addDebug = useCallback((level: DebugLevel, message: string, detail?: string) => {
    window.mediaRenamer?.appendDebug({ level, message, detail });
  }, []);

  const refreshExtensions = useCallback(async () => {
    try {
      setInstalledExtensions(await window.mediaRenamer?.listExtensions() ?? []);
    } catch (reason) {
      addDebug('warning', 'Could not load extensions', errorMessage(reason));
    }
  }, [addDebug]);

  const refreshProviderCredentials = useCallback(async () => {
    try {
      const status = await window.mediaRenamer?.providerCredentialStatus();
      if (status) {
        setProviderCredentialStatus(status);
        setWorkerUrlDraft((current) => current || status.workerUrl || '');
        setProvider({ configured: status.tmdbConfigured, tvdbConfigured: status.tvdbConfigured });
      }
    } catch (reason) {
      addDebug('warning', 'Could not inspect provider credentials', errorMessage(reason));
    }
  }, [addDebug]);

  async function saveMetadataWorker() {
    if (workerConfigBusy || !workerUrlDraft.trim() || !workerKeyDraft.trim() || !window.mediaRenamer) return;
    setWorkerConfigBusy(true);
    try {
      await window.mediaRenamer.setMetadataWorker(workerUrlDraft.trim(), workerKeyDraft.trim());
      setWorkerKeyDraft('');
      setProviderCredentialMessage({ status: 'success', message: 'Private metadata Worker verified and saved securely.' });
      await refreshProviderCredentials();
    } catch (reason) {
      setProviderCredentialMessage({ status: 'error', message: errorMessage(reason) });
    } finally { setWorkerConfigBusy(false); }
  }

  async function removeMetadataWorker() {
    if (workerConfigBusy || !window.mediaRenamer) return;
    setWorkerConfigBusy(true);
    try {
      await window.mediaRenamer.removeMetadataWorker();
      setWorkerUrlDraft('');
      setWorkerKeyDraft('');
      setProviderCredentialMessage({ status: 'success', message: 'Saved Worker configuration removed. Existing local credentials are unchanged.' });
      await refreshProviderCredentials();
    } catch (reason) {
      setProviderCredentialMessage({ status: 'error', message: errorMessage(reason) });
    } finally { setWorkerConfigBusy(false); }
  }

  async function saveProviderCredential(name: ProviderCredentialName, label: string) {
    const value = providerCredentialDrafts[name]?.trim();
    if (!value) return;
    try {
      await window.mediaRenamer?.setProviderCredential(name, value);
      setProviderCredentialDrafts((current) => ({ ...current, [name]: '' }));
      setProviderCredentialMessage({ status: 'success', message: `${label} saved securely.` });
      await refreshProviderCredentials();
    } catch (reason) {
      setProviderCredentialMessage({ status: 'error', message: errorMessage(reason) });
    }
  }

  async function removeProviderCredential(name: ProviderCredentialName, label: string) {
    try {
      await window.mediaRenamer?.deleteProviderCredential(name);
      setProviderCredentialMessage({ status: 'success', message: `${label} removed.` });
      await refreshProviderCredentials();
    } catch (reason) {
      setProviderCredentialMessage({ status: 'error', message: errorMessage(reason) });
    }
  }

  async function exportAllSettings() {
    setSettingsTransferMessage(undefined);
    try {
      const filePath = await window.mediaRenamer?.exportPreferences();
      if (filePath) setSettingsTransferMessage({ status: 'success', message: `Settings exported to ${filePath}` });
    } catch (reason) {
      setSettingsTransferMessage({ status: 'error', message: errorMessage(reason) });
    }
  }

  async function importAllSettings() {
    setSettingsTransferMessage(undefined);
    try {
      const result = await window.mediaRenamer?.importPreferences();
      if (result) window.location.reload();
    } catch (reason) {
      setSettingsTransferMessage({ status: 'error', message: errorMessage(reason) });
    }
  }

  useEffect(() => {
    void refreshExtensions();
  }, [refreshExtensions]);

  useEffect(() => {
    void refreshProviderCredentials();
  }, [refreshProviderCredentials]);

  useEffect(() => {
    let active = true;
    const secrets = installedExtensions.flatMap((extension) => extension.settings.filter((setting) => setting.type === 'secret').map((setting) => ({ extensionId: extension.id, key: setting.key })));
    void Promise.all(secrets.map(async ({ extensionId, key }) => [`${extensionId}:${key}`, await window.mediaRenamer?.extensionSecretStatus(extensionId, key)] as const)).then((entries) => {
      const statuses: Record<string, { available: boolean; saved: boolean }> = {};
      for (const [key, status] of entries) if (status) statuses[key] = status;
      if (active) setExtensionSecretStatuses(statuses);
    }).catch((reason) => addDebug('warning', 'Could not inspect extension credentials', errorMessage(reason)));
    return () => { active = false; };
  }, [addDebug, installedExtensions]);

  const inspectMedia = useCallback(async (targets: string[]) => {
    if (!window.mediaRenamer?.probeMedia || !targets.length) return;
    const jobs = targets.map((path) => {
      probedPaths.current.add(path);
      const run = (probeRuns.current[path] ?? 0) + 1;
      probeRuns.current[path] = run;
      return { path, run };
    });
    setProbeStates((current) => ({ ...current, ...Object.fromEntries(targets.map((path) => [path, 'loading' as const])) }));
    addDebug('info', `Inspecting ${targets.length} media file${targets.length === 1 ? '' : 's'}`, 'Reading embedded video and audio stream metadata with ffprobe.');
    let cursor = 0;

    const inspectNext = async () => {
      while (true) {
        const job = jobs[cursor++];
        if (!job) return;
        const filename = filenameFromPath(job.path);
        const size = await window.mediaRenamer?.mediaSize?.(job.path).catch(() => undefined);
        if (probeRuns.current[job.path] !== job.run) continue;
        setTechnicalTags((current) => ({ ...current, [job.path]: { ...current[job.path], sizeBytes: size } }));
        try {
          const detected = await window.mediaRenamer!.probeMedia(job.path);
          if (probeRuns.current[job.path] !== job.run) continue;
          setTechnicalTags((current) => ({ ...current, [job.path]: { ...detected, sizeBytes: size } }));
          setProbeStates((current) => ({ ...current, [job.path]: 'complete' }));
          const summary = [detected.resolution, detected.videoCodec, detected.audioCodec, detected.channels, detected.audioLanguages?.map((language) => language.name).join(', '), detected.durationSeconds ? formatDuration(detected.durationSeconds * 1000) : undefined].filter(Boolean).join(' · ');
          addDebug('success', `Inspected ${filename}`, summary || 'No video or audio streams were detected.');
        } catch (reason) {
          if (probeRuns.current[job.path] !== job.run) continue;
          const message = errorMessage(reason);
          setProbeStates((current) => ({ ...current, [job.path]: 'error' }));
          addDebug('warning', `Could not inspect ${filename}`, `${message} Filename-derived release tags will be used.`);
        }
      }
    };

    await Promise.all(Array.from({ length: Math.min(3, jobs.length) }, () => inspectNext()));
  }, [addDebug]);

  const automaticMatchesByPath = useMemo(() => new Map(matches.map((item) => [item.path, item])), [matches]);
  const showMatchDecisionId = show ? showDecisionId(show) : undefined;
  const activeShowRule = showMatchDecisionId ? showRules.find((rule) => rule.showId === showMatchDecisionId) : undefined;
  const effectiveTitleMatching = activeShowRule?.titleMatching ?? titleMatching;
  const effectiveConfidenceThreshold = activeShowRule?.confidenceThreshold ?? matchConfidenceThreshold;
  const savedDecisionResults = useMemo<Array<{ match: FileMatch; conflict?: string }>>(() => showMatchDecisionId
    ? matches.map((item) => applySavedMatchDecision(item, episodes, savedMatchDecisions, showMatchDecisionId))
    : matches.map((match) => ({ match })), [episodes, matches, savedMatchDecisions, showMatchDecisionId]);
  const matchesByPath = useMemo(() => new Map(savedDecisionResults.map(({ match: item }) => [item.path, matchOverrides[item.path] ? { ...item, match: matchOverrides[item.path], status: 'confident' as const } : item])), [matchOverrides, savedDecisionResults]);
  useEffect(() => {
    for (const result of savedDecisionResults) {
      if (!result.conflict) continue;
      const key = `${showMatchDecisionId}:${result.match.path}:${result.conflict}`;
      if (reportedSavedDecisionConflicts.current.has(key)) continue;
      reportedSavedDecisionConflicts.current.add(key);
      addDebug('warning', `Saved match needs review for ${result.match.filename}`, result.conflict);
    }
  }, [addDebug, savedDecisionResults, showMatchDecisionId]);
  const attachedFileCountByEpisode = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of matchesByPath.values()) {
      if (!item.match) continue;
      for (const episode of candidateEpisodes(item.match)) counts.set(episode.id, (counts.get(episode.id) ?? 0) + 1);
    }
    return counts;
  }, [matchesByPath]);
  const confirmablePaths = useMemo(() => paths.filter((path) => {
    if (activeMediaTab === 'movies') {
      return movieMatchConfirmationState(movieMatches[path], classifyMediaFile(path) === 'shows').kind === 'suggestion';
    }
    return tvMatchConfirmationState(matchesByPath.get(path), confirmedPaths.has(path)).kind === 'suggestion';
  }), [activeMediaTab, confirmedPaths, matchesByPath, movieMatches, paths]);
  const confirmationBlockers = useMemo(() => paths.flatMap((path) => {
    const state = activeMediaTab === 'movies'
      ? movieMatchConfirmationState(movieMatches[path], classifyMediaFile(path) === 'shows')
      : tvMatchConfirmationState(matchesByPath.get(path), confirmedPaths.has(path));
    return state.kind === 'blocked' ? [{ path, reason: state.reason ?? 'Manual review is required.' }] : [];
  }), [activeMediaTab, confirmedPaths, matchesByPath, movieMatches, paths]);
  const confirmationSuggestions = useMemo(() => confirmablePaths.flatMap((path) => {
    if (activeMediaTab === 'movies') {
      const movie = movieMatches[path]?.movie;
      return movie ? [{ path, label: `${movie.name}${movie.year ? ` (${movie.year})` : ''}` }] : [];
    }
    const candidate = matchesByPath.get(path)?.match;
    return candidate ? [{ path, label: `${candidateLabel(candidate)} — ${candidateTitle(candidate)}` }] : [];
  }), [activeMediaTab, confirmablePaths, matchesByPath, movieMatches]);
  const confirmationActionCount = confirmationSuggestions.length + confirmationBlockers.length;
  const reviewingItem = reviewingPath ? matchesByPath.get(reviewingPath) : undefined;
  const reviewingAutomaticItem = reviewingPath ? automaticMatchesByPath.get(reviewingPath) : undefined;
  const suggestedCandidates = useMemo(() => {
    if (!reviewingItem) return [];
    const candidates = [reviewingItem.match, reviewingAutomaticItem?.match, ...reviewingItem.alternatives].filter((candidate): candidate is MatchCandidate => Boolean(candidate)).flatMap(splitEpisodeReviewCandidates);
    return [...new Map(candidates.map((candidate) => [candidateKey(candidate), candidate])).values()];
  }, [reviewingAutomaticItem, reviewingItem]);
  const reviewCandidates = useMemo(() => {
    const search = reviewSearch.trim().toLocaleLowerCase();
    if (!search && suggestedCandidates.length) return suggestedCandidates;
    if (!search) return episodes.map((episode) => ({ episode, score: 1, reasons: ['manually selected'] }));
    return searchEpisodeReviewCandidates(episodes, search);
  }, [episodes, reviewSearch, suggestedCandidates]);
  const formatError = templateError(episodeTemplate);
  const parsedDebugDemo = useMemo(() => parseDebugDemo(debugDemoText, debugDemoKind), [debugDemoKind, debugDemoText]);
  const folderFormatError = showFolderTemplateError(showFolderTemplate);
  const movieFolderFormatError = movieFolderTemplateError(movieFolderTemplate);
  const movieFormatError = movieTemplateError(movieTemplate);
  const parsedReleaseAliases = useMemo(() => parseReleaseAliasText(releaseAliasText), [releaseAliasText]);
  const releaseAliases = useMemo(() => parsedReleaseAliases.errors.length ? [] : parsedReleaseAliases.aliases, [parsedReleaseAliases]);
  const batchReleaseValues = useMemo(() => Object.fromEntries(BATCH_RELEASE_FIELDS.map(({ key }) => {
    const values = paths.map((path) => {
      const detected = { ...parseReleaseTags(path, releaseAliases), ...technicalTags[path] };
      const saved = metadataOverrides[path];
      if (!saved) return key === 'flags' ? detected.flags.join(', ') : detected[key] ?? '';
      const savedValue = key === 'flags' ? saved.flags : saved[key];
      return savedValue ?? '';
    });
    const unique = [...new Set(values)];
    return [key, { common: unique.length === 1 ? unique[0] : undefined, mixed: unique.length > 1 }];
  })) as Record<BatchReleaseField, { common?: string; mixed: boolean }>, [metadataOverrides, paths, releaseAliases, technicalTags]);
  const batchIdentityValues = useMemo(() => {
    const rows = paths.map((path) => {
      const override = metadataOverrides[path];
      const movie = movieMatches[path]?.movie;
      const matched = matchesByPath.get(path)?.match;
      const effectiveEpisodes = override?.episodes.length ? override.episodes : matched ? candidateEpisodes(matched) : [];
      return {
        name: override?.name.trim() || (activeMediaTab === 'movies' ? movie?.name : show?.name),
        year: override ? optionalMetadataNumber(override.year) : activeMediaTab === 'movies' ? movie?.year : show?.year,
        providerId: override?.providerId.trim() || (activeMediaTab === 'movies' ? movie?.id : show?.tvdbId),
        season: effectiveEpisodes.map((episode) => episode.season).join(', '),
        number: effectiveEpisodes.map((episode) => episode.number).join(', '),
        title: effectiveEpisodes.map((episode) => episode.title).join(' / '),
      };
    });
    return {
      name: summarizeBatchValues(rows.map((row) => row.name)), year: summarizeBatchValues(rows.map((row) => row.year)), providerId: summarizeBatchValues(rows.map((row) => row.providerId)),
      season: summarizeBatchValues(rows.map((row) => row.season)), number: summarizeBatchValues(rows.map((row) => row.number)), title: summarizeBatchValues(rows.map((row) => row.title)),
    };
  }, [activeMediaTab, matchesByPath, metadataOverrides, movieMatches, paths, show]);
  const batchMetadataActive = sourceOverride !== 'auto' || aiUpscaleOverride !== 'auto' || Object.keys(batchReleaseOverrides).length > 0;
  const deferredMoviePaths = useMemo(() => new Set(paths.filter((path) => !forcedMoviePaths.has(path) && classifyMediaFile(path) === 'shows')), [forcedMoviePaths, paths]);
  const movieVideoRoles = useMemo(() => classifyMovieVideoRoles(paths), [paths]);
  const movieMatchCounts = useMemo(() => ({
    ready: paths.filter((path) => !deferredMoviePaths.has(path) && movieMatches[path]?.status === 'confident').length,
    review: paths.filter((path) => !deferredMoviePaths.has(path) && movieMatches[path]?.status === 'review').length,
    unmatched: paths.filter((path) => !deferredMoviePaths.has(path) && ['unmatched', 'error'].includes(movieMatches[path]?.status ?? '')).length,
    detecting: paths.filter((path) => !deferredMoviePaths.has(path) && (!movieMatches[path] || movieMatches[path]?.status === 'detecting')).length,
    deferred: deferredMoviePaths.size,
  }), [deferredMoviePaths, movieMatches, paths]);
  const exampleTags = applyReleaseOverrides(applyBatchReleaseMetadata({ source: 'WEB-DL', resolution: '1080p', videoCodec: 'H.264', audioCodec: 'AAC', channels: '2.0', flags: [] }, batchReleaseOverrides), {
    source: sourceOverride === 'auto' ? undefined : sourceOverride,
    aiUpscale: aiUpscaleOverride === 'auto' ? undefined : aiUpscaleOverride === 'on',
  });
  const exampleEpisodes = [
    { id: 'example-1', season: 1, number: 1, title: 'Encounter at Farpoint' },
    { id: 'example-2', season: 1, number: 2, title: 'The Naked Now' },
  ];
  const singleEpisodeFormatExample = formatError ? undefined : formatEpisode(episodeTemplate, 'Star Trek: The Next Generation', 1987, exampleEpisodes[0], exampleTags, '71470');
  const multiEpisodeFormatExample = formatError ? undefined : formatEpisode(episodeTemplate, 'Star Trek: The Next Generation', 1987, exampleEpisodes, exampleTags, '71470');
  const movieFormatExample = movieFormatError ? undefined : formatMovie(movieTemplate, 'Blade Runner: 2049', 2017, exampleTags, '335984');
  const batchExampleTags = applyReleaseOverrides(applyBatchReleaseMetadata({
    source: 'Unknown',
    resolution: batchReleaseValues.resolution.common || (batchReleaseValues.resolution.mixed ? 'Various resolutions' : undefined),
    videoCodec: batchReleaseValues.videoCodec.common || (batchReleaseValues.videoCodec.mixed ? 'Various codecs' : undefined),
    audioCodec: batchReleaseValues.audioCodec.common || (batchReleaseValues.audioCodec.mixed ? 'Various audio codecs' : undefined),
    channels: batchReleaseValues.channels.common || (batchReleaseValues.channels.mixed ? 'Various channels' : undefined),
    edition: batchReleaseValues.edition.common || (batchReleaseValues.edition.mixed ? 'Various editions' : undefined),
    webOrigin: batchReleaseValues.webOrigin.common, webOriginShort: batchReleaseValues.webOriginShort.common, group: batchReleaseValues.group.common,
    flags: batchReleaseValues.flags.common?.split(',').map((flag) => flag.trim()).filter(Boolean) ?? (batchReleaseValues.flags.mixed ? ['Various flags'] : []),
  }, batchReleaseOverrides), { source: sourceOverride === 'auto' ? undefined : sourceOverride, aiUpscale: aiUpscaleOverride === 'auto' ? undefined : aiUpscaleOverride === 'on' });
  const batchFilenameExample = activeMediaTab === 'movies'
    ? movieFormatError ? undefined : formatMovie(movieTemplate, batchIdentityValues.name.common || 'Various movies', batchIdentityValues.year.common ? Number(batchIdentityValues.year.common) : undefined, batchExampleTags, batchIdentityValues.providerId.common || 'multiple')
    : formatError ? undefined : formatEpisode(episodeTemplate, batchIdentityValues.name.common || 'Various shows', batchIdentityValues.year.common ? Number(batchIdentityValues.year.common) : undefined, { id: 'batch-example', season: batchIdentityValues.season.common ? Number(batchIdentityValues.season.common) : 0, number: batchIdentityValues.number.common ? Number(batchIdentityValues.number.common) : 1, title: batchIdentityValues.title.common || 'Various episode titles' }, batchExampleTags, batchIdentityValues.providerId.common || 'multiple');
  const inspectingAny = paths.some((path) => probeStates[path] === 'loading');
  const ambiguousCompanionsByVideo = useMemo(() => {
    const result = new Map<string, string[]>();
    for (const ambiguous of companionScan.ambiguous) for (const path of ambiguous.candidateVideoPaths) result.set(path, [...(result.get(path) ?? []), ambiguous.path]);
    return result;
  }, [companionScan.ambiguous]);
  const renamePlan = useMemo(() => createRenamePlan(paths.map((path) => {
    const item = matchesByPath.get(path);
    const metadataOverride = metadataOverrides[path];
    const matchedMovie = movieMatches[path]?.movie;
    const movieForPath = matchedMovie ? {
      ...matchedMovie,
      name: metadataOverride?.name.trim() || matchedMovie.name,
      year: metadataOverride ? optionalMetadataNumber(metadataOverride.year) : matchedMovie.year,
      id: metadataOverride?.providerId.trim() || matchedMovie.id,
    } : undefined;
    const matchedEpisodes = item?.match ? candidateEpisodes(item.match) : [];
    const effectiveEpisodes = metadataOverride?.episodes.length ? metadataOverride.episodes.map((episode) => ({
      ...(matchedEpisodes.find((candidate) => candidate.id === episode.id) ?? { id: episode.id }),
      season: Number(episode.season),
      number: Number(episode.number),
      title: episode.title.trim(),
    } satisfies Episode)) : matchedEpisodes;
    const filenameEpisodes = episodesForFilename(effectiveEpisodes, compactMultiEpisodeNames);
    const detectedTags = parseReleaseTags(path, releaseAliases);
    const movieEdition = activeMediaTab === 'movies' && movieForPath ? parseMovieEdition(path, movieForPath.name, movieForPath.year, releaseAliases) : undefined;
    const baseTags = detectedTags ? {
      ...detectedTags,
      ...(activeMediaTab === 'movies' ? { edition: movieEdition?.edition, editionError: movieEdition?.error } : {}),
      ...(metadataOverride ? {
        edition: metadataOverride.edition.trim() || undefined,
        editionError: undefined,
        resolution: metadataOverride.resolution.trim() || undefined,
        source: metadataOverride.source,
        videoCodec: metadataOverride.videoCodec.trim() || undefined,
        audioCodec: metadataOverride.audioCodec.trim() || undefined,
        channels: metadataOverride.channels.trim() || undefined,
        webOrigin: metadataOverride.webOrigin.trim() || undefined,
        webOriginShort: metadataOverride.webOriginShort.trim() || undefined,
        group: metadataOverride.group.trim() || undefined,
        flags: [...metadataOverride.flags.split(',').map((flag) => flag.trim()).filter((flag) => Boolean(flag) && flag !== 'AI Upscale'), ...(metadataOverride.aiUpscale ? ['AI Upscale'] : [])],
      } : {}),
    } : undefined;
    const tags = baseTags ? applyReleaseOverrides(applyBatchReleaseMetadata({ ...baseTags, ...technicalTags[path] }, batchReleaseOverrides), {
      source: sourceOverride === 'auto' ? undefined : sourceOverride,
      aiUpscale: aiUpscaleOverride === 'auto' ? undefined : aiUpscaleOverride === 'on',
    }) : undefined;
    const extension = filenameFromPath(path).match(/(\.[^.]+)$/)?.[1] ?? '';
    const effectiveShowName = metadataOverride?.name.trim() || show?.name;
    const effectiveShowYear = metadataOverride ? optionalMetadataNumber(metadataOverride.year) : show?.year;
    const effectiveTvdbId = metadataOverride?.providerId.trim() || show?.tvdbId;
    const extensionContext: ExtensionMediaContext | undefined = activeMediaTab === 'movies' && movieForPath
      ? { kind: 'movie', id: movieForPath.id, name: movieForPath.name, year: movieForPath.year, genreIds: movieForPath.genreIds, originalLanguage: movieForPath.originalLanguage, originCountries: movieForPath.originCountries, resolution: tags?.resolution, source: tags?.source, videoCodec: tags?.videoCodec, audioCodec: tags?.audioCodec, channels: tags?.channels, audioLanguages: tags?.audioLanguages?.flatMap((language) => [language.name, language.code3, language.code2].filter((value): value is string => Boolean(value))), flags: tags?.flags, releaseGroup: tags?.group, edition: tags?.edition }
      : activeMediaTab === 'shows' && show
        ? { kind: 'show', id: show.id, name: effectiveShowName ?? show.name, year: effectiveShowYear, genreIds: show.genreIds, originalLanguage: show.originalLanguage, originCountries: show.originCountries, resolution: tags?.resolution, source: tags?.source, videoCodec: tags?.videoCodec, audioCodec: tags?.audioCodec, channels: tags?.channels, audioLanguages: tags?.audioLanguages?.flatMap((language) => [language.name, language.code3, language.code2].filter((value): value is string => Boolean(value))), flags: tags?.flags, releaseGroup: tags?.group, edition: tags?.edition }
        : undefined;
    const extensionMediaSettings = resolveExtensionMediaSettings(extensionContext, extensionPreferences, installedExtensions);
    const extensionDestination = resolveExtensionDestination(extensionContext, extensionPreferences, installedExtensions);
    const extensionMetadataFields = resolveExtensionMetadataBooleanFields(extensionContext, extensionPreferences, installedExtensions);
    const extensionFilenameTokens = extensionMetadataFields.filter((field) => metadataOverride?.extensionBooleans?.[field.id]
      ?? automaticMetadataBoolean(field, extensionPreferences[field.extensionId]?.settings, technicalTags[path]?.sizeBytes)).map((field) => field.filenameToken);
    const effectiveShowFolderTemplate = extensionMediaSettings?.mediaKind === 'show' ? extensionMediaSettings.folderTemplate ?? showFolderTemplate : showFolderTemplate;
    const effectiveEpisodeTemplate = extensionMediaSettings?.mediaKind === 'show' ? extensionMediaSettings.fileTemplate ?? episodeTemplate : episodeTemplate;
    const effectiveMovieFolderTemplate = extensionMediaSettings?.mediaKind === 'movie' ? extensionMediaSettings.folderTemplate ?? movieFolderTemplate : movieFolderTemplate;
    const effectiveMovieTemplate = extensionMediaSettings?.mediaKind === 'movie' ? extensionMediaSettings.fileTemplate ?? movieTemplate : movieTemplate;
    const effectiveShowFolderError = showFolderTemplateError(effectiveShowFolderTemplate);
    const effectiveEpisodeError = templateError(effectiveEpisodeTemplate);
    const effectiveMovieFolderError = movieFolderTemplateError(effectiveMovieFolderTemplate);
    const effectiveMovieError = movieTemplateError(effectiveMovieTemplate);
    const showFolder = effectiveEpisodes.length && effectiveShowName && !effectiveShowFolderError ? formatShowFolder(effectiveShowFolderTemplate, effectiveShowName, effectiveShowYear, effectiveTvdbId, effectiveEpisodes[0].season) : undefined;
    const movieFolder = movieForPath && !effectiveMovieFolderError ? formatMovieFolder(effectiveMovieFolderTemplate, movieForPath.name, movieForPath.year, movieForPath.id, tags?.edition, movieForPath.imdbId, movieForPath.collection) : undefined;
    const companions = companionScan.byVideo[path] ?? [];
    const encoder = new TextEncoder();
    const extensionBytes = encoder.encode(extension).length;
    const longestCompanionSuffix = companions.reduce((longest, companion) => Math.max(longest, encoder.encode(companion.suffix).length), 0);
    const movieVideoRole = movieVideoRoles[path] ?? { kind: 'main' as const };
    const movieRoleSuffixBytes = activeMediaTab === 'movies' ? encoder.encode(movieVideoSuffix(movieVideoRole)).length : 0;
    const videoFilenameBudget = FILESYSTEM_FILENAME_BYTES
      - COLLISION_INCREMENT_RESERVE_BYTES
      - movieRoleSuffixBytes
      - extensionFilenameTokens.reduce((bytes, token) => bytes + encoder.encode(` ${token}`).length, 0)
      - Math.max(0, longestCompanionSuffix - extensionBytes);
    const generatedTargetNameWithoutExtensionMetadata = activeMediaTab === 'movies'
      ? movieForPath && tags && !effectiveMovieError ? appendMovieVideoSuffix(formatMovieFilename(effectiveMovieTemplate, movieForPath.name, movieForPath.year, tags, extension, movieForPath.id, videoFilenameBudget, movieForPath.imdbId, movieForPath.collection), movieVideoRole) : undefined
      : filenameEpisodes.length && effectiveShowName && tags && !effectiveEpisodeError ? formatEpisodeFilename(effectiveEpisodeTemplate, effectiveShowName, effectiveShowYear, filenameEpisodes, tags, extension, effectiveTvdbId, videoFilenameBudget) : undefined;
    const baseTargetName = filenameOverrides[path] ?? generatedTargetNameWithoutExtensionMetadata;
    const targetName = baseTargetName ? appendFilenameTokens(baseTargetName, extensionFilenameTokens) : undefined;
    return {
      sourcePath: path,
      targetName,
      targetDirectory: moveFiles && activeMediaTab === 'movies' && movieFolder !== undefined ? destinationDirectoryForSource(path, extensionMediaSettings?.baseFolder ?? extensionDestination?.baseFolder ?? movieBaseFolder, movieFolder) : moveFiles && showFolder !== undefined ? destinationDirectoryForSource(path, extensionMediaSettings?.baseFolder ?? extensionDestination?.baseFolder ?? tvBaseFolder, showFolder) : undefined,
      configurationError: activeMediaTab === 'movies' && deferredMoviePaths.has(path)
        ? 'This filename contains TV episode numbering. Open it in TV mode or remove it from the movie batch.'
        : movieVideoRoles[path]?.kind === 'sample'
          ? 'This appears to be a sample video. Use the clear action to remove it from the batch.'
        : tags?.editionError ?? (activeMediaTab === 'movies' ? effectiveMovieError : effectiveEpisodeError) ?? (moveFiles && activeMediaTab === 'movies' && effectiveMovieFolderError ? `Fix the movie folder pattern: ${effectiveMovieFolderError}` : moveFiles && activeMediaTab === 'shows' && effectiveShowFolderError ? `Fix the show folder pattern: ${effectiveShowFolderError}` : undefined),
      companionError: ambiguousCompanionsByVideo.get(path)?.length ? `${ambiguousCompanionsByVideo.get(path)!.length} companion file${ambiguousCompanionsByVideo.get(path)!.length === 1 ? '' : 's'} could belong to more than one imported video.` : undefined,
      companions,
      matchStatus: activeMediaTab === 'movies' ? movieMatches[path]?.status === 'confident' ? 'confident' : movieMatches[path]?.status === 'review' ? 'review' : 'pending' : confirmedPaths.has(path) ? 'confident' : item?.status ?? 'pending',
      confidence: activeMediaTab === 'movies' ? movieMatches[path]?.confidence ?? 0 : item?.match?.score ?? 0,
    };
  })), [activeMediaTab, aiUpscaleOverride, ambiguousCompanionsByVideo, batchReleaseOverrides, companionScan.byVideo, compactMultiEpisodeNames, confirmedPaths, deferredMoviePaths, episodeTemplate, extensionPreferences, filenameOverrides, folderFormatError, formatError, installedExtensions, matchesByPath, metadataOverrides, moveFiles, movieBaseFolder, movieFolderFormatError, movieFolderTemplate, movieFormatError, movieMatches, movieTemplate, movieVideoRoles, paths, releaseAliases, show, showFolderTemplate, sourceOverride, technicalTags, tvBaseFolder]);
  const renameGroups = useMemo(() => renamePlan.items.flatMap((item) => item.targetPath ? [{ items: [item, ...item.companions].flatMap((entry) => entry.targetPath ? [{ sourcePath: entry.sourcePath, targetPath: entry.targetPath }] : []) }] : []), [renamePlan]);
  const preflightPlan = useMemo(() => {
    const filesystemBySource = new Map<string, RenamePlanIssue[]>();
    for (const issue of filesystemIssues) filesystemBySource.set(issue.sourcePath, [...(filesystemBySource.get(issue.sourcePath) ?? []), issue]);
    const resolvedEntry = <T extends { sourcePath: string; targetPath?: string; targetName?: string; issues: RenamePlanIssue[] }>(entry: T): T => {
      const targetPath = resolvedTargets[entry.sourcePath] ?? entry.targetPath;
      return { ...entry, targetPath, targetName: targetPath ? filenameFromPath(targetPath) : entry.targetName, issues: entry.issues.filter((issue) => issue.code !== 'duplicate-target') };
    };
    const items = renamePlan.items.map((original) => {
      const item = resolvedEntry(original);
      return {
        ...item,
        issues: [...item.issues, ...(filesystemBySource.get(item.sourcePath) ?? [])],
        companions: original.companions.map((originalCompanion) => {
          const companion = resolvedEntry(originalCompanion);
          return { ...companion, issues: [...companion.issues, ...(filesystemBySource.get(companion.sourcePath) ?? [])] };
        }),
      };
    });
    const itemIssues = (item: typeof items[number]) => [...item.issues, ...item.companions.flatMap((companion) => companion.issues)];
    const issues = items.flatMap(itemIssues);
    return {
      ...renamePlan,
      items,
      issues,
      readyCount: items.filter((item) => item.targetPath && !itemIssues(item).some((issue) => issue.severity === 'error' || issue.code === 'no-change')).length,
      blockedCount: items.filter((item) => itemIssues(item).some((issue) => issue.severity === 'error')).length,
      warningCount: issues.filter((issue) => issue.severity === 'warning').length,
    };
  }, [filesystemIssues, renamePlan, resolvedTargets]);
  const planIssuesByPath = useMemo(() => new Map(preflightPlan.items.map((item) => [item.sourcePath, [...item.issues, ...item.companions.flatMap((companion) => companion.issues)]])), [preflightPlan]);
  const planItemsByPath = useMemo(() => new Map(preflightPlan.items.map((item) => [item.sourcePath, item])), [preflightPlan]);
  const companionCount = preflightPlan.items.reduce((total, item) => total + item.companions.length, 0);
  const executableGroups = useMemo(() => preflightPlan.items.flatMap((item) => {
    const issues = [...item.issues, ...item.companions.flatMap((companion) => companion.issues)];
    if (!item.targetPath || issues.some((issue) => issue.severity === 'error' || issue.code === 'no-change')) return [];
    return [{ items: [item, ...item.companions].flatMap((entry) => entry.targetPath ? [{ sourcePath: entry.sourcePath, targetPath: entry.targetPath }] : []) }];
  }), [preflightPlan]);
  const renameGroupIndexByPath = useMemo(() => new Map(executableGroups.flatMap((group, index) => group.items[0]?.sourcePath ? [[group.items[0].sourcePath, index] as const] : [])), [executableGroups]);
  const activeRenameSourcePath = work?.file?.sourcePath;
  useEffect(() => {
    if (!autoScrollRenameProgress || !renaming || work?.operation !== 'Renaming' || work.groupIndex === undefined) return;
    const activePath = executableGroups[work.groupIndex]?.items[0]?.sourcePath;
    const activeRow = activePath ? matchRowElements.current.get(activePath) : undefined;
    if (!activeRow) return;
    const sidecarAnchor = activeRow.querySelector<HTMLElement>('[data-active-sidecar-scroll-anchor]');
    const scrollTarget = sidecarAnchor ?? activeRow.querySelector<HTMLElement>('[data-row-scroll-anchor]') ?? activeRow;
    const frame = window.requestAnimationFrame(() => scrollTarget.scrollIntoView({
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
      block: sidecarAnchor ? 'nearest' : 'center',
      inline: 'nearest',
    }));
    return () => window.cancelAnimationFrame(frame);
  }, [activeRenameSourcePath, autoScrollRenameProgress, executableGroups, fileViewMode, renaming, work?.groupIndex, work?.operation]);
  const generatedSidecars = useMemo<PlexGeneratedAsset[]>(() => {
    if (!exportNfo && !exportPlexArtwork) return [];
    const assets: PlexGeneratedAsset[] = [];
    const showRoots = new Set<string>();
    for (const [groupIndex, group] of executableGroups.entries()) {
      const video = group.items[0];
      if (!video) continue;
      const addAssets = (next: PlexGeneratedAsset[]) => assets.push(...next.map((asset) => ({ ...asset, groupIndex })));
      const targetDirectory = parentDirectory(video.targetPath);
      if (activeMediaTab === 'movies') {
        const movie = movieMatches[video.sourcePath]?.movie;
        if (!movie) continue;
        if (exportNfo) addAssets([{ targetPath: siblingPath(video.targetPath, '.nfo'), content: movieNfo(movie) }]);
        if (exportPlexArtwork) addAssets(plexMovieArtworkAssets(video.targetPath, movie, moveFiles));
        continue;
      }
      const candidate = matchesByPath.get(video.sourcePath)?.match;
      if (!candidate || !show) continue;
      const matchedEpisodes = candidateEpisodes(candidate);
      if (exportNfo) addAssets([{ targetPath: siblingPath(video.targetPath, '.nfo'), content: episodeNfo(matchedEpisodes) }]);
      if (exportPlexArtwork && matchedEpisodes[0]?.imageUrl) addAssets([{ targetPath: siblingPath(video.targetPath, '.jpg'), url: matchedEpisodes[0].imageUrl }]);
      const season = show.seasons.find((item) => item.number === matchedEpisodes[0]?.season);
      const { showRoot, seasonDirectory } = plexShowDirectories(targetDirectory);
      if (exportPlexArtwork && season?.posterUrl) addAssets([plexSeasonArtworkAsset(seasonDirectory, season.number, season.posterUrl)]);
      if (showRoots.has(showRoot)) continue;
      showRoots.add(showRoot);
      if (exportNfo) addAssets([{ targetPath: `${showRoot}${showRoot.includes('\\') && !showRoot.includes('/') ? '\\' : '/'}tvshow.nfo`, content: showNfo(show) }]);
      if (exportPlexArtwork) addAssets(plexArtworkAssets(showRoot, show));
    }
    return [...new Map(assets.map((asset) => [asset.targetPath.toLocaleLowerCase(), asset])).values()];
  }, [activeMediaTab, executableGroups, exportNfo, exportPlexArtwork, matchesByPath, moveFiles, movieMatches, show]);
  const executableFileCount = executableGroups.reduce((total, group) => total + group.items.length, 0);
  const unchangedPaths = useMemo(() => unchangedRenameItemPaths(preflightPlan), [preflightPlan]);
  const featurettePaths = paths.filter((path) => {
    const item = matchesByPath.get(path);
    return !removingPaths.has(path) && (movieVideoRoles[path]?.kind === 'sample'
      || (activeMediaTab === 'shows' && item?.likelyFeaturette && !item.match));
  });
  const sampleCount = featurettePaths.filter((path) => movieVideoRoles[path]?.kind === 'sample').length;
  const featuretteCount = featurettePaths.length - sampleCount;
  const clearExtrasLabel = [
    sampleCount ? `${sampleCount} sample${sampleCount === 1 ? '' : 's'}` : '',
    featuretteCount ? `${featuretteCount} likely featurette${featuretteCount === 1 ? '' : 's'}` : '',
  ].filter(Boolean).join(' and ');
  const unchangedPathSet = useMemo(() => new Set(unchangedPaths), [unchangedPaths]);
  const movieBatchFilterCounts = useMemo(() => {
    const counts: Record<MovieBatchFilter, number> = { all: paths.length, ready: 0, review: 0, unmatched: 0, unchanged: 0, failed: 0, deferred: 0 };
    for (const path of paths) {
      const item = { status: movieMatches[path]?.status, unchanged: unchangedPathSet.has(path), deferred: deferredMoviePaths.has(path) };
      for (const filter of ['ready', 'review', 'unmatched', 'unchanged', 'failed', 'deferred'] as MovieBatchFilter[]) if (movieBatchFilterMatches(filter, item)) counts[filter] += 1;
    }
    return counts;
  }, [deferredMoviePaths, movieMatches, paths, unchangedPathSet]);
  const visiblePaths = useMemo(() => activeMediaTab === 'movies'
    ? paths.filter((path) => movieBatchFilterMatches(movieBatchFilter, { status: movieMatches[path]?.status, unchanged: unchangedPathSet.has(path), deferred: deferredMoviePaths.has(path) }))
    : paths, [activeMediaTab, deferredMoviePaths, movieBatchFilter, movieMatches, paths, unchangedPathSet]);
  const linkedEpisodeIds = useMemo(() => new Set(linkedSelection?.episodeIds ?? []), [linkedSelection]);
  const linkedPaths = useMemo(() => new Set(linkedSelection?.paths ?? []), [linkedSelection]);
  const selectedEpisode = useMemo(() => linkedSelection?.episodeIds.length
    ? episodes.find((episode) => episode.id === linkedSelection.episodeIds[0])
    : undefined, [episodes, linkedSelection]);
  const selectedMovie = selectedMoviePath ? movieMatches[selectedMoviePath]?.movie : undefined;

  useEffect(() => {
    if (selectedMoviePath && (!paths.includes(selectedMoviePath) || !movieMatches[selectedMoviePath]?.movie)) setSelectedMoviePath(undefined);
  }, [movieMatches, paths, selectedMoviePath]);

  useEffect(() => {
    const url = selectedEpisode?.imageUrl;
    if (!url) { setEpisodeArtwork(undefined); return; }
    let active = true;
    setEpisodeArtwork({ url });
    window.mediaRenamer?.loadArtwork(url).then((dataUrl) => {
      if (active) setEpisodeArtwork({ url, dataUrl });
    }).catch((reason) => {
      if (!active) return;
      setEpisodeArtwork({ url, failed: true });
      addDebug('warning', `Could not load episode capture for ${selectedEpisode.title}`, errorMessage(reason));
    });
    return () => { active = false; };
  }, [addDebug, selectedEpisode?.id, selectedEpisode?.imageUrl, selectedEpisode?.title]);

  function selectLinkedEpisodes(path: string) {
    if (linkedSelection?.source === 'file' && linkedSelection.sourceId === path) {
      setLinkedSelection(undefined);
      return;
    }
    const candidate = matchesByPath.get(path)?.match;
    if (!candidate) return;
    const episodeIds = candidateEpisodes(candidate).map((episode) => episode.id);
    if (!episodeIds.length) return;
    setLinkedSelection({ episodeIds, paths: [path], source: 'file', sourceId: path });
    window.requestAnimationFrame(() => episodeElements.current.get(episodeIds[0])?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  }

  function selectLinkedFiles(episodeId: string) {
    if (linkedSelection?.source === 'episode' && linkedSelection.sourceId === episodeId) {
      setLinkedSelection(undefined);
      return;
    }
    const matchingPaths = paths.filter((path) => {
      const candidate = matchesByPath.get(path)?.match;
      return candidate ? candidateEpisodes(candidate).some((episode) => episode.id === episodeId) : false;
    });
    setLinkedSelection({ episodeIds: [episodeId], paths: matchingPaths, source: 'episode', sourceId: episodeId });
    if (matchingPaths.length) window.requestAnimationFrame(() => matchRowElements.current.get(matchingPaths[0])?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  }

  function selectMovie(path: string) {
    if (!movieMatches[path]?.movie) return;
    setSelectedMoviePath((current) => current === path ? undefined : path);
  }

  function retryMovieMatches(status: 'unmatched' | 'error') {
    const retryPaths = paths.filter((path) => !deferredMoviePaths.has(path) && movieMatches[path]?.status === status);
    if (!retryPaths.length) return;
    const targets = new Set(retryPaths);
    setMovieMatches((current) => Object.fromEntries(Object.entries(current).filter(([path]) => !targets.has(path))));
    setMovieDetectionAttempt((attempt) => attempt + 1);
    addDebug('info', `Retrying ${retryPaths.length} movie match${retryPaths.length === 1 ? '' : 'es'}`, status === 'error' ? 'Retrying searches that previously failed.' : 'Retrying files that returned no safe match.');
  }

  function showFirstBlockedFile() {
    const blocked = preflightPlan.items.find((item) => [...item.issues, ...item.companions.flatMap((companion) => companion.issues)].some((issue) => issue.severity === 'error'));
    if (!blocked) return;
    const row = matchRowElements.current.get(blocked.sourcePath);
    row?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    window.setTimeout(() => row?.focus({ preventScroll: true }), 350);
  }

  function clearBatchFiles(targetPaths: string[], reason: 'unchanged' | 'featurette') {
    const timerKey = reason === 'unchanged' ? '__clearUnchanged' : '__clearFeaturettes';
    if (!targetPaths.length || removalTimers.current[timerKey] !== undefined) return;
    const targets = new Set(targetPaths);
    setBatchRenameCompleted(false);
    setRemovingPaths((current) => new Set([...current, ...targets]));
    removalTimers.current[timerKey] = window.setTimeout(() => {
      const withoutPaths = <T,>(record: Record<string, T>) => Object.fromEntries(Object.entries(record).filter(([path]) => !targets.has(path)));
      for (const path of targets) {
        probeRuns.current[path] = (probeRuns.current[path] ?? 0) + 1;
        probedPaths.current.delete(path);
        matchRowElements.current.delete(path);
      }
      setPaths((current) => current.filter((path) => !targets.has(path)));
      setTechnicalTags(withoutPaths);
      setProbeStates(withoutPaths);
      setMatchOverrides(withoutPaths);
      setMovieMatches(withoutPaths);
      setMetadataOverrides(withoutPaths);
      setFilenameOverrides(withoutPaths);
      setConfirmedPaths((current) => new Set([...current].filter((path) => !targets.has(path))));
      setHeldConfirmationPaths((current) => new Set([...current].filter((path) => !targets.has(path))));
      setCompanionScan((current) => ({
        byVideo: withoutPaths(current.byVideo),
        ambiguous: current.ambiguous.map((item) => ({ ...item, candidateVideoPaths: item.candidateVideoPaths.filter((path) => !targets.has(path)) })).filter((item) => item.candidateVideoPaths.length > 0),
      }));
      if (reviewingPath && targets.has(reviewingPath)) setReviewingPath(undefined);
      if (movieReviewPath && targets.has(movieReviewPath)) { setMovieReviewPath(undefined); setMovieReviewResults([]); setMovieReviewSelection(undefined); }
      if (editingMetadataPath && targets.has(editingMetadataPath)) { setEditingMetadataPath(undefined); setMetadataDraft(undefined); }
      if (editingFilenamePath && targets.has(editingFilenamePath)) { setEditingFilenamePath(undefined); setFilenameDraft(''); }
      if (pinnedPreviewPath && targets.has(pinnedPreviewPath)) setPinnedPreviewPath(undefined);
      setRemovingPaths((current) => new Set([...current].filter((path) => !targets.has(path))));
      delete removalTimers.current[timerKey];
      addDebug('info', `Cleared ${targets.size} ${reason} file${targets.size === 1 ? '' : 's'} from the batch`, 'No files were changed on disk.');
    }, 360);
  }

  useEffect(() => {
    let active = true;
    if (!window.mediaRenamer?.loadPreferences) {
      setPreferencesHydrated(true);
      return;
    }
    void Promise.all([
      window.mediaRenamer.loadPreferences(),
      window.mediaRenamer.providerStatus().catch((reason) => {
        const message = errorMessage(reason);
        setError(message);
        addDebug('error', 'Could not read provider status', message);
        return undefined;
      }),
    ]).then(([saved, status]) => {
      if (!active) return;
      if (status) {
        setProvider(status);
        addDebug(status.configured ? 'success' : 'warning', status.configured ? 'TMDB provider configured' : 'TMDB provider is not configured');
        addDebug(status.tvdbConfigured ? 'success' : 'warning', status.tvdbConfigured ? 'TVDB provider configured' : 'TVDB provider is not configured');
      }
      if (saved.episodeTemplate !== undefined) setEpisodeTemplate(saved.episodeTemplate === PREVIOUS_DEFAULT_EPISODE_TEMPLATE || saved.episodeTemplate === PREVIOUS_TVDB_DEFAULT_EPISODE_TEMPLATE || saved.episodeTemplate === PREVIOUS_LAYOUT_DEFAULT_EPISODE_TEMPLATE ? DEFAULT_EPISODE_TEMPLATE : saved.episodeTemplate);
      if (saved.extensions !== undefined) setExtensionPreferences(saved.extensions);
      if (saved.fileViewMode !== undefined) setFileViewMode(saved.fileViewMode);
      if (saved.matchConfidenceThreshold !== undefined) setMatchConfidenceThreshold(saved.matchConfidenceThreshold);
      if (saved.movieBaseFolder !== undefined) setMovieBaseFolder(saved.movieBaseFolder);
      if (saved.movieFolderTemplate !== undefined) setMovieFolderTemplate(saved.movieFolderTemplate === PREVIOUS_DEFAULT_MOVIE_FOLDER_TEMPLATE ? DEFAULT_MOVIE_FOLDER_TEMPLATE : saved.movieFolderTemplate);
      if (saved.movieTemplate !== undefined) setMovieTemplate(saved.movieTemplate === PREVIOUS_DEFAULT_MOVIE_TEMPLATE || saved.movieTemplate === PREVIOUS_EDITION_DEFAULT_MOVIE_TEMPLATE ? DEFAULT_MOVIE_TEMPLATE : saved.movieTemplate);
      if (saved.removeEmptySourceParents !== undefined) setRemoveEmptySourceParents(saved.removeEmptySourceParents);
      if (saved.releaseAliasText !== undefined) setReleaseAliasText(saved.releaseAliasText);
      if (saved.savedMatchDecisions !== undefined) setSavedMatchDecisions(saved.savedMatchDecisions);
      if (saved.savedLibraryRoots !== undefined) setSavedLibraryRoots(saved.savedLibraryRoots);
      if (saved.savedBatchQueues !== undefined) setSavedBatchQueues(saved.savedBatchQueues);
      if (saved.templateFavouritesSeeded) setSavedEpisodeTemplates(saved.savedEpisodeTemplates ?? []);
      else setSavedEpisodeTemplates([...(saved.savedEpisodeTemplates ?? []), ...DEFAULT_TEMPLATE_FAVOURITES.filter((seed) => !(saved.savedEpisodeTemplates ?? []).some((item) => item.mediaKind === seed.mediaKind && item.template === seed.template))]);
      if (saved.showRules !== undefined) setShowRules(saved.showRules);
      if (saved.autoClearCompletedBatch !== undefined) setAutoClearCompletedBatch(saved.autoClearCompletedBatch);
      if (saved.completionChime !== undefined) setCompletionChime(saved.completionChime);
      if (saved.completionNotification !== undefined) setCompletionNotification(saved.completionNotification);
      if (saved.completionReport !== undefined) setCompletionReport(saved.completionReport);
      if (saved.completionReportAutoClose !== undefined) setCompletionReportAutoClose(saved.completionReportAutoClose);
      if (saved.confirmBeforeRename !== undefined) setConfirmBeforeRename(saved.confirmBeforeRename);
      if (saved.showRenameProgressModal !== undefined) setShowRenameProgressModal(saved.showRenameProgressModal);
      if (saved.autoScrollRenameProgress !== undefined) setAutoScrollRenameProgress(saved.autoScrollRenameProgress);
      if (saved.clearSourceJunk !== undefined) setClearSourceJunk(saved.clearSourceJunk);
      if (saved.createExternalRenameLog !== undefined) setCreateExternalRenameLog(saved.createExternalRenameLog);
      if (saved.developerMode !== undefined) setDeveloperMode(saved.developerMode);
      if (saved.exportNfo !== undefined) setExportNfo(saved.exportNfo);
      if (saved.exportPlexArtwork !== undefined) setExportPlexArtwork(saved.exportPlexArtwork);
      if (saved.renameLogFolder !== undefined) setRenameLogFolder(saved.renameLogFolder);
      if (saved.showFolderTemplate !== undefined) setShowFolderTemplate(saved.showFolderTemplate);
      setShowMetadataAgent(resolveShowMetadataAgentPreference(saved));
      if (saved.titleMatching !== undefined) setTitleMatching(saved.titleMatching);
      if (saved.compactMultiEpisodeNames !== undefined) setCompactMultiEpisodeNames(saved.compactMultiEpisodeNames);
      if (saved.duplicateFileAction !== undefined) setDuplicateFileAction(saved.duplicateFileAction);
      if (saved.tvBaseFolder !== undefined) setTvBaseFolder(saved.tvBaseFolder);
    }).catch((reason) => addDebug('warning', 'Could not load saved preferences', errorMessage(reason))).finally(() => {
      if (active) setPreferencesHydrated(true);
    });
    return () => { active = false; };
  }, [addDebug]);

  useEffect(() => {
    localStorage.setItem('media-renamer-episode-template', episodeTemplate);
  }, [episodeTemplate]);

  useEffect(() => {
    localStorage.setItem('media-renamer-match-confidence-threshold', String(matchConfidenceThreshold));
  }, [matchConfidenceThreshold]);

  useEffect(() => {
    localStorage.setItem('media-renamer-remove-empty-source-parents', String(removeEmptySourceParents));
  }, [removeEmptySourceParents]);

  useEffect(() => {
    localStorage.setItem('media-renamer-file-view-mode', fileViewMode);
  }, [fileViewMode]);

  useEffect(() => {
    if (tvBaseFolder) localStorage.setItem('media-renamer-tv-base-folder', tvBaseFolder);
    else localStorage.removeItem('media-renamer-tv-base-folder');
  }, [tvBaseFolder]);

  useEffect(() => {
    localStorage.setItem('media-renamer-show-folder-template', showFolderTemplate);
  }, [showFolderTemplate]);

  useEffect(() => {
    if (movieBaseFolder) localStorage.setItem('media-renamer-movie-base-folder', movieBaseFolder);
    else localStorage.removeItem('media-renamer-movie-base-folder');
  }, [movieBaseFolder]);

  useEffect(() => {
    localStorage.setItem('media-renamer-movie-folder-template', movieFolderTemplate);
  }, [movieFolderTemplate]);

  useEffect(() => {
    localStorage.setItem('media-renamer-movie-template', movieTemplate);
  }, [movieTemplate]);

  useEffect(() => {
    localStorage.setItem('media-renamer-debug-docked', String(debugDocked));
  }, [debugDocked]);

  useEffect(() => {
    localStorage.setItem('media-renamer-debug-dock-position', dockPosition);
  }, [dockPosition]);

  useEffect(() => {
    localStorage.setItem('media-renamer-debug-dock-sizes', JSON.stringify(dockSizes));
  }, [dockSizes]);

  useEffect(() => {
    if (!preferencesHydrated || !window.mediaRenamer?.savePreferences) return;
    void window.mediaRenamer.savePreferences({
      autoClearCompletedBatch,
      completionChime,
      completionNotification,
      completionReport,
      completionReportAutoClose,
      confirmBeforeRename,
      showRenameProgressModal,
      autoScrollRenameProgress,
      clearSourceJunk,
      createExternalRenameLog,
      developerMode,
      exportNfo,
      exportPlexArtwork,
      episodeTemplate,
      extensions: extensionPreferences,
      fileViewMode,
      matchConfidenceThreshold,
      movieBaseFolder,
      movieFolderTemplate,
      movieTemplate,
      removeEmptySourceParents,
      releaseAliasText,
      savedMatchDecisions,
      savedLibraryRoots,
      savedBatchQueues,
      savedEpisodeTemplates,
      templateFavouritesSeeded: true,
      showRules,
      renameLogFolder,
      showFolderTemplate,
      showMetadataAgent,
      showMetadataAgentDefaultVersion: SHOW_METADATA_AGENT_DEFAULT_VERSION,
      titleMatching,
      compactMultiEpisodeNames,
      duplicateFileAction,
      tvBaseFolder,
    }).catch((reason) => addDebug('warning', 'Could not save preferences', errorMessage(reason)));
  }, [addDebug, autoClearCompletedBatch, autoScrollRenameProgress, clearSourceJunk, compactMultiEpisodeNames, completionChime, completionNotification, completionReport, completionReportAutoClose, confirmBeforeRename, createExternalRenameLog, developerMode, duplicateFileAction, episodeTemplate, exportNfo, exportPlexArtwork, extensionPreferences, fileViewMode, matchConfidenceThreshold, movieBaseFolder, movieFolderTemplate, movieTemplate, preferencesHydrated, releaseAliasText, removeEmptySourceParents, renameLogFolder, savedBatchQueues, savedEpisodeTemplates, savedLibraryRoots, savedMatchDecisions, showFolderTemplate, showMetadataAgent, showRenameProgressModal, showRules, titleMatching, tvBaseFolder]);

  useEffect(() => {
    void window.mediaRenamer?.getAppVersion().then((version) => {
      if (version) setAppVersion(version);
    }).catch(() => undefined);
  }, []);

  function clickVersion() {
    const result = registerDeveloperVersionClick(developerVersionClicks, developerMode);
    setDeveloperVersionClicks(result.clicks);
    if (result.unlocked && !developerMode) {
      setDeveloperMode(true);
      setDeveloperUnlockMessage('Developer mode unlocked');
      addDebug('success', 'Developer mode unlocked', 'Developer-only diagnostics are now available.');
    } else if (result.showHint) setDeveloperUnlockMessage(`${result.remaining} click${result.remaining === 1 ? '' : 's'} remaining`);
  }

  useEffect(() => {
    if (!isPaletteAvailable(palette, seasonalDate, developerMode)) setPalette('classic');
  }, [developerMode, palette, seasonalDate, setPalette]);

  useEffect(() => {
    let timeout = 0;
    const scheduleNextDay = () => {
      const now = new Date();
      const nextDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      timeout = window.setTimeout(() => {
        setSeasonalDate(new Date());
        scheduleNextDay();
      }, nextDay.getTime() - now.getTime() + 1_000);
    };
    scheduleNextDay();
    return () => window.clearTimeout(timeout);
  }, []);

  useEffect(() => {
    if (!renameReport || !completionReportAutoClose) {
      setRenameReportCountdown(undefined);
      return;
    }
    const deadline = Date.now() + 30_000;
    const updateCountdown = () => {
      const remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setRenameReportCountdown(remaining);
      if (remaining === 0) setRenameReport(undefined);
    };
    updateCountdown();
    const timer = window.setInterval(updateCountdown, 250);
    return () => window.clearInterval(timer);
  }, [completionReportAutoClose, renameReport]);

  useEffect(() => () => {
    for (const timer of Object.values(removalTimers.current)) window.clearTimeout(timer);
  }, []);

  const centerPosterPreview = useCallback(() => {
    const dialog = posterPreviewDialog.current;
    if (!dialog) return;
    dialog.scrollTo({
      left: Math.max(0, (dialog.scrollWidth - dialog.clientWidth) / 2),
      top: Math.max(0, (dialog.scrollHeight - dialog.clientHeight) / 2),
    });
  }, []);

  function openArtworkPreview(url: string, name: string, year: number | undefined, kind: 'poster' | 'clearart') {
    setPosterCanZoom(false);
    setPosterZoomed(false);
    setPosterPreview({ url, name, year, kind });
  }

  const updatePosterZoomAvailability = useCallback(() => {
    const image = posterPreviewImage.current;
    if (!image?.naturalWidth || !image.naturalHeight) return;
    const availableWidth = Math.max(1, window.innerWidth - 48);
    const availableHeight = Math.max(1, window.innerHeight - 112);
    const canZoom = image.naturalWidth > availableWidth || image.naturalHeight > availableHeight;
    setPosterCanZoom(canZoom);
    if (!canZoom) setPosterZoomed(false);
  }, []);

  useEffect(() => {
    if (!posterPreview) return;
    updatePosterZoomAvailability();
    window.addEventListener('resize', updatePosterZoomAvailability);
    return () => window.removeEventListener('resize', updatePosterZoomAvailability);
  }, [posterPreview, updatePosterZoomAvailability]);

  useEffect(() => {
    if (!posterZoomed) return;
    const frame = window.requestAnimationFrame(centerPosterPreview);
    return () => window.cancelAnimationFrame(frame);
  }, [centerPosterPreview, posterZoomed]);

  useEffect(() => {
    if (activeDebugDemo) {
      setFilesystemIssues([]);
      setResolvedTargets({});
      setCheckingPlan(false);
      setPreflightError(undefined);
      return;
    }
    if (!window.mediaRenamer?.preflightRenamePlan || !window.mediaRenamer.resolveRenameCollisions || !renameGroups.length) {
      setFilesystemIssues([]);
      setResolvedTargets({});
      setCheckingPlan(false);
      setPreflightError(undefined);
      return;
    }
    let active = true;
    setCheckingPlan(true);
    setPreflightError(undefined);
    const withTimeout = <T,>(operation: Promise<T>) => Promise.race<T>([
      operation,
      new Promise<never>((_resolve, reject) => window.setTimeout(() => reject(new Error('The filesystem collision check timed out. The disk or network location may be unavailable.')), 15_000)),
    ]);
    withTimeout(window.mediaRenamer.resolveRenameCollisions(renameGroups)).then(async (groups) => {
      const candidates = groups.flatMap((group) => group.items);
      const issues = await withTimeout(window.mediaRenamer!.preflightRenamePlan(candidates));
      if (active) {
        setResolvedTargets(Object.fromEntries(candidates.map((item) => [item.sourcePath, item.targetPath])));
        setFilesystemIssues(issues);
      }
    }).catch((reason) => {
      if (!active) return;
      const message = errorMessage(reason);
      setError(message);
      setPreflightError(message);
      addDebug('error', 'Rename preflight failed', message);
    }).finally(() => { if (active) setCheckingPlan(false); });
    return () => { active = false; };
  }, [activeDebugDemo, addDebug, preflightAttempt, renameGroups]);

  useEffect(() => window.mediaRenamer?.onRenameProgress((progress) => {
    const next: WorkProgress = { operation: progress.operation === 'undo' ? 'Undoing' : 'Renaming', completed: progress.completed, total: progress.total, groupCompleted: progress.groupCompleted, groupTotal: progress.groupTotal, groupIndex: progress.groupIndex, groupsTotal: progress.groupsTotal, file: progress.file, batchPhase: progress.batchPhase, updatedAt: progress.updatedAt ?? Date.now() };
    renameProgressRef.current = next;
    setWork(next);
  }), []);

  useEffect(() => {
    let active = true;
    window.mediaRenamer?.getRenameStatus?.().then((status) => {
      if (!active || !status.running) return;
      recoveredRename.current = true;
      setActiveMediaTab(status.mediaKind);
      setPaths((current) => current.length ? current : status.paths);
      setRenaming(true);
      setRenameControl(status.control);
      setRenameStartedAt(status.startedAt);
      setRenameClock(Date.now());
      const next: WorkProgress = { operation: status.progress.operation === 'undo' ? 'Undoing' : 'Renaming', completed: status.progress.completed, total: status.progress.total, groupCompleted: status.progress.groupCompleted, groupTotal: status.progress.groupTotal, groupIndex: status.progress.groupIndex, groupsTotal: status.progress.groupsTotal, file: status.progress.file, batchPhase: status.progress.batchPhase, updatedAt: status.progress.updatedAt ?? Date.now() };
      renameProgressRef.current = next;
      setWork(next);
      setRenameConfirmationOpen(showRenameProgressModal);
    }).catch((reason) => { if (active) addDebug('warning', 'Could not recover active rename progress', errorMessage(reason)); });
    const unsubscribe = window.mediaRenamer?.onRenameFinished?.((finished) => {
      if (!recoveredRename.current) return;
      recoveredRename.current = false;
      setRenaming(false);
      setRenameControl(undefined);
      setRenameStartedAt(undefined);
      setWork(undefined);
      setRenameConfirmationOpen(false);
      if (finished.result) {
        replaceBatchPaths(finished.result.operation.items, 'forward');
        const deleted = new Set(finished.result.operation.deletedDuplicateFiles);
        setPaths((current) => current.filter((path) => !deleted.has(path)));
        setLastRename(finished.result);
        if (completionReport) setRenameReport({ result: finished.result, moved: finished.moved ?? false });
      } else if (finished.error) setError(finished.error);
    });
    return () => { active = false; unsubscribe?.(); };
  }, [addDebug, completionReport, showRenameProgressModal]);

  useEffect(() => {
    if (!renaming || renameStartedAt === undefined) return;
    setRenameClock(Date.now());
    const timer = window.setInterval(() => setRenameClock(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [renameStartedAt, renaming]);

  useEffect(() => {
    let active = true;
    window.mediaRenamer?.getLastRenameOperation?.().then((operation) => { if (active) setLastRename(operation); }).catch((reason) => {
      if (active) addDebug('warning', 'Could not load rename history', errorMessage(reason));
    });
    return () => { active = false; };
  }, [addDebug]);

  useEffect(() => {
    if (!window.mediaRenamer?.discoverCompanions || !paths.length) {
      setCompanionScan({ byVideo: {}, ambiguous: [] });
      return;
    }
    let active = true;
    window.mediaRenamer.discoverCompanions(paths).then((scan) => {
      if (!active) return;
      setCompanionScan(scan);
      const count = Object.values(scan.byVideo).reduce((total, companions) => total + companions.length, 0);
      if (count) addDebug('success', `Found ${count} companion file${count === 1 ? '' : 's'}`, 'Subtitles, metadata, and episode artwork will follow their parent videos.');
      if (scan.ambiguous.length) addDebug('warning', `${scan.ambiguous.length} ambiguous companion file${scan.ambiguous.length === 1 ? '' : 's'}`, 'Review the competing video names before renaming.');
    }).catch((reason) => {
      if (!active) return;
      const message = errorMessage(reason);
      addDebug('warning', 'Could not scan companion files', message);
    });
    return () => { active = false; };
  }, [addDebug, paths]);

  useEffect(() => {
    if (activeDebugDemo) return;
    window.mediaRenamer?.watchFiles(paths).catch((reason) => addDebug('warning', 'Could not monitor imported files', errorMessage(reason)));
  }, [activeDebugDemo, addDebug, paths]);

  useEffect(() => window.mediaRenamer?.onWatchedFilesChanged((changes) => {
    const moved = new Map(changes.flatMap((change) => change.type === 'moved' ? [[change.previousPath, change.path] as const] : []));
    const deleted = new Set(changes.flatMap((change) => change.type === 'deleted' ? [change.path] : []));
    const nextPath = (filePath: string) => moved.get(filePath) ?? filePath;
    const remapRecord = <T,>(record: Record<string, T>) => Object.fromEntries(Object.entries(record).flatMap(([key, value]) => deleted.has(key) ? [] : [[nextPath(key), value]]));

    for (const filePath of deleted) {
      probeRuns.current[filePath] = (probeRuns.current[filePath] ?? 0) + 1;
      probedPaths.current.delete(filePath);
      const timer = removalTimers.current[filePath];
      if (timer !== undefined) window.clearTimeout(timer);
      delete removalTimers.current[filePath];
      addDebug('warning', `Removed missing file: ${filenameFromPath(filePath)}`, 'The file was deleted outside Media Renamer.');
    }
    for (const [previousPath, filePath] of moved) {
      if (probedPaths.current.delete(previousPath)) probedPaths.current.add(filePath);
      if (probeRuns.current[previousPath] !== undefined) {
        probeRuns.current[filePath] = probeRuns.current[previousPath];
        delete probeRuns.current[previousPath];
      }
      addDebug('info', `Tracked renamed file: ${filenameFromPath(filePath)}`, `Previous path: ${previousPath}`);
    }

    setPaths((current) => [...new Set(current.flatMap((filePath) => deleted.has(filePath) ? [] : [nextPath(filePath)]))]);
    setMatches((current) => current.flatMap((item) => deleted.has(item.path) ? [] : [{ ...item, path: nextPath(item.path), filename: filenameFromPath(nextPath(item.path)), tags: moved.has(item.path) ? parseReleaseTags(nextPath(item.path), releaseAliases) : item.tags }]));
    setTechnicalTags(remapRecord);
    setProbeStates(remapRecord);
    setMatchOverrides(remapRecord);
    setFilenameOverrides(remapRecord);
    setConfirmedPaths((current) => new Set([...current].flatMap((filePath) => deleted.has(filePath) ? [] : [nextPath(filePath)])));
    setRemovingPaths((current) => new Set([...current].flatMap((filePath) => deleted.has(filePath) ? [] : [nextPath(filePath)])));
    setReviewingPath((current) => current && !deleted.has(current) ? nextPath(current) : undefined);
    setPinnedPreviewPath((current) => current && !deleted.has(current) ? nextPath(current) : undefined);
    setBatchRenameCompleted(false);
  }), [addDebug, releaseAliases]);

  useEffect(() => {
    if (activeDebugDemo) return;
    if (!window.mediaRenamer?.probeMedia) return;
    const pending = paths.filter((path) => !probedPaths.current.has(path));
    if (!pending.length) return;
    void inspectMedia(pending);
  }, [activeDebugDemo, inspectMedia, paths]);

  useEffect(() => {
    if (!preferencesOpen && !templateRenameTarget && !refreshConfirmation && !clearConfirmation && !confirmAllOpen && !renameConfirmationOpen && !undoConfirmationOpen && !renameReport && !batchMetadataOpen && !posterPreview && !reviewingPath && !movieReviewPath && !pinnedPreviewPath) return;
    const close = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || renaming || undoing) return;
      if (templateRenameTarget) {
        setTemplateRenameTarget(undefined);
        setTemplateRenameDraft('');
        return;
      }
      setPreferencesOpen(false); setTemplateReferenceOpen(false); setRefreshConfirmation(false); setClearConfirmation(false); setConfirmAllOpen(false); setRenameConfirmationOpen(false); setUndoConfirmationOpen(false); setRenameReport(undefined); setBatchMetadataOpen(false); setPosterPreview(undefined); setPosterZoomed(false); setReviewingPath(undefined); setMovieReviewPath(undefined); setPinnedPreviewPath(undefined);
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [preferencesOpen, templateRenameTarget, refreshConfirmation, clearConfirmation, confirmAllOpen, renameConfirmationOpen, undoConfirmationOpen, renameReport, renaming, undoing, batchMetadataOpen, posterPreview, reviewingPath, movieReviewPath, pinnedPreviewPath]);

  useEffect(() => {
    let active = true;
    window.mediaRenamer?.getDebugEntries().then((initial) => { if (active) setDebugEntries(initial); });
    const unsubscribeEntries = window.mediaRenamer?.onDebugEntries(setDebugEntries);
    const unsubscribeDock = window.mediaRenamer?.onDebugDock(() => setDebugDocked(true));
    return () => { active = false; unsubscribeEntries?.(); unsubscribeDock?.(); };
  }, []);

  useEffect(() => {
    if (activeMediaTab !== 'shows' || !provider?.configured || show || query.trim() || paths.length === 0) return;
    const inferred = inferShowQuery(paths);
    if (!inferred) {
      addDebug('warning', 'Could not infer a show name', 'No supported episode marker or Show/Season/Episode folder structure was found.');
      return;
    }
    addDebug('info', `Inferred show query: ${inferred}`, `Derived from ${paths.length} imported file${paths.length === 1 ? '' : 's'}.`);
    autoSelectResult.current = true;
    setQuery(inferred);
  }, [activeMediaTab, addDebug, paths, provider?.configured, query, show]);

  useEffect(() => {
    if (activeMediaTab !== 'movies' || !provider?.configured || paths.length === 0) return;
    const eligiblePaths = paths.filter((path) => classifyMediaFile(path) !== 'shows');
    const sequence = ++movieBatchSequence.current;
    let cancelled = false;
    setMovieMatches((current) => Object.fromEntries(eligiblePaths.map((path) => {
      const existing = current[path];
      return [path, existing ?? { path, query: inferMovieQuery([path], new Date().getFullYear(), movieVideoRoles) ?? '', candidates: [], status: 'detecting', confidence: 0, reasons: [] }];
    })));
    const pending = pendingMovieDetectionPaths(eligiblePaths, movieMatches);
    if (!pending.length) return;
    setWork({ operation: 'Importing', completed: 0, total: pending.length });
    addDebug('info', `Detecting ${pending.length} movie${pending.length === 1 ? '' : 's'}`, 'Inferring a separate TMDB search from each imported filename.');
    let cursor = 0;
    let completed = 0;
    const detectNext = async () => {
      while (!cancelled) {
        const path = pending[cursor++];
        if (!path) return;
        const role = movieVideoRoles[path] ?? { kind: 'main' };
        const inferredQueries = inferMovieQueryCandidates([path], new Date().getFullYear(), movieVideoRoles);
        const inferred = inferredQueries[0];
        let match: MovieFileMatch;
        if (role.kind === 'sample') {
          match = { path, query: '', candidates: [], status: 'unmatched', confidence: 0, reasons: ['sample video detected'] };
        } else if (!inferred) {
          match = { path, query: '', candidates: [], status: 'unmatched', confidence: 0, reasons: ['could not infer a title'] };
        } else {
          try {
            let matchedQuery = inferred;
            let found: MovieSearchResult[] = [];
            for (const candidateQuery of inferredQueries) {
              matchedQuery = candidateQuery;
              found = await window.mediaRenamer?.searchMovies(candidateQuery) ?? [];
              if (found.length) break;
            }
            match = chooseMovieMatch(path, matchedQuery, found, technicalTags[path]?.durationSeconds);
            const hydrated = new Set<string>();
            if (match.status === 'review' && found.length > 1 && window.mediaRenamer?.getMovie) {
              const leading = await Promise.all(match.candidates.slice(0, 5).map(async (candidate) => {
                try {
                  const details = await window.mediaRenamer!.getMovie(candidate.id, candidate.mediaType);
                  hydrated.add(movieResultKey(candidate));
                  return details;
                } catch { return candidate; }
              }));
              const leadingKeys = new Set(leading.map(movieResultKey));
              const detailedCandidates = [...leading, ...match.candidates.filter((candidate) => !leadingKeys.has(movieResultKey(candidate)))];
              match = chooseMovieMatch(path, matchedQuery, detailedCandidates, technicalTags[path]?.durationSeconds);
            }
            if (match.movie && window.mediaRenamer?.getMovie) {
              const matchedMovie = match.movie;
              try {
                const details = hydrated.has(movieResultKey(matchedMovie)) ? matchedMovie : await window.mediaRenamer.getMovie(matchedMovie.id, matchedMovie.mediaType);
                if (details) match = { ...match, movie: details, candidates: match.candidates.map((candidate) => movieResultKey(candidate) === movieResultKey(details) ? details : candidate) };
              } catch (reason) {
                addDebug('warning', `Could not load artwork for ${matchedMovie.name}`, errorMessage(reason));
              }
            }
          } catch (reason) {
            match = { path, query: inferred, candidates: [], status: 'error', confidence: 0, reasons: ['TMDB search failed'], error: errorMessage(reason) };
          }
        }
        if (cancelled || movieBatchSequence.current !== sequence) return;
        setMovieMatches((current) => current[path] && current[path].status !== 'detecting'
          ? current
          : { ...current, [path]: match });
        completed += 1;
        setWork({ operation: 'Importing', completed, total: pending.length });
        const destination = match.movie ? `${match.movie.name}${match.movie.year ? ` (${match.movie.year})` : ''}` : 'no match';
        addDebug(match.status === 'confident' ? 'success' : match.status === 'review' ? 'warning' : 'error', `${filenameFromPath(path)} → ${destination}`, `${Math.round(match.confidence * 100)}% confidence · ${match.reasons.join(' + ')}`);
      }
    };
    void Promise.all(Array.from({ length: Math.min(3, pending.length) }, () => detectNext())).finally(() => {
      if (!cancelled && movieBatchSequence.current === sequence) setWork(undefined);
    });
    return () => { cancelled = true; };
  // Movie match updates are intentionally excluded: this run owns the paths present when it starts.
  }, [activeMediaTab, addDebug, movieDetectionAttempt, movieVideoRoles, paths, provider?.configured]);

  useEffect(() => {
    setMovieMatches((current) => {
      let changed = false;
      const next = Object.fromEntries(Object.entries(current).map(([path, match]) => {
        const durationSeconds = technicalTags[path]?.durationSeconds;
        if (match.status !== 'review' || !durationSeconds || !match.candidates.some((candidate) => candidate.runtimeMinutes)) return [path, match];
        const recalculated = chooseMovieMatch(path, match.query, match.candidates, durationSeconds);
        const same = recalculated.status === match.status
          && (recalculated.movie ? movieResultKey(recalculated.movie) : '') === (match.movie ? movieResultKey(match.movie) : '')
          && recalculated.confidence === match.confidence
          && recalculated.reasons.join('|') === match.reasons.join('|');
        if (!same) changed = true;
        return [path, same ? match : recalculated];
      }));
      return changed ? next : current;
    });
  }, [technicalTags]);

  useEffect(() => {
    setMatchOverrides({});
    setConfirmedPaths(new Set());
    setHeldConfirmationPaths(new Set());
    setReviewingPath(undefined);
    setPinnedPreviewPath(undefined);
  }, [episodes, matchConfidenceThreshold, titleMatching]);

  useEffect(() => {
    if (websiteScreenshotMode) {
      setMatches(WEBSITE_SCREENSHOT_PATHS.map((path, index): FileMatch => ({
        path,
        filename: filenameFromPath(path),
        tags: parseReleaseTags(path, releaseAliases),
        match: {
          episode: WEBSITE_SCREENSHOT_EPISODES[[9, 10, 15][index]],
          score: [0.98, 0.96, 0.92][index],
          reasons: index === 2 ? ['episode title'] : ['season and episode number'],
        },
        alternatives: [],
        status: 'confident',
      })));
      setConfirmedPaths(new Set(WEBSITE_SCREENSHOT_PATHS));
      setWork(undefined);
      return;
    }
    if (activeMediaTab === 'movies') {
      setMatchOverrides({});
      setConfirmedPaths(new Set());
      setHeldConfirmationPaths(new Set());
      setReviewingPath(undefined);
      setPinnedPreviewPath(undefined);
      setMatches(paths.flatMap((path) => {
        const match = movieMatches[path];
        return match ? [{
        path,
        filename: filenameFromPath(path),
        tags: parseReleaseTags(path, releaseAliases),
        match: match.movie ? { episode: { id: match.movie.id, season: 0, number: 0, title: match.movie.name }, score: match.confidence, reasons: match.reasons } : undefined,
        alternatives: [],
        status: match.status === 'confident' ? 'confident' : match.status === 'review' ? 'review' : 'unmatched',
      } satisfies FileMatch] : [];
      }));
      return;
    }
    if (paths.length === 0 || episodes.length === 0) {
      setMatches([]);
      setMatchOverrides({});
      setConfirmedPaths(new Set());
      setHeldConfirmationPaths(new Set());
      setReviewingPath(undefined);
      setPinnedPreviewPath(undefined);
      setWork(undefined);
      return;
    }

    let worker: Worker | undefined;
    // ffprobe jobs finish in small bursts; wait briefly so duration updates trigger one rematch instead of one worker per file.
    const start = window.setTimeout(() => {
      worker = new Worker(new URL('./workers/matchWorker.ts', import.meta.url), { type: 'module' });
      setWork({ operation: 'Importing', completed: 0, total: paths.length });
      addDebug('info', `Matching ${paths.length} file${paths.length === 1 ? '' : 's'}`, `Comparing against ${episodes.length} episodes in a background worker.`);
      worker.onmessage = (event: MessageEvent<{ type: 'progress'; completed: number; total: number } | { type: 'complete'; matches: FileMatch[] }>) => {
        if (event.data.type === 'progress') {
          setWork({ operation: 'Importing', completed: event.data.completed, total: event.data.total });
        } else {
          setMatches(event.data.matches);
          for (const item of event.data.matches) {
            const score = Math.round((item.match?.score ?? 0) * 100);
            const target = item.match ? `${candidateLabel(item.match)} ${candidateTitle(item.match)}` : 'no episode';
            const evidence = item.match?.reasons.length ? item.match.reasons.join('; ') : 'no sufficiently strong matching evidence';
            if (item.status === 'confident') addDebug('success', `Accepted ${item.filename} → ${target}`, `${score}% confidence: ${evidence}.`);
            else if (item.status === 'review') addDebug('warning', `Review ${item.filename} → ${target}`, `${score}% confidence: ${evidence}. Manual confirmation is required.`);
            else addDebug('error', `Rejected ${item.filename}`, `${score}% confidence: ${evidence}.`);
          }
          setWork(undefined);
          worker?.terminate();
        }
      };
      worker.onerror = () => {
        setError('The file matching worker stopped unexpectedly.');
        addDebug('error', 'File matching worker stopped unexpectedly');
        setWork(undefined);
        worker?.terminate();
      };
      worker.postMessage({ paths, episodes, titleMatching: effectiveTitleMatching, confidenceThreshold: effectiveConfidenceThreshold / 100, showTitle: show?.name, durationsByPath: Object.fromEntries(paths.map((path) => [path, technicalTags[path]?.durationSeconds])), embeddedTitlesByPath: Object.fromEntries(paths.map((path) => [path, technicalTags[path]?.embeddedTitle])) });
    }, 120);
    return () => { window.clearTimeout(start); worker?.terminate(); };
  }, [activeMediaTab, addDebug, movieMatches, paths, releaseAliases, episodes, show?.name, technicalTags, effectiveTitleMatching, effectiveConfidenceThreshold, websiteScreenshotMode]);

  useEffect(() => {
    const trimmed = query.trim();
    if (activeMediaTab !== 'shows' || !provider?.configured || trimmed.length < 2 || (show?.name && trimmed === show.name)) {
      searchSequence.current += 1;
      setResults([]);
      setSearching(false);
      return;
    }
    const sequence = ++searchSequence.current;
    const timer = window.setTimeout(async () => {
      setSearching(true);
      setError(undefined);
      addDebug('info', `Searching for “${trimmed}”`);
      try {
        const found = await window.mediaRenamer?.searchShows(trimmed) ?? [];
        if (searchSequence.current === sequence) {
          addDebug(found.length ? 'success' : 'warning', `Search returned ${found.length} result${found.length === 1 ? '' : 's'}`, found.length ? found.slice(0, 5).map((item) => `${item.name}${item.year ? ` (${item.year})` : ''}`).join(', ') : `No provider result matched “${trimmed}”.`);
          if (autoSelectResult.current && found[0]) {
            autoSelectResult.current = false;
            const requestedSeasons = requestedEpisodeSeasons(paths);
            const candidateDetails = requestedSeasons.length && window.mediaRenamer?.getShow
              ? (await Promise.all(found.slice(0, 5).map((candidate) => window.mediaRenamer!.getShow(candidate.id, language).catch(() => undefined)))).filter((candidate): candidate is ShowDetails => Boolean(candidate))
              : [];
            if (searchSequence.current !== sequence) return;
            const automaticResult = seasonCompatibleShow(found, candidateDetails, requestedSeasons) ?? found[0];
            const seasonReason = requestedSeasons.length ? ` Preferring a result with season ${requestedSeasons.join(', ')} from the imported filenames.` : '';
            addDebug('info', `Automatically selecting ${automaticResult.name}`, `Selected from the show name inferred from the imported files.${seasonReason}`);
            void selectShow(automaticResult);
          } else {
            setActiveSearchResult(-1);
            setResults(found);
          }
        }
      } catch (reason) {
        if (searchSequence.current === sequence) {
          const message = errorMessage(reason);
          setError(message);
          addDebug('error', `Search failed for “${trimmed}”`, message);
        }
      } finally {
        if (searchSequence.current === sequence) setSearching(false);
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [activeMediaTab, addDebug, paths, provider?.configured, query, show?.name]);

  useEffect(() => {
    if (!movieReviewPath || !provider?.configured) return;
    const trimmed = movieReviewQuery.trim();
    if (trimmed.length < 2) {
      movieReviewSequence.current += 1;
      setMovieReviewResults([]);
      setMovieReviewSearching(false);
      return;
    }
    const sequence = ++movieReviewSequence.current;
    const timer = window.setTimeout(async () => {
      setMovieReviewSearching(true);
      setMovieReviewError(undefined);
      try {
        const found = await window.mediaRenamer?.searchMovies(trimmed) ?? [];
        if (movieReviewSequence.current !== sequence) return;
        setMovieReviewResults(found);
        setMovieReviewSelection((current) => found.some((movie) => movieResultKey(movie) === current) ? current : found[0] ? movieResultKey(found[0]) : undefined);
        addDebug(found.length ? 'success' : 'warning', `Movie review search returned ${found.length} result${found.length === 1 ? '' : 's'}`, `Query: “${trimmed}”.`);
      } catch (reason) {
        if (movieReviewSequence.current === sequence) setMovieReviewError(errorMessage(reason));
      } finally {
        if (movieReviewSequence.current === sequence) setMovieReviewSearching(false);
      }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [addDebug, movieReviewPath, movieReviewQuery, provider?.configured]);

  async function selectShow(result: ShowSearchResult, episodeAgent: ShowMetadataAgent = showMetadataAgent) {
    setActiveSearchResult(-1);
    const sequence = ++seasonSequence.current;
    setQuery(result.name);
    autoSelectResult.current = false;
    setResults([]);
    setError(undefined);
    setLoadingEpisodes(true);
    addDebug('info', `Loading ${result.name}`, `${episodeAgent === 'tvdb-aired' ? 'TVDB aired order' : 'TMDB aired order'} selected for episode numbering and titles.`);
    try {
      const details = await window.mediaRenamer?.getShow(result.id, language);
      if (!details) {
        addDebug('error', `Could not load ${result.name}`, 'The metadata provider returned no show details.');
        return;
      }
      let tvdbId = details.tvdbId ?? result.tvdbId;
      if (episodeAgent === 'tvdb-aired' && !tvdbId) {
        const resolved = await window.mediaRenamer?.resolveTvdbSeries({ name: details.name, year: details.year, language });
        tvdbId = resolved?.id;
        if (resolved) addDebug('info', 'Resolved missing TVDB cross-reference', `${resolved.name}${resolved.year ? ` (${resolved.year})` : ''} · TVDB ${resolved.id}.`);
      }
      if (episodeAgent === 'tvdb-aired' && !tvdbId) {
        let tvdbCandidates: ShowSearchResult[];
        try {
          tvdbCandidates = await window.mediaRenamer?.searchTvdbShows(details.name, language) ?? [];
        } catch (reason) {
          const message = errorMessage(reason);
          if (/no handler registered for ['"]metadata:search-tvdb-series['"]/i.test(message)) {
            throw new Error('Media Renamer was updated while it was running. Restart the app, then select this show again to load the TVDB fallback results.');
          }
          throw reason;
        }
        if (seasonSequence.current !== sequence) return;
        const automaticCandidate = automaticTvdbFallback(tvdbCandidates, details.name, details.year);
        if (automaticCandidate) {
          tvdbId = automaticCandidate.tvdbId ?? automaticCandidate.id.replace(/^tvdb-/, '');
          addDebug('info', `Resolved TVDB identity for ${details.name}`, `${automaticCandidate.name}${automaticCandidate.year ? ` (${automaticCandidate.year})` : ''} · TVDB ${tvdbId}.`);
        } else if (tvdbCandidates.length > 1) {
          searchSequence.current += 1;
          setShow(undefined);
          setEpisodes([]);
          setActiveSearchResult(-1);
          setResults(tvdbCandidates);
          setError(undefined);
          addDebug('warning', `Choose the TVDB match for ${details.name}`, `${tvdbCandidates.length} TVDB candidate${tvdbCandidates.length === 1 ? '' : 's'} found after the TMDB result had no usable TVDB cross-reference.`);
          return;
        }
        if (!tvdbId) throw new Error(`No TVDB series matched ${details.name}. Refine the show title and try again.`);
      }
      const episodeLoad = await loadShowEpisodesWithFallback(
        { agent: episodeAgent, tmdbId: details.id, tvdbId, seasons: details.seasons.map((season) => season.number), language },
        async (request) => await window.mediaRenamer?.getShowEpisodes(request) ?? [],
      );
      const loadedEpisodes = episodeLoad.episodes;
      const resolvedEpisodeAgent = episodeLoad.agent;
      if (seasonSequence.current === sequence) {
        const sortedEpisodes = loadedEpisodes.slice().sort((left, right) => left.season - right.season || left.number - right.number);
        const seasonNumbers = [...new Set(sortedEpisodes.map((episode) => episode.season))];
        const seasons = seasonNumbers.map((number) => {
          const existing = details.seasons.find((season) => season.number === number);
          return { number, name: existing?.name ?? (number === 0 ? 'Specials' : `Season ${number}`), episodeCount: sortedEpisodes.filter((episode) => episode.season === number).length, airDate: existing?.airDate };
        });
        const resolvedDetails = { ...details, tvdbId: episodeLoad.tvdbId, seasons };
        setShow(resolvedDetails);
        setQuery(resolvedDetails.name);
        setActiveShowMetadataAgent(resolvedEpisodeAgent);
        setEpisodes(sortedEpisodes);
        const missingSeasons = requestedEpisodeSeasons(paths).filter((season) => !seasonNumbers.includes(season));
        if (missingSeasons.length) {
          setError(`${details.name} does not contain season ${missingSeasons.join(', ')} required by the imported filenames. Choose a different show result or episode order.`);
        }
        addDebug('success', `Loaded ${details.name}`, `${sortedEpisodes.length} ${resolvedEpisodeAgent === 'tvdb-aired' ? 'TVDB' : 'TMDB'} episodes across ${seasons.length} seasons.`);
      }
    } catch (reason) {
      if (seasonSequence.current === sequence) {
        const message = errorMessage(reason);
        setError(message);
        setShow(undefined);
        setEpisodes([]);
        addDebug('error', `Could not load ${result.name}`, message);
      }
    } finally {
      if (seasonSequence.current === sequence) setLoadingEpisodes(false);
    }
  }

  function openMovieMatchReview(path: string) {
    const match = movieMatches[path];
    const inferred = inferMovieQuery([path], new Date().getFullYear(), movieVideoRoles) ?? filenameFromPath(path).replace(/\.[^.]+$/, '').replace(/[._-]+/g, ' ');
    setMovieReviewPath(path);
    setMovieReviewQuery(match?.query || inferred);
    setMovieReviewResults(match?.candidates ?? []);
    setMovieReviewSelection(match?.movie ? movieResultKey(match.movie) : match?.candidates[0] ? movieResultKey(match.candidates[0]) : undefined);
    setMovieReviewError(undefined);
  }

  function forceMovieMatchReview(path: string) {
    const inferred = inferMovieQuery([path], new Date().getFullYear(), movieVideoRoles) ?? filenameFromPath(path).replace(/\.[^.]+$/, '').replace(/[._-]+/g, ' ');
    const provisional: MovieFileMatch = { path, query: inferred, candidates: [], status: 'unmatched', confidence: 0, reasons: ['manually classified as a movie'] };
    setForcedMoviePaths((current) => new Set(current).add(path));
    setMovieMatches((current) => ({ ...current, [path]: provisional }));
    setMovieReviewPath(path);
    setMovieReviewQuery(inferred);
    setMovieReviewResults([]);
    setMovieReviewSelection(undefined);
    setMovieReviewError(undefined);
    addDebug('info', `Treating ${filenameFromPath(path)} as a movie`, 'The automatic TV classification was overridden for this imported file.');
  }

  async function confirmMovieReview(selection = movieReviewSelection) {
    if (!movieReviewPath || !selection) return;
    const result = movieReviewResults.find((movie) => movieResultKey(movie) === selection);
    if (!result) return;
    setMovieReviewLoading(true);
    setMovieReviewError(undefined);
    try {
      const details = await window.mediaRenamer?.getMovie(result.id, result.mediaType);
      if (!details) throw new Error('The metadata provider returned no movie details.');
      setMovieMatches((current) => ({ ...current, [movieReviewPath]: manuallySelectMovie(current[movieReviewPath] ?? { path: movieReviewPath, query: movieReviewQuery, candidates: [], status: 'review', confidence: 0, reasons: [] }, details) }));
      addDebug('success', `Matched ${filenameFromPath(movieReviewPath)} → ${details.name}`, `${details.year ?? 'Release year unknown'} · manually selected TMDB movie.`);
      setMovieReviewPath(undefined);
    } catch (reason) {
      const message = errorMessage(reason);
      setMovieReviewError(message);
      addDebug('error', `Could not load ${result.name}`, message);
    } finally {
      setMovieReviewLoading(false);
    }
  }

  function clearShowSearch() {
    searchSequence.current += 1;
    seasonSequence.current += 1;
    autoSelectResult.current = false;
    setQuery('');
    setResults([]);
    setActiveSearchResult(-1);
    setSearching(false);
    if (activeMediaTab === 'shows') {
      setShow(undefined);
      setEpisodes([]);
      setLoadingEpisodes(false);
    }
    searchInput.current?.focus();
  }

  function addImportedPaths(imported: string[]): void {
    const metadataAlreadyChosen = Boolean(show || query.trim() || results.length || searching || movieReviewPath || Object.keys(movieMatches).length);
    if (paths.length === 0 && !metadataAlreadyChosen) {
      const inferredKind = classifyMediaBatch(imported);
      if (inferredKind) {
        if (inferredKind !== activeMediaTab) switchMediaTab(inferredKind);
        addDebug('info', `Detected a ${inferredKind === 'movies' ? 'movie' : 'TV'} batch`, inferredKind === 'movies'
          ? 'Movie-style title, year, and release metadata were found without episode markers.'
          : 'Season, episode, special, or anime episode markers were found.');
      } else addDebug('info', 'Batch type was ambiguous', `Keeping the current ${activeMediaTab === 'movies' ? 'Movies' : 'TV'} mode.`);
    }
    setPaths((current) => [...new Set([...current, ...imported])]);
  }

  async function addFiles() {
    try {
      const selected = await window.mediaRenamer?.pickFiles();
      if (selected?.length) {
        setBatchRenameCompleted(false);
        addImportedPaths(selected);
        addDebug('success', `Added ${selected.length} file${selected.length === 1 ? '' : 's'}`, 'Supported video files were queued for matching.');
      } else addDebug('info', 'File selection cancelled');
    } catch (reason) {
      const message = errorMessage(reason);
      setError(message);
      addDebug('error', 'Could not add files', message);
    }
  }

  async function addFolders() {
    setWork({ operation: 'Scanning', completed: 0, total: 0 });
    setError(undefined);
    addDebug('info', 'Waiting for folder selection');
    try {
      const selected = await window.mediaRenamer?.pickFolders();
      if (selected?.length) {
        setBatchRenameCompleted(false);
        addImportedPaths(selected);
        addDebug('success', `Folder scan found ${selected.length} video file${selected.length === 1 ? '' : 's'}`, 'Subdirectories were included; unsupported files and symbolic links were ignored.');
      } else {
        setWork(undefined);
        addDebug('info', 'Folder selection cancelled or contained no supported videos');
      }
    } catch (reason) {
      const message = errorMessage(reason);
      setError(message);
      setWork(undefined);
      addDebug('error', 'Folder scan failed', message);
    }
  }

  async function chooseBaseFolder(kind: 'TV' | 'Movie' | 'Log') {
    try {
      const selected = await window.mediaRenamer?.pickDestinationFolder(kind);
      if (selected) {
        (kind === 'TV' ? setTvBaseFolder : kind === 'Movie' ? setMovieBaseFolder : setRenameLogFolder)(selected);
        if (kind !== 'Log') {
          const mediaKind: SavedLibraryRoot['kind'] = kind === 'TV' ? 'shows' : 'movies';
          setSavedLibraryRoots((current) => [{ id: `${mediaKind}:${selected}`, kind: mediaKind, name: pathLeaf(selected), path: selected, updatedAt: Date.now() }, ...current.filter((root) => root.path !== selected || root.kind !== mediaKind)].slice(0, 100));
        }
      }
    } catch (reason) {
      const message = errorMessage(reason);
      setError(message);
      addDebug('error', `Could not choose ${kind} base folder`, message);
    }
  }

  async function chooseExtensionFolder(extensionId: string, settingKey: string, pickerKind: 'TV' | 'Movie') {
    try {
      const selected = await window.mediaRenamer?.pickDestinationFolder(pickerKind);
      if (!selected) return;
      setExtensionPreferences((current) => ({
        ...current,
        [extensionId]: {
          ...current[extensionId],
          enabled: current[extensionId]?.enabled ?? false,
          settings: { ...(current[extensionId]?.settings ?? {}), [settingKey]: selected },
        },
      }));
    } catch (reason) {
      const message = errorMessage(reason);
      setError(message);
      addDebug('error', 'Could not choose extension destination', message);
    }
  }

  async function saveExtensionSecret(extensionId: string, settingKey: string, label: string, draft: string) {
    const value = draft.trim();
    if (!value || !window.mediaRenamer?.setExtensionSecret) return;
    try {
      await window.mediaRenamer.setExtensionSecret(extensionId, settingKey, value);
      setExtensionSecretStatuses((current) => ({ ...current, [`${extensionId}:${settingKey}`]: { available: true, saved: true } }));
      setExtensionSecretDrafts((current) => ({ ...current, [`${extensionId}:${settingKey}`]: '' }));
      addDebug('success', `${label} saved securely`);
    } catch (reason) {
      const message = errorMessage(reason);
      setError(message);
      addDebug('error', `Could not save ${label}`, message);
    }
  }

  async function deleteExtensionSecret(extensionId: string, settingKey: string, label: string) {
    try {
      await window.mediaRenamer?.deleteExtensionSecret(extensionId, settingKey);
      setExtensionSecretStatuses((current) => ({ ...current, [`${extensionId}:${settingKey}`]: { available: true, saved: false } }));
      addDebug('info', `${label} removed`);
    } catch (reason) {
      const message = errorMessage(reason);
      setError(message);
      addDebug('error', `Could not remove ${label}`, message);
    }
  }

  async function publishExtensionStatistics(extensionId: string) {
    const existingTimer = extensionPublishTimers.current[extensionId];
    if (existingTimer) clearTimeout(existingTimer);
    setExtensionPublishStates((current) => ({ ...current, [extensionId]: { status: 'publishing', message: 'Publishing statistics…' } }));
    try {
      const count = await window.mediaRenamer?.publishExtensionStatistics(extensionId) ?? 0;
      const message = `Published current statistics to Home Assistant`;
      setExtensionPublishStates((current) => ({ ...current, [extensionId]: { status: 'success', message } }));
      addDebug('success', `${message} (${count} adapter${count === 1 ? '' : 's'})`);
    } catch (reason) {
      const message = errorMessage(reason);
      setExtensionPublishStates((current) => ({ ...current, [extensionId]: { status: 'error', message } }));
      setError(message);
      addDebug('error', 'Could not publish extension statistics', message);
    }
    extensionPublishTimers.current[extensionId] = setTimeout(() => {
      setExtensionPublishStates((current) => {
        const next = { ...current };
        delete next[extensionId];
        return next;
      });
      delete extensionPublishTimers.current[extensionId];
    }, 8_000);
  }

  async function addExtension() {
    if (!window.mediaRenamer?.installExtension) return;
    setExtensionOperation(true);
    try {
      const extension = await window.mediaRenamer.installExtension();
      if (!extension) return;
      await refreshExtensions();
      addDebug('success', `Installed ${extension.name}`, `${extension.id} v${extension.version}`);
    } catch (reason) {
      const message = errorMessage(reason);
      setError(message);
      addDebug('error', 'Could not install extension', message);
    } finally {
      setExtensionOperation(false);
    }
  }

  async function removeExtension(extension: InstalledExtension) {
    if (!extension.canUninstall || !window.mediaRenamer?.uninstallExtension) return;
    if (!window.confirm(`Uninstall ${extension.name}? Its saved settings will also be removed.`)) return;
    setExtensionOperation(true);
    try {
      await window.mediaRenamer.uninstallExtension(extension.id);
      setExtensionPreferences((current) => Object.fromEntries(Object.entries(current).filter(([id]) => id !== extension.id)));
      await refreshExtensions();
      addDebug('success', `Uninstalled ${extension.name}`);
    } catch (reason) {
      const message = errorMessage(reason);
      setError(message);
      addDebug('error', 'Could not uninstall extension', message);
    } finally {
      setExtensionOperation(false);
    }
  }

  function saveTemplateFavourite(mediaKind: MediaTab) {
    const template = mediaKind === 'shows' ? episodeTemplate : movieTemplate;
    if (mediaKind === 'shows' ? formatError : movieFormatError) return;
    const automaticName = episodeTemplateFavouriteName({ name: '', template });
    setSavedEpisodeTemplates((current) => current.some((item) => item.mediaKind === mediaKind && item.template === template)
      ? current
      : [{ id: crypto.randomUUID(), name: '', mediaKind, template, updatedAt: Date.now() }, ...current].slice(0, 100));
    addDebug('success', `Saved ${mediaKind === 'shows' ? 'episode' : 'movie'} template “${automaticName}”`, 'The name is generated from its fields until you choose a custom one.');
  }

  function renameEpisodeTemplateFavourite(favourite: SavedEpisodeTemplate) {
    setTemplateRenameTarget(favourite);
    setTemplateRenameDraft(favourite.name);
  }

  function saveEpisodeTemplateFavouriteName() {
    if (!templateRenameTarget) return;
    const name = templateRenameDraft.trim();
    setSavedEpisodeTemplates((current) => current.map((item) => item.id === templateRenameTarget.id ? { ...item, name, updatedAt: Date.now() } : item));
    setTemplateRenameTarget(undefined);
    setTemplateRenameDraft('');
  }

  function updateEpisodeTemplateFavourite(favourite: SavedEpisodeTemplate) {
    const template = favourite.mediaKind === 'shows' ? episodeTemplate : movieTemplate;
    if (favourite.mediaKind === 'shows' ? formatError : movieFormatError) return;
    setSavedEpisodeTemplates((current) => current.map((item) => item.id === favourite.id ? { ...item, template, updatedAt: Date.now() } : item));
    addDebug('success', `Updated template “${episodeTemplateFavouriteName(favourite)}”`, 'The favourite now uses the current editor contents.');
  }

  function saveCurrentQueue() {
    if (!paths.length) return;
    const suggested = `${activeMediaTab === 'movies' ? 'Movie' : 'TV'} batch ${new Date().toLocaleDateString()}`;
    const name = window.prompt('Name this reusable batch queue', suggested)?.trim();
    if (!name) return;
    setSavedBatchQueues((current) => [{ id: crypto.randomUUID(), name, mediaType: activeMediaTab, paths: [...paths], updatedAt: Date.now() }, ...current].slice(0, 100));
    addDebug('success', `Saved batch queue “${name}”`, `${paths.length} source file${paths.length === 1 ? '' : 's'} can be loaded again from Preferences.`);
  }

  function loadSavedQueue(queue: SavedBatchQueue) {
    clearBatch();
    if (queue.mediaType !== activeMediaTab) switchMediaTab(queue.mediaType);
    window.setTimeout(() => {
      setBatchRenameCompleted(false);
      setPaths(queue.paths);
      addDebug('success', `Loaded batch queue “${queue.name}”`, `${queue.paths.length} saved source file${queue.paths.length === 1 ? '' : 's'} queued for matching.`);
    }, 0);
    setPreferencesOpen(false);
  }

  async function addDroppedItems(files: FileList) {
    const dropped = [...files].map((file) => window.mediaRenamer?.pathForFile(file)).filter((value): value is string => Boolean(value));
    if (!dropped.length) {
      addDebug('warning', 'Dropped items could not be read', 'Electron did not expose filesystem paths for these items.');
      return;
    }
    setWork({ operation: 'Scanning', completed: 0, total: 0 });
    setError(undefined);
    addDebug('info', `Scanning ${dropped.length} dropped item${dropped.length === 1 ? '' : 's'}`, 'Folders will be searched recursively.');
    try {
      const expanded = await window.mediaRenamer?.expandPaths(dropped) ?? [];
      if (expanded.length) {
        setBatchRenameCompleted(false);
        addImportedPaths(expanded);
        addDebug('success', `Drop scan found ${expanded.length} video file${expanded.length === 1 ? '' : 's'}`, 'Unsupported files and symbolic links were ignored.');
      } else {
        setWork(undefined);
        addDebug('warning', 'No supported video files found in dropped items');
      }
    } catch (reason) {
      const message = errorMessage(reason);
      setError(message);
      setWork(undefined);
      addDebug('error', 'Drop scan failed', message);
    }
  }

  async function exportPlan() {
    if (!window.mediaRenamer?.exportRenamePlan || !paths.length || checkingPlan || preflightError) return;
    try {
      const exportedPath = await window.mediaRenamer.exportRenamePlan({ ...preflightPlan, generatedAt: new Date().toISOString() });
      if (exportedPath) addDebug('success', 'Exported rename plan', exportedPath);
      else addDebug('info', 'Rename plan export cancelled');
    } catch (reason) {
      const message = errorMessage(reason);
      setError(message);
      addDebug('error', 'Could not export rename plan', message);
    }
  }

  function loadDebugDemo() {
    if (parsedDebugDemo.errors.length || !parsedDebugDemo.items.length) return;
    clearBatch();
    const demoPaths = parsedDebugDemo.items.map((item, index) => `/Media Renamer Demo/Row ${String(index + 1).padStart(2, '0')}/${item.sourceName}`);
    const companionsByVideo: CompanionScan['byVideo'] = {};
    for (const [index, path] of demoPaths.entries()) {
      const item = parsedDebugDemo.items[index];
      companionsByVideo[path] = Array.from({ length: item.sidecars }, (_, sidecarIndex) => ({
        path: `/Media Renamer Demo/Row ${String(index + 1).padStart(2, '0')}/${item.sourceName.replace(/\.[^.]+$/, '')}.${sidecarIndex ? `commentary-${sidecarIndex + 1}` : 'en'}.srt`,
        suffix: sidecarIndex ? `.commentary-${sidecarIndex + 1}.srt` : '.en.srt',
        kind: 'subtitle' as const,
      }));
    }
    setActiveMediaTab(debugDemoKind);
    setPaths(demoPaths);
    setTechnicalTags({});
    setProbeStates(Object.fromEntries(demoPaths.map((path) => [path, 'complete' as const])));
    setCompanionScan({ byVideo: companionsByVideo, ambiguous: [] });
    setMoveFiles(true);
    setShow(undefined);
    setEpisodes([]);
    setMatches([]);
    setConfirmedPaths(new Set());
    setMovieMatches({});
    setQuery('');
    setActiveDebugDemo({ mediaKind: debugDemoKind, items: parsedDebugDemo.items, paths: demoPaths, stepMilliseconds: debugDemoStepMilliseconds });
    setPreferencesOpen(false);
    addDebug('info', `Loaded ${parsedDebugDemo.items.length}-row debug demo`, `${debugDemoKind === 'shows' ? 'TVDB show matching' : 'TMDB movie matching'} will use the fake filenames · ${debugDemoStepMilliseconds} ms per move step · no filesystem access`);
  }

  async function executeDebugDemo() {
    if (!activeDebugDemo || !executableGroups.length || renaming) return;
    const wait = () => new Promise<void>((resolve) => window.setTimeout(resolve, activeDebugDemo.stepMilliseconds));
    debugDemoStopRequested.current = false;
    setRenaming(true);
    setFailedRenameGroupIndex(undefined);
    setRenameControl(undefined);
    setRenameStartedAt(Date.now());
    setRenameClock(Date.now());
    setError(undefined);
    setRenameConfirmationOpen(showRenameProgressModal);
    const total = executableFileCount;
    let completed = 0;
    try {
      let progress: WorkProgress = { operation: 'Renaming', completed, total, groupsTotal: executableGroups.length, batchPhase: 'preparing', updatedAt: Date.now() };
      renameProgressRef.current = progress;
      setWork(progress);
      await wait();
      for (const [groupIndex, group] of executableGroups.entries()) {
        const scenario = activeDebugDemo.items[groupIndex];
        const video = group.items[0];
        if (!scenario || !video || debugDemoStopRequested.current) break;
        const phases: RenameFileProgressView['phase'][] = scenario.moveMethod === 'rename' ? ['preparing', 'renaming'] : ['preparing', 'copying', 'flushing', 'publishing', 'removing-source'];
        for (const phase of phases) {
          const fractions = phase === 'copying' ? [.15, .55, 1] : [1];
          for (const fraction of fractions) {
            if (debugDemoStopRequested.current) break;
            progress = { operation: 'Renaming', completed, total, groupIndex, groupsTotal: executableGroups.length, groupCompleted: Math.min(group.items.length, fraction), groupTotal: group.items.length, batchPhase: 'processing', file: { phase, sourcePath: video.sourcePath, targetPath: video.targetPath, fraction, bytesCopied: phase === 'copying' ? Math.round(2_000_000_000 * fraction) : undefined, totalBytes: phase === 'copying' || phase === 'flushing' ? 2_000_000_000 : undefined }, updatedAt: Date.now() };
            renameProgressRef.current = progress;
            setWork(progress);
            await wait();
          }
          if (scenario.failurePhase === phase) throw new Error(`Simulated ${phase.replace('-', ' ')} failure for ${scenario.sourceName}`);
          if (debugDemoStopRequested.current) break;
        }
        if (debugDemoStopRequested.current) break;
        completed += group.items.length;
      }
      if (!debugDemoStopRequested.current) {
        progress = { operation: 'Renaming', completed: total, total, groupsTotal: executableGroups.length, batchPhase: 'finalising', updatedAt: Date.now() };
        renameProgressRef.current = progress;
        setWork(progress);
        await wait();
        setBatchRenameCompleted(true);
        addDebug('success', 'Debug rename simulation completed', `${activeDebugDemo.items.length} demo row${activeDebugDemo.items.length === 1 ? '' : 's'} exercised; no files were changed.`);
      } else addDebug('warning', 'Debug rename simulation stopped', 'The simulated operation stopped after the current step. No files were changed.');
      setRenameConfirmationOpen(false);
    } catch (reason) {
      setFailedRenameGroupIndex(renameProgressRef.current?.groupIndex);
      const message = errorMessage(reason);
      setError(message);
      addDebug('error', 'Debug rename simulation failed', message);
    } finally {
      setRenaming(false);
      setRenameControl(undefined);
      setRenameStartedAt(undefined);
      setWork(undefined);
      renameProgressRef.current = undefined;
    }
  }

  async function executeRenames() {
    if (activeDebugDemo) return executeDebugDemo();
    if (!window.mediaRenamer?.executeRenamePlan || !executableGroups.length || preflightPlan.blockedCount || checkingPlan || preflightError || renaming) return;
    const preparedChime = completionChime ? prepareCompletionChime(palette) : undefined;
    const preparedErrorChime = completionChime ? prepareErrorChime(palette) : undefined;
    setRenaming(true);
    setFailedRenameGroupIndex(undefined);
    setRenameControl(undefined);
    setRenameStartedAt(Date.now());
    setRenameClock(Date.now());
    setError(undefined);
    const initialProgress: WorkProgress = { operation: 'Renaming', completed: 0, total: executableFileCount + generatedSidecars.length, groupsTotal: executableGroups.length, batchPhase: 'preparing' };
    renameProgressRef.current = initialProgress;
    setWork(initialProgress);
    setRenameConfirmationOpen(showRenameProgressModal);
    addDebug('info', `Renaming ${executableFileCount} file${executableFileCount === 1 ? '' : 's'}`, `${executableGroups.length} ${activeMediaTab === 'movies' ? 'movie' : 'episode'}${executableGroups.length === 1 ? '' : 's'} passed preflight.`);
    try {
      const stagedSidecars = generatedSidecars.length && window.mediaRenamer.stageGeneratedSidecars
        ? await window.mediaRenamer.stageGeneratedSidecars(generatedSidecars)
        : [];
      const groupedSidecars = new Map<number, typeof stagedSidecars>();
      const ungroupedSidecars: typeof stagedSidecars = [];
      for (const sidecar of stagedSidecars) {
        if (sidecar.groupIndex !== undefined && executableGroups[sidecar.groupIndex]) groupedSidecars.set(sidecar.groupIndex, [...(groupedSidecars.get(sidecar.groupIndex) ?? []), sidecar]);
        else ungroupedSidecars.push(sidecar);
      }
      const originalTargets = new Map(renameGroups.flatMap((group) => group.items.map((item) => [item.sourcePath, item.targetPath] as const)));
      const executionGroups = executableGroups.flatMap((group, progressGroupIndex) => [
        { items: [...group.items], originalItems: group.items.map((item) => ({ ...item, targetPath: originalTargets.get(item.sourcePath) ?? item.targetPath })), progressGroupIndex, deleteDuplicate: duplicateFileAction !== 'rename' && group.items.some((item) => originalTargets.get(item.sourcePath) !== item.targetPath) },
        ...(groupedSidecars.get(progressGroupIndex) ?? []).map((sidecar) => ({ items: [{ sourcePath: sidecar.sourcePath, targetPath: sidecar.targetPath }], progressGroupIndex })),
      ]);
      executionGroups.push(...ungroupedSidecars.map((sidecar, index) => ({ items: [{ sourcePath: sidecar.sourcePath, targetPath: sidecar.targetPath }], progressGroupIndex: executableGroups.length + index })));
      const progressGroupTotals = executionGroups.reduce<number[]>((totals, group) => {
        totals[group.progressGroupIndex] = (totals[group.progressGroupIndex] ?? 0) + group.items.length;
        return totals;
      }, []);
      const firstGroupTotal = progressGroupTotals[0];
      if (firstGroupTotal) {
        const progress: WorkProgress = { operation: 'Renaming', completed: 0, total: executionGroups.reduce((total, group) => total + group.items.length, 0), groupsTotal: progressGroupTotals.filter(Boolean).length, batchPhase: 'preparing' };
        renameProgressRef.current = progress;
        setWork(progress);
      }
      const preferredLogDirectory = renameLogFolder || (activeMediaTab === 'movies' ? movieBaseFolder : tvBaseFolder) || undefined;
      const result = await window.mediaRenamer.executeRenamePlan(executionGroups, {
        clearSourceJunk: moveFiles && clearSourceJunk,
        removeEmptySourceParents: moveFiles && removeEmptySourceParents,
        createExternalLog: createExternalRenameLog,
        externalLogDirectory: createExternalRenameLog ? preferredLogDirectory : undefined,
        mediaKind: activeMediaTab,
        moveFiles,
        completionNotification,
        duplicateFileAction,
      });
      const removedDirectoryCount = result.operation.removedSourceDirectories?.length ?? 0;
      const removedJunkCount = result.operation.removedSourceJunkFiles?.length ?? 0;
      const resultLabel = result.operation.status === 'undone' ? 'Rename cancelled and undone' : result.operation.status === 'stopped' ? 'Rename stopped' : result.operation.status === 'failed' ? 'Rename failed; completed files kept' : `Renamed ${result.operation.items.length} file${result.operation.items.length === 1 ? '' : 's'}`;
      addDebug(result.operation.status === 'completed' ? 'success' : result.operation.status === 'failed' ? 'error' : 'warning', resultLabel, `${result.operation.failure ? `${result.operation.failure} · ` : ''}Undo log: ${result.logPath}${result.operation.externalLogPath ? ` · Saved log: ${result.operation.externalLogPath}` : ''}${removedJunkCount ? ` · Cleared ${removedJunkCount} junk file${removedJunkCount === 1 ? '' : 's'}` : ''}${removedDirectoryCount ? ` · Removed ${removedDirectoryCount} empty source folder${removedDirectoryCount === 1 ? '' : 's'}` : ''}`);
      for (const warning of result.operation.sourceDirectoryCleanupWarnings ?? []) addDebug('warning', 'Source folder was kept', warning);
      if (result.operation.externalLogWarning) addDebug('warning', 'Could not save operation log', result.operation.externalLogWarning);
      const renamedVideos = new Set(result.operation.status === 'undone' ? [] : result.operation.items.filter((item) => isVideoPath(item.sourcePath)).map((item) => item.sourcePath));
      const deleted = new Set(result.operation.deletedDuplicateFiles);
      const entireBatchRenamed = paths.length > 0 && paths.every((path) => renamedVideos.has(path) || deleted.has(path));
      setLastRename(result);
      if (completionReport) setRenameReport({ result, moved: moveFiles });
      if (result.operation.status === 'completed') {
        preparedChime?.play();
        preparedErrorChime?.dispose();
      } else if (result.operation.status === 'failed') {
        preparedChime?.dispose();
        preparedErrorChime?.play();
        setError(result.operation.failure ?? 'A file could not be renamed. Completed files were kept.');
      } else {
        preparedChime?.dispose();
        preparedErrorChime?.dispose();
      }
      if (result.operation.status === 'undone') setBatchRenameCompleted(false);
      else if (entireBatchRenamed && autoClearCompletedBatch) clearBatch();
      else {
        replaceBatchPaths(result.operation.items, 'forward');
        setBatchRenameCompleted(entireBatchRenamed);
      }
      if (deleted.size) setPaths((current) => current.filter((path) => !deleted.has(path)));
      setRenameConfirmationOpen(false);
    } catch (reason) {
      setFailedRenameGroupIndex(renameProgressRef.current?.groupIndex);
      preparedChime?.dispose();
      preparedErrorChime?.play();
      const message = errorMessage(reason);
      setError(message);
      addDebug('error', 'Rename operation failed', message);
    } finally {
      setRenaming(false);
      setRenameControl(undefined);
      setRenameStartedAt(undefined);
      setWork(undefined);
      renameProgressRef.current = undefined;
    }
  }

  function setCompletionChimeEnabled(enabled: boolean) {
    setCompletionChime(enabled);
    if (enabled) prepareCompletionChime(palette)?.play();
  }

  async function testSystemNotification(kind: 'success' | 'stopped' | 'error') {
    setDebugTestResult(undefined);
    if (typeof window.mediaRenamer?.showTestNotification !== 'function') {
      setDebugTestResult({ status: 'error', message: 'Notification tests are unavailable in the loaded app runtime. Restart Media Renamer to load the updated system bridge.' });
      return;
    }
    try {
      const shown = await window.mediaRenamer.showTestNotification(kind);
      setDebugTestResult(shown
        ? { status: 'success', message: `${kind[0].toUpperCase()}${kind.slice(1)} notification sent.` }
        : { status: 'warning', message: 'System notifications are not supported in this environment.' });
    } catch (reason) {
      setDebugTestResult({ status: 'error', message: `Notification test failed: ${errorMessage(reason)}` });
    }
  }

  async function controlActiveRename(control: 'stop' | 'undo') {
    if (activeDebugDemo && renaming && !renameControl) {
      debugDemoStopRequested.current = true;
      setRenameControl(control);
      return;
    }
    if (!renaming || renameControl || !window.mediaRenamer?.controlRename) return;
    setRenameControl(control);
    try {
      const accepted = await window.mediaRenamer.controlRename(control);
      if (!accepted) setRenameControl(undefined);
    } catch (reason) {
      setRenameControl(undefined);
      addDebug('error', `Could not ${control} rename`, errorMessage(reason));
    }
  }

  function replaceBatchPaths(items: Array<{ sourcePath: string; targetPath: string }>, direction: 'forward' | 'backward') {
    const replacements = new Map(items.map((item) => direction === 'forward' ? [item.sourcePath, item.targetPath] : [item.targetPath, item.sourcePath]));
    const remapRecord = <T,>(record: Record<string, T>) => Object.fromEntries(Object.entries(record).map(([key, value]) => [replacements.get(key) ?? key, value]));
    setTechnicalTags(remapRecord);
    setProbeStates(remapRecord);
    setMetadataOverrides(remapRecord);
    setFilenameOverrides(remapRecord);
    probedPaths.current = new Set([...probedPaths.current].map((item) => replacements.get(item) ?? item));
    probeRuns.current = Object.fromEntries(Object.entries(probeRuns.current).map(([key, value]) => [replacements.get(key) ?? key, value]));
    setPaths((current) => current.length
      ? current.map((item) => replacements.get(item) ?? item)
      : items.filter((item) => isVideoPath(direction === 'forward' ? item.targetPath : item.sourcePath)).map((item) => direction === 'forward' ? item.targetPath : item.sourcePath));
  }

  async function undoLastRename() {
    if (!lastRename || !['completed', 'stopped', 'failed'].includes(lastRename.operation.status) || !window.mediaRenamer?.undoRenameOperation || undoing || renaming) return;
    setUndoing(true);
    setError(undefined);
    setWork({ operation: 'Undoing', completed: 0, total: lastRename.operation.items.length });
    addDebug('info', `Undoing ${lastRename.operation.items.length} file operation${lastRename.operation.items.length === 1 ? '' : 's'}`, `Operation log: ${lastRename.logPath}`);
    try {
      const result = await window.mediaRenamer.undoRenameOperation(lastRename.operation.id);
      replaceBatchPaths(result.operation.items, 'backward');
      setBatchRenameCompleted(false);
      setLastRename(result);
      setUndoConfirmationOpen(false);
      addDebug('success', `Restored ${result.operation.items.length} file${result.operation.items.length === 1 ? '' : 's'}`, 'The batch now points to the original file locations.');
    } catch (reason) {
      const message = errorMessage(reason);
      setError(message);
      addDebug('error', 'Undo operation failed', message);
    } finally {
      setUndoing(false);
      setWork(undefined);
    }
  }

  function clearBatch() {
    for (const timer of Object.values(removalTimers.current)) window.clearTimeout(timer);
    removalTimers.current = {};
    for (const path of paths) probeRuns.current[path] = (probeRuns.current[path] ?? 0) + 1;
    probedPaths.current.clear();
    setPaths([]);
    setActiveDebugDemo(undefined);
    searchSequence.current += 1;
    seasonSequence.current += 1;
    autoSelectResult.current = false;
    setQuery('');
    setResults([]);
    setSearching(false);
    setShow(undefined);
    setMovieMatches({});
    setForcedMoviePaths(new Set());
    setMovieReviewPath(undefined);
    setMovieReviewQuery('');
    setMovieReviewResults([]);
    setMovieReviewSelection(undefined);
    setMetadataOverrides({});
    setEditingMetadataPath(undefined);
    setMetadataDraft(undefined);
    setFilenameOverrides({});
    setEditingFilenamePath(undefined);
    setFilenameDraft('');
    setEpisodes([]);
    setLoadingEpisodes(false);
    setMatches([]);
    setMatchOverrides({});
    setConfirmedPaths(new Set());
    setHeldConfirmationPaths(new Set());
    setTechnicalTags({});
    setCompanionScan({ byVideo: {}, ambiguous: [] });
    setProbeStates({});
    setFilesystemIssues([]);
    setSourceOverride('auto');
    setAiUpscaleOverride('auto');
    setBatchReleaseOverrides({});
    setWork(undefined);
    renameProgressRef.current = undefined;
    setFailedRenameGroupIndex(undefined);
    setBatchMetadataOpen(false);
    setReviewingPath(undefined);
    setPinnedPreviewPath(undefined);
    setRemovingPaths(new Set());
    setBatchRenameCompleted(false);
    setClearConfirmation(false);
    setConfirmAllOpen(false);
    addDebug('info', 'Cleared imported media', `${paths.length} file${paths.length === 1 ? '' : 's'} removed from the current batch. No files were changed on disk.`);
  }

  function finishRemovingFile(path: string) {
    probeRuns.current[path] = (probeRuns.current[path] ?? 0) + 1;
    probedPaths.current.delete(path);
    const withoutPath = <T,>(record: Record<string, T>) => Object.fromEntries(Object.entries(record).filter(([key]) => key !== path));
    setPaths((current) => current.filter((item) => item !== path));
    setTechnicalTags(withoutPath);
    setProbeStates(withoutPath);
    setMatchOverrides(withoutPath);
    setMovieMatches(withoutPath);
    setForcedMoviePaths((current) => { const next = new Set(current); next.delete(path); return next; });
    setMetadataOverrides(withoutPath);
    setFilenameOverrides(withoutPath);
    setConfirmedPaths((current) => { const next = new Set(current); next.delete(path); return next; });
    setHeldConfirmationPaths((current) => { const next = new Set(current); next.delete(path); return next; });
    if (reviewingPath === path) setReviewingPath(undefined);
    if (movieReviewPath === path) { setMovieReviewPath(undefined); setMovieReviewResults([]); setMovieReviewSelection(undefined); }
    if (editingMetadataPath === path) { setEditingMetadataPath(undefined); setMetadataDraft(undefined); }
    if (editingFilenamePath === path) { setEditingFilenamePath(undefined); setFilenameDraft(''); }
    if (pinnedPreviewPath === path) setPinnedPreviewPath(undefined);
    setRemovingPaths((current) => { const next = new Set(current); next.delete(path); return next; });
    delete removalTimers.current[path];
    addDebug('info', `Removed ${filenameFromPath(path)} from the batch`, 'The source file was not changed on disk.');
  }

  function removeFileFromBatch(path: string) {
    if (removalTimers.current[path] !== undefined) return;
    setBatchRenameCompleted(false);
    setRemovingPaths((current) => new Set(current).add(path));
    removalTimers.current[path] = window.setTimeout(() => finishRemovingFile(path), 360);
  }

  function startFilenameEditing(path: string, targetName: string) {
    const extension = filenameFromPath(path).match(/(\.[^.]+)$/)?.[1] ?? '';
    setEditingFilenamePath(path);
    setFilenameDraft(extension && targetName.endsWith(extension) ? targetName.slice(0, -extension.length) : targetName);
    setFilenameDraftError(undefined);
  }

  function cancelFilenameEditing() {
    setEditingFilenamePath(undefined);
    setFilenameDraft('');
    setFilenameDraftError(undefined);
  }

  function saveFilenameEditing(path: string) {
    const extension = filenameFromPath(path).match(/(\.[^.]+)$/)?.[1] ?? '';
    const stem = filenameDraft.trim();
    const targetName = `${stem}${extension}`;
    const problem = filenameProblem(targetName);
    if (!stem || problem) {
      setFilenameDraftError(problem ?? 'The filename cannot be empty.');
      return;
    }
    setFilenameOverrides((current) => ({ ...current, [path]: targetName }));
    addDebug('success', `Updated proposed filename for ${filenameFromPath(path)}`, targetName);
    cancelFilenameEditing();
  }

  function openMetadataEditor(path: string) {
    const saved = metadataOverrides[path];
    if (saved) {
      setMetadataDraft({ ...structuredClone(saved), aiUpscale: saved.aiUpscale ?? saved.flags.split(',').map((flag) => flag.trim()).includes('AI Upscale'), extensionBooleans: saved.extensionBooleans ?? {} });
      setEditingMetadataPath(path);
      return;
    }
    const item = matchesByPath.get(path);
    const movie = movieMatches[path]?.movie;
    const matchedEpisodes = item?.match ? candidateEpisodes(item.match) : [];
    if (activeMediaTab === 'movies' ? !movie : !show || !matchedEpisodes.length) return;
    const tags = applyReleaseOverrides(applyBatchReleaseMetadata({ ...parseReleaseTags(path, releaseAliases), ...technicalTags[path] }, batchReleaseOverrides), {
      source: sourceOverride === 'auto' ? undefined : sourceOverride,
      aiUpscale: aiUpscaleOverride === 'auto' ? undefined : aiUpscaleOverride === 'on',
    });
    const edition = activeMediaTab === 'movies' && movie ? parseMovieEdition(path, movie.name, movie.year, releaseAliases).edition : tags.edition;
    setMetadataDraft({
      name: activeMediaTab === 'movies' ? movie!.name : show!.name,
      year: String((activeMediaTab === 'movies' ? movie!.year : show!.year) ?? ''),
      providerId: activeMediaTab === 'movies' ? movie!.id : show!.tvdbId ?? '',
      episodes: activeMediaTab === 'shows' ? matchedEpisodes.map((episode) => ({ id: episode.id, season: String(episode.season), number: String(episode.number), title: episode.title })) : [],
      edition: edition ?? '',
      resolution: tags.resolution ?? '',
      source: tags.source,
      aiUpscale: tags.flags.includes('AI Upscale'),
      videoCodec: tags.videoCodec ?? '',
      audioCodec: tags.audioCodec ?? '',
      channels: tags.channels ?? '',
      webOrigin: tags.webOrigin ?? '',
      webOriginShort: tags.webOriginShort ?? '',
      group: tags.group ?? '',
      flags: tags.flags.join(', '),
      extensionBooleans: {},
    });
    setEditingMetadataPath(path);
  }

  function saveMetadataEditor() {
    if (!editingMetadataPath || !metadataDraft || validateMediaMetadata(metadataDraft, activeMediaTab === 'movies')) return;
    setMetadataOverrides((current) => ({ ...current, [editingMetadataPath]: structuredClone(metadataDraft) }));
    addDebug('success', `Updated metadata for ${filenameFromPath(editingMetadataPath)}`, 'Filename and destination previews were recalculated from the manual values.');
    setEditingMetadataPath(undefined);
    setMetadataDraft(undefined);
  }

  function confirmSuggestedMatch(path: string) {
    if (activeMediaTab === 'movies') {
      const match = movieMatches[path];
      if (!match?.movie || match.status !== 'review') return;
      setMovieMatches((current) => ({ ...current, [path]: confirmSuggestedMovie(current[path]) }));
      addDebug('success', `Confirmed ${filenameFromPath(path)} → ${match.movie.name}${match.movie.year ? ` (${match.movie.year})` : ''}`, match.reasons.join('; ') || 'Accepted the suggested movie.');
      return;
    }
    const item = matchesByPath.get(path);
    if (!item?.match) return;
    rememberMatchDecision(path, item.match);
    setConfirmedPaths((current) => new Set(current).add(path));
    setHeldConfirmationPaths((current) => new Set(current).add(path));
    addDebug('success', `Confirmed ${item.filename} → ${candidateLabel(item.match)} ${candidateTitle(item.match)}`, item.match.reasons.join('; ') || 'Accepted the suggested match.');
  }

  function confirmAllSuggestedMatches() {
    if (!confirmablePaths.length) return;
    if (activeMediaTab === 'movies') {
      setMovieMatches((current) => Object.fromEntries(Object.entries(current).map(([path, match]) => [path, confirmablePaths.includes(path) ? confirmSuggestedMovie(match) : match])));
    } else {
      setSavedMatchDecisions((current) => confirmablePaths.reduce((next, path) => {
        const candidate = matchesByPath.get(path)?.match;
        return candidate && showMatchDecisionId ? saveMatchDecision(next, showMatchDecisionId, path, candidate) : next;
      }, current));
      setConfirmedPaths((current) => new Set([...current, ...confirmablePaths]));
      setHeldConfirmationPaths(new Set());
    }
    addDebug('success', `Confirmed ${confirmablePaths.length} suggested ${activeMediaTab === 'movies' ? 'movie' : 'episode'} match${confirmablePaths.length === 1 ? '' : 'es'}`, confirmationBlockers.length ? `${confirmationBlockers.length} file${confirmationBlockers.length === 1 ? '' : 's'} still require manual matching.` : 'All currently suggested matches were accepted.');
    setConfirmAllResult({ confirmed: confirmablePaths.length, remaining: confirmationBlockers });
  }

  function reviewFromConfirmation(path: string) {
    setConfirmAllOpen(false);
    setConfirmAllResult(undefined);
    if (activeMediaTab === 'movies') {
      if (deferredMoviePaths.has(path)) forceMovieMatchReview(path);
      else openMovieMatchReview(path);
    }
    else openMatchReview(path);
  }

  function openMatchReview(path: string) {
    const item = matchesByPath.get(path);
    setReviewingPath(path);
    setReviewSearch('');
    setReviewCandidate(item?.match);
    setReviewSelectionAnchor(item?.match ? candidateEpisodes(item.match)[0]?.id : undefined);
  }

  function selectReviewEpisode(event: React.MouseEvent<HTMLButtonElement>, candidate: MatchCandidate, index: number) {
    const result = updateEpisodeReviewSelection(reviewCandidate, reviewCandidates, candidate.episode.id, {
      toggle: event.metaKey || event.ctrlKey,
      range: event.shiftKey,
      anchorId: reviewSelectionAnchor ?? reviewCandidates[index]?.episode.id,
    });
    setReviewCandidate(result.candidate);
    setReviewSelectionAnchor(result.anchorId);
  }

  function confirmMatchReview(candidate = reviewCandidate) {
    if (!reviewingPath || !candidate) return;
    rememberMatchDecision(reviewingPath, candidate);
    setMatchOverrides((current) => ({ ...current, [reviewingPath]: candidate }));
    setConfirmedPaths((current) => new Set(current).add(reviewingPath));
    addDebug('success', `Confirmed ${filenameFromPath(reviewingPath)} → ${candidateLabel(candidate)} ${candidateTitle(candidate)}`, candidate.reasons.join('; ') || 'Manually confirmed.');
    setReviewingPath(undefined);
  }

  function rememberMatchDecision(path: string, candidate: MatchCandidate) {
    if (!showMatchDecisionId) return;
    setSavedMatchDecisions((current) => saveMatchDecision(current, showMatchDecisionId, path, candidate));
  }

  function seasonHeading(number: number): string {
    const season = show?.seasons.find((item) => item.number === number);
    return formatSeasonLabel(season?.name, number);
  }

  function beginDockResize(event: ReactPointerEvent<HTMLDivElement>) {
    event.preventDefault();
    const startX = event.clientX;
    const startY = event.clientY;
    const startSize = dockSizes[dockPosition];
    const move = (moveEvent: PointerEvent) => {
      const rawSize = dockPosition === 'bottom'
        ? startSize + startY - moveEvent.clientY
        : dockPosition === 'left'
          ? startSize + moveEvent.clientX - startX
          : startSize + startX - moveEvent.clientX;
      const maximum = dockPosition === 'bottom' ? window.innerHeight - 300 : window.innerWidth - 560;
      setDockSizes((current) => ({ ...current, [dockPosition]: Math.max(170, Math.min(maximum, rawSize)) }));
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop, { once: true });
  }

  function switchMediaTab(tab: MediaTab) {
    if (tab === activeMediaTab) return;
    searchSequence.current += 1;
    autoSelectResult.current = false;
    setActiveMediaTab(tab);
    setQuery(tab === 'movies' ? '' : show?.name ?? '');
    setResults([]);
    setSearching(false);
    setError(undefined);
    setReviewingPath(undefined);
    setMovieReviewPath(undefined);
    setMovieReviewResults([]);
    setPinnedPreviewPath(undefined);
  }

  const activeTitle = activeMediaTab === 'shows' ? show : undefined;
  const selectablePalettes = availablePalettes(seasonalDate, developerMode);
  const metadataDraftError = metadataDraft ? validateMediaMetadata(metadataDraft, activeMediaTab === 'movies') : undefined;
  const metadataDraftExtensionFields = editingMetadataPath && metadataDraft ? (() => {
    const draftMovie = movieMatches[editingMetadataPath]?.movie;
    const context: ExtensionMediaContext | undefined = activeMediaTab === 'movies' && draftMovie
      ? { kind: 'movie', id: metadataDraft.providerId.trim() || draftMovie.id, name: metadataDraft.name.trim(), year: optionalMetadataNumber(metadataDraft.year), genreIds: draftMovie.genreIds, originalLanguage: draftMovie.originalLanguage, originCountries: draftMovie.originCountries }
      : activeMediaTab === 'shows' && show
        ? { kind: 'show', id: show.id, name: metadataDraft.name.trim(), year: optionalMetadataNumber(metadataDraft.year), genreIds: show.genreIds, originalLanguage: show.originalLanguage, originCountries: show.originCountries }
        : undefined;
    return resolveExtensionMetadataBooleanFields(context, extensionPreferences, installedExtensions);
  })() : [];
  const metadataDraftFieldChecked = (field: typeof metadataDraftExtensionFields[number]) =>
    metadataDraft?.extensionBooleans[field.id] ?? automaticMetadataBoolean(field, extensionPreferences[field.extensionId]?.settings, editingMetadataPath ? technicalTags[editingMetadataPath]?.sizeBytes : undefined);
  const metadataDraftPreview = editingMetadataPath && metadataDraft && !metadataDraftError ? (() => {
    const extension = filenameFromPath(editingMetadataPath).match(/(\.[^.]+)$/)?.[1] ?? '';
    const draftTags = {
      source: metadataDraft.source,
      edition: metadataDraft.edition.trim() || undefined,
      resolution: metadataDraft.resolution.trim() || undefined,
      videoCodec: metadataDraft.videoCodec.trim() || undefined,
      audioCodec: metadataDraft.audioCodec.trim() || undefined,
      channels: metadataDraft.channels.trim() || undefined,
      webOrigin: metadataDraft.webOrigin.trim() || undefined,
      webOriginShort: metadataDraft.webOriginShort.trim() || undefined,
      group: metadataDraft.group.trim() || undefined,
      flags: [...metadataDraft.flags.split(',').map((flag) => flag.trim()).filter((flag) => Boolean(flag) && flag !== 'AI Upscale'), ...(metadataDraft.aiUpscale ? ['AI Upscale'] : [])],
    };
    const tokens = metadataDraftExtensionFields.filter(metadataDraftFieldChecked).map((field) => field.filenameToken);
    if (activeMediaTab === 'movies') return movieFormatError ? undefined : appendFilenameTokens(formatMovieFilename(movieTemplate, metadataDraft.name.trim(), optionalMetadataNumber(metadataDraft.year), draftTags, extension, metadataDraft.providerId.trim() || undefined), tokens);
    const draftEpisodes = metadataDraft.episodes.map((episode) => ({ id: episode.id, season: Number(episode.season), number: Number(episode.number), title: episode.title.trim() }));
    return formatError ? undefined : appendFilenameTokens(formatEpisodeFilename(episodeTemplate, metadataDraft.name.trim(), optionalMetadataNumber(metadataDraft.year), draftEpisodes, draftTags, extension, metadataDraft.providerId.trim() || undefined), tokens);
  })() : undefined;

  const renameCompleted = work?.completed ?? 0;
  const renameCompletedFiles = Math.floor(renameCompleted);
  const renameTotal = work?.total ?? executableFileCount;
  const renamePercent = renameTotal > 0 ? Math.min(100, Math.round((renameCompleted / renameTotal) * 100)) : 0;
  const groupCompleted = work?.groupCompleted ?? 0;
  const groupCompletedFiles = Math.floor(groupCompleted);
  const groupTotal = work?.groupTotal ?? 0;
  const groupPercent = groupTotal > 0 ? Math.min(100, Math.round((groupCompleted / groupTotal) * 100)) : 0;

  useEffect(() => {
    const eligible = work?.operation === 'Renaming' && groupTotal > 1;
    if (!eligible) {
      setGroupProgressVisible(false);
      return;
    }
    if (groupCompleted < groupTotal) {
      setGroupProgressVisible(true);
      return;
    }
    const timeout = window.setTimeout(() => setGroupProgressVisible(false), GROUP_PROGRESS_COMPLETION_HOLD_MS);
    return () => window.clearTimeout(timeout);
  }, [groupCompleted, groupTotal, work?.operation]);
  useEffect(() => {
    if (renaming && !showRenameProgressModal) setRenameConfirmationOpen(false);
  }, [renaming, showRenameProgressModal]);
  const renameElapsed = renameStartedAt === undefined ? 0 : Math.max(0, renameClock - renameStartedAt);
  const estimatedRenameTotal = renameCompleted > 0 && work?.operation !== 'Undoing' ? (renameElapsed / renameCompleted) * renameTotal : undefined;
  const estimatedRenameRemaining = estimatedRenameTotal === undefined ? undefined : Math.max(0, estimatedRenameTotal - renameElapsed);
  const renameProgressIdle = work?.updatedAt === undefined ? 0 : Math.max(0, renameClock - work.updatedAt);
  const renameFileStage = work?.file ? renameFileProgressPresentation(work.file, renameProgressIdle) : undefined;
  const renameBatchPhase = work?.operation === 'Renaming' ? work.batchPhase ?? 'processing' : undefined;
  const renameBatchLabel = renameBatchPhase === 'preparing' ? 'Preparing' : renameBatchPhase === 'finalising' ? 'Finalising' : renameBatchPhase === 'processing' ? 'Processing' : undefined;
  const reportOperation = renameReport?.result.operation;
  const reportWarnings = (reportOperation?.sourceDirectoryCleanupWarnings?.length ?? 0) + (reportOperation?.externalLogWarning ? 1 : 0);

  return (
    <div className={`app-shell platform-${window.mediaRenamer?.platform ?? 'web'} ${debugDocked ? `debug-docked dock-${dockPosition}` : ''} ${preferencesOpen ? 'preferences-open' : ''}`} style={{ '--debug-size': `${dockSizes[dockPosition]}px` } as CSSProperties}>
      <header className="topbar">
        <div className="brand"><span className="brand-mark"><Tv size={18} /></span> Media Renamer <span className="beta">ALPHA</span></div>
        <nav><button className={activeMediaTab === 'shows' ? 'nav-active' : ''} aria-pressed={activeMediaTab === 'shows'} onClick={() => switchMediaTab('shows')}><Tv size={15}/> {t('nav.tv')}</button><button className={activeMediaTab === 'movies' ? 'nav-active' : ''} aria-pressed={activeMediaTab === 'movies'} onClick={() => switchMediaTab('movies')}><Film size={15}/> {t('nav.movies')}</button></nav>
        <div className="topbar-actions">
          <button className={`icon-button ${preferencesOpen ? 'active' : ''}`} aria-label={preferencesOpen ? 'Close preferences' : 'Open preferences'} title={preferencesOpen ? 'Close preferences' : 'Preferences'} onClick={() => { if (preferencesOpen) { setPreferencesOpen(false); setTemplateReferenceOpen(false); } else { setPreferenceMediaTab(activeMediaTab); setPreferencesOpen(true); } }}><Settings size={18}/></button>
          {developerMode && <button className={`icon-button ${debugDocked ? 'active' : ''}`} aria-label="Toggle docked debug console" title="Toggle debug console" onClick={() => { if (debugDocked) setDebugDocked(false); else { setDebugDocked(true); void window.mediaRenamer?.dockDebugConsole(); } }}><SquareTerminal size={18}/></button>}
        </div>
      </header>
      <SeasonalEffects palette={palette}/>

      <main>
        <section className="hero">
          <div className="show-identity">
            {activeTitle?.posterUrl && <button className="show-poster-button" aria-label={`View full poster for ${activeTitle.name}`} title="View full poster" onClick={() => openArtworkPreview(activeTitle.posterUrl!, activeTitle.name, activeTitle.year, 'poster')}><img className="show-poster" src={activeTitle.posterUrl} alt=""/></button>}
            <div>
              <p className="eyebrow">{activeMediaTab === 'movies' ? 'MOVIE BATCH' : t('hero.activeShow')}</p>
              {activeTitle?.logoUrl && <button className="show-logo-button" aria-label={`View full clearart for ${activeTitle.name}`} title="View full clearart" onClick={() => openArtworkPreview(resolvedTheme === 'light' ? activeTitle.lightBackgroundLogoUrl ?? activeTitle.logoUrl! : activeTitle.logoUrl!, activeTitle.name, activeTitle.year, 'clearart')}><ContrastAwareLogo
                className="show-logo"
                src={resolvedTheme === 'light' ? activeTitle.lightBackgroundLogoUrl ?? activeTitle.logoUrl : activeTitle.logoUrl}
                alt={`${activeTitle.name}${activeTitle.year ? ` (${activeTitle.year})` : ''}`}
                theme={resolvedTheme}
              /></button>}
              {!activeTitle?.logoUrl && <h1>{activeMediaTab === 'movies' ? `${paths.length} imported movie${paths.length === 1 ? '' : 's'}` : activeTitle ? <>{activeTitle.name} {activeTitle.year && <span>({activeTitle.year})</span>}</> : t('hero.chooseShow')}</h1>}
              <p>{activeMediaTab === 'movies' ? paths.length ? `${movieMatchCounts.ready} matched · ${movieMatchCounts.review} review · ${movieMatchCounts.unmatched} unmatched${movieMatchCounts.deferred ? ` · ${movieMatchCounts.deferred} deferred to TV` : ''}${movieMatchCounts.detecting ? ` · ${movieMatchCounts.detecting} detecting` : ''}` : 'Add movie files to detect each title independently' : show ? `${episodes.length} episodes · ${show.seasons.length} seasons · ${activeShowMetadataAgent === 'tvdb-aired' ? 'TVDB' : 'TMDB'}` : `Search for a show · episodes from ${showMetadataAgent === 'tvdb-aired' ? 'TVDB' : 'TMDB'}`}</p>
            </div>
          </div>
          {activeMediaTab === 'shows' ? <div className="show-search">
            <div className="search"><Search size={17}/><input ref={searchInput} role="combobox" aria-autocomplete="list" aria-controls="media-search-results" aria-expanded={results.length > 0} aria-activedescendant={activeSearchResult >= 0 ? `media-search-result-${activeSearchResult}` : undefined} aria-label="Search TV shows" value={query} onChange={(event) => { autoSelectResult.current = false; setActiveSearchResult(-1); setQuery(event.target.value); if (event.target.value !== show?.name) { seasonSequence.current += 1; setShow(undefined); setEpisodes([]); setLoadingEpisodes(false); } }} onKeyDown={(event) => {
              if (!results.length) return;
              if (event.key === 'ArrowDown') { event.preventDefault(); setActiveSearchResult((current) => current < results.length - 1 ? current + 1 : 0); }
              else if (event.key === 'ArrowUp') { event.preventDefault(); setActiveSearchResult((current) => current > 0 ? current - 1 : results.length - 1); }
              else if (event.key === 'Enter' && activeSearchResult >= 0) { event.preventDefault(); void selectShow(results[activeSearchResult]); }
            }} placeholder="Show name, tvdb-482771, or tmdb-…" autoComplete="off"/>{searching && <LoaderCircle className="spin" size={16}/>}{query ? <button className="search-clear" aria-label="Clear show search" title="Clear search" onClick={clearShowSearch}><X size={15}/></button> : !searching && <kbd>⌘ K</kbd>}</div>
            <AnimatedPresence show={results.length > 0} className="search-results-presence"><div className="search-results" id="media-search-results" role="listbox" aria-label="TV show search results">
              {results.map((result, index) => <button ref={(element) => { searchResultButtons.current[index] = element; }} id={`media-search-result-${index}`} role="option" aria-selected={activeSearchResult === index} className={activeSearchResult === index ? 'active' : ''} key={result.id} onMouseEnter={() => setActiveSearchResult(index)} onClick={() => void selectShow(result)}>
                {result.posterUrl ? <img src={result.posterUrl} alt=""/> : <span className="poster-placeholder"><Tv size={18}/></span>}
                <span><strong>{result.name}</strong><small>{result.year ?? 'Year unknown'}{result.id.startsWith('tvdb-') ? ' · TVDB' : ''}</small></span>
              </button>)}
            </div></AnimatedPresence>
          </div> : <div className="movie-search-hint"><ListChecks size={16}/><span><strong>Per-file movie matching</strong><small>Use the Match button on a row to search and replace its result.</small></span></div>}
        </section>

        <AnimatedPresence show={Boolean(provider && !provider.configured)} className="notice-presence"><div className="notice"><AlertCircle size={17}/><span><strong>TMDB access needed.</strong> Check the metadata Worker or TMDB credentials in Preferences &gt; API keys.</span></div></AnimatedPresence>
        <AnimatedPresence show={Boolean(activeMediaTab === 'shows' && provider && !provider.tvdbConfigured)} className="notice-presence"><div className="notice"><AlertCircle size={17}/><span><strong>TVDB credentials are required for show sorting.</strong> Configure an eligible TVDB API key in the active metadata mode so episode numbers always match Plex TVDB ordering.</span></div></AnimatedPresence>
        <AnimatedPresence show={Boolean(error)} className="notice-presence"><div className="notice error"><AlertCircle size={17}/><span>{error}</span></div></AnimatedPresence>

        <section className="workflow">
          <aside className="episode-panel panel">
            <div className="panel-heading">
              <div><p className="eyebrow">{activeMediaTab === 'movies' ? t('prefs.movies').toUpperCase() : t('panel.episodes')}</p><h2>{activeMediaTab === 'movies' ? selectedMovie ? 'Movie details' : 'Batch status' : show ? `${show.seasons.length} seasons` : t('panel.selectShow')}</h2></div>
              {activeMediaTab === 'shows' && show && <span className="count">{episodes.length}</span>}
              {activeMediaTab === 'movies' && <span className="count">{paths.length}</span>}
            </div>
            <div className={`episode-list ${selectedMovie ? 'has-movie-detail' : ''}`}>
              {activeMediaTab === 'movies' ? selectedMovie ? <article className="movie-detail" aria-label={`Selected movie: ${selectedMovie.name}`}>
                {selectedMovie.backgroundUrl && <div
                  className="movie-detail-backdrop"
                  style={{ backgroundImage: `url(${selectedMovie.backgroundUrl})` }}
                />}
                <div className="movie-detail-artwork">{selectedMovie.posterUrl ? <button className="movie-detail-artwork-button poster" aria-label={`View full poster for ${selectedMovie.name}`} title="View full poster" onClick={() => openArtworkPreview(selectedMovie.posterUrl!, selectedMovie.name, selectedMovie.year, 'poster')}><img className="movie-detail-poster" src={selectedMovie.posterUrl} alt=""/></button> : <span className="movie-detail-poster placeholder"><Film size={24}/></span>}{selectedMovie.logoUrl ? <button className="movie-detail-artwork-button clearart" aria-label={`View full clearart for ${selectedMovie.name}`} title="View full clearart" onClick={() => openArtworkPreview(resolvedTheme === 'light' ? selectedMovie.lightBackgroundLogoUrl ?? selectedMovie.logoUrl! : selectedMovie.logoUrl!, selectedMovie.name, selectedMovie.year, 'clearart')}><ContrastAwareLogo className="movie-detail-logo" src={resolvedTheme === 'light' ? selectedMovie.lightBackgroundLogoUrl ?? selectedMovie.logoUrl : selectedMovie.logoUrl} alt={selectedMovie.name} theme={resolvedTheme}/></button> : <strong>{selectedMovie.name}</strong>}</div>
                <div className="movie-detail-copy"><span>{[selectedMovie.year, selectedMovie.runtimeMinutes ? `${selectedMovie.runtimeMinutes} min` : undefined].filter(Boolean).join(' · ')}</span><h3>{selectedMovie.name}</h3>{selectedMovie.genreNames?.length ? <p className="movie-detail-genres">{selectedMovie.genreNames.join(' · ')}</p> : null}<p>{selectedMovie.overview?.trim() || 'No movie description is available.'}</p>{selectedMovie.collection && <small>Part of {selectedMovie.collection.name}</small>}</div>
                {selectedMovie.cast?.length ? <section className="movie-detail-cast"><h3>Cast</h3><div>{selectedMovie.cast.map((member) => <span key={member.id}>{member.profileUrl ? <img src={member.profileUrl} alt=""/> : <i aria-hidden="true">{member.name.charAt(0)}</i>}<strong>{member.name}</strong>{member.character && <small>{member.character}</small>}</span>)}</div></section> : null}
                <footer>TMDB {selectedMovie.id}{selectedMovie.imdbId ? ` · IMDb ${selectedMovie.imdbId}` : ''}</footer>
              </article> : <div className="movie-summary"><strong>{movieMatchCounts.ready} matched</strong><span>{movieMatchCounts.review} need review · {movieMatchCounts.unmatched} unmatched{movieMatchCounts.deferred ? ` · ${movieMatchCounts.deferred} TV ${movieMatchCounts.deferred === 1 ? 'episode' : 'episodes'} deferred` : ''}</span><p>Select a matched movie row to see its artwork, description, and cast. Select it again to return to the batch summary.</p></div> : <><AnimatedPresence show={loadingEpisodes || episodes.length === 0}><div className="empty-state">{loadingEpisodes ? <><LoaderCircle className="spin" size={20}/>Loading episodes…</> : t('panel.searchShow')}</div></AnimatedPresence>
              {!loadingEpisodes && episodes.map((episode, index) => <div key={episode.id}>
                {episodes[index - 1]?.season !== episode.season && <div className="season-divider">{seasonHeading(episode.season)}</div>}
                <button ref={(element) => { if (element) episodeElements.current.set(episode.id, element); else episodeElements.current.delete(episode.id); }} type="button" className={`episode ${linkedEpisodeIds.has(episode.id) ? 'linked-highlight' : ''}`} aria-pressed={linkedEpisodeIds.has(episode.id)} onClick={() => selectLinkedFiles(episode.id)}><span>{String(episode.number).padStart(2, '0')}</span><strong title={episode.title}>{episode.title}</strong>{attachedFileCountByEpisode.has(episode.id) && <Check size={14} aria-label={`Attached to ${attachedFileCountByEpisode.get(episode.id)} imported file${attachedFileCountByEpisode.get(episode.id) === 1 ? '' : 's'}`}><title>Attached to {attachedFileCountByEpisode.get(episode.id)} imported file{attachedFileCountByEpisode.get(episode.id) === 1 ? '' : 's'}</title></Check>}</button>
              </div>)}
              </>}
            </div>
            <AnimatedPresence show={Boolean(activeMediaTab === 'shows' && selectedEpisode)} className="episode-detail-presence">{selectedEpisode ? <aside className="episode-detail" aria-label={`Selected episode: ${selectedEpisode.title}`}>
              {episodeArtwork?.dataUrl ? <img src={episodeArtwork.dataUrl} alt=""/> : <div className="episode-detail-placeholder" aria-hidden="true">{selectedEpisode.imageUrl && !episodeArtwork?.failed ? <LoaderCircle className="spin" size={22}/> : <FileImage size={22}/>}</div>}
              <div className="episode-detail-copy"><span>{episodeCode(selectedEpisode)}</span><strong>{selectedEpisode.title}</strong><p>{selectedEpisode.overview?.trim() || 'No episode description is available.'}</p></div>
            </aside> : null}</AnimatedPresence>
          </aside>

          <section className={`match-panel panel ${fileDropActive ? 'drop-active' : ''}`} onDragEnter={enterFileDropTarget} onDragOver={(event) => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; } }} onDragLeave={leaveFileDropTarget} onDrop={dropFilesOnPanel}>
            <div className="panel-heading main-heading">
              <div><p className="eyebrow">{t('panel.matchReview')}</p><h2>{t('panel.importedFiles', { count: paths.length })}</h2></div>
              <div className="add-actions"><button className={`secondary ${moveFiles ? 'active' : ''}`} aria-pressed={moveFiles} title={moveFiles ? (activeMediaTab === 'movies' ? movieBaseFolder : tvBaseFolder) ? `Move renamed files into ${activeMediaTab === 'movies' ? movieBaseFolder : tvBaseFolder}` : `Create the ${activeMediaTab === 'movies' ? 'movie' : 'show'} folder beside each source file` : 'Rename files in their current folders'} onClick={() => setMoveFiles((enabled) => !enabled)}><FolderTree size={15}/>{t(moveFiles ? 'panel.moveFiles' : 'panel.inPlace')}</button><button className={`secondary ${batchMetadataActive ? 'active' : ''}`} aria-expanded={batchMetadataOpen} onClick={() => setBatchMetadataOpen((open) => !open)}><SlidersHorizontal size={15}/> {t('panel.batchMetadata')}{batchMetadataActive && <span className="active-indicator"/>}</button><button className="secondary" disabled={!paths.length} onClick={saveCurrentQueue}><ListChecks size={15}/> Save queue</button><button className="secondary" disabled={!paths.length || inspectingAny} onClick={() => setRefreshConfirmation(true)}><RefreshCw size={15}/> {t('panel.refreshMedia')}</button><button className="secondary clear-batch" disabled={!paths.length} onClick={() => batchRenameCompleted ? clearBatch() : setClearConfirmation(true)}><Trash2 size={15}/> {t('panel.clearAll')}</button><button className="secondary" onClick={addFiles}><FolderOpen size={16}/> {t('panel.addFiles')}</button><button className="secondary" onClick={addFolders}><FolderPlus size={16}/> {t('panel.addFolder')}</button></div>
            </div>
            <div className={`panel-status-stack ${work || paths.length > 0 ? 'has-status' : ''}`}>
              <AnimatedPresence show={Boolean(work && work.operation !== 'Importing')} className="status-presence work-status-presence"><div className={`work-status ${renaming ? 'recoverable' : ''}`}>
                  <LoaderCircle className="spin" size={18}/>
                  <span role={work ? 'status' : undefined} aria-live={work ? 'polite' : undefined}><strong>{work?.operation === 'Scanning' || !work ? 'Scanning folders' : renameBatchPhase === 'preparing' ? 'Preparing rename list' : renameBatchPhase === 'finalising' ? 'Finalising rename list' : work.operation === 'Renaming' && work.groupsTotal ? `Sorting ${activeMediaTab === 'movies' ? 'movies' : 'episodes'}` : `${work.operation} files`}</strong><small>{renameBatchPhase === 'preparing' ? `Checking ${work?.groupsTotal ?? executableGroups.length} ${activeMediaTab === 'movies' ? 'movies' : 'episodes'} and their destination paths` : renameBatchPhase === 'finalising' ? 'Cleaning source folders and writing the undo log' : work?.operation === 'Renaming' && work.groupsTotal && work.groupIndex !== undefined ? `${Math.max(0, work.groupsTotal - work.groupIndex - ((work.groupCompleted ?? 0) >= (work.groupTotal ?? 1) ? 1 : 0))} of ${work.groupsTotal} ${activeMediaTab === 'movies' ? 'movies' : 'episodes'} remaining · ${Math.max(0, Math.ceil((work.groupTotal ?? 0) - (work.groupCompleted ?? 0)))} files in current` : work?.total ? `${Math.ceil(work.total - work.completed)} of ${work.total} remaining` : 'Discovering video files…'}</small></span>
                  {renaming && <button className="secondary resume-progress" onClick={() => setRenameConfirmationOpen(true)}>View progress</button>}
                  {renaming && renameBatchLabel && <span className={`batch-operation-stage ${renameBatchPhase}`}>{renameBatchLabel}</span>}
                  {(work?.total ?? 0) > 0 && <SmoothProgress value={work?.completed ?? 0} max={work?.total ?? 1}/>}
                </div></AnimatedPresence>
              <AnimatedPresence show={paths.length > 0} className="status-presence"><div className={`plan-status ${preflightPlan.blockedCount || preflightError ? 'blocked' : 'ready'}`}>
                  {checkingPlan ? <LoaderCircle className="spin" size={18}/> : preflightPlan.blockedCount || preflightError ? <TriangleAlert size={18}/> : <ShieldCheck size={18}/>}
                  <span role={paths.length > 0 ? 'status' : undefined} aria-live={paths.length > 0 ? 'polite' : undefined}><strong>{activeDebugDemo ? 'Debug simulation ready' : checkingPlan ? 'Checking destination files…' : preflightError ? 'Could not verify rename destinations' : preflightPlan.blockedCount ? `${preflightPlan.blockedCount} file${preflightPlan.blockedCount === 1 ? '' : 's'} blocked` : 'Rename plan passed preflight'}</strong><small>{activeDebugDemo ? `${preflightPlan.readyCount} demo row${preflightPlan.readyCount === 1 ? '' : 's'} · ${companionCount} simulated sidecar${companionCount === 1 ? '' : 's'} · ${activeDebugDemo.stepMilliseconds} ms steps · no disk access` : checkingPlan ? 'Duplicate names will be numbered automatically. Rename unlocks when the filesystem check finishes.' : preflightError ?? `${preflightPlan.readyCount} ready · ${companionCount} companion${companionCount === 1 ? '' : 's'} · ${preflightPlan.warningCount} warning${preflightPlan.warningCount === 1 ? '' : 's'}${preflightPlan.destinationDirectories.length ? ` · ${preflightPlan.destinationDirectories.length} destination folder${preflightPlan.destinationDirectories.length === 1 ? '' : 's'}` : ''}${preflightPlan.blockedCount ? ' · Review or ambiguous files must be resolved' : ' · No collisions detected'}`}</small></span>
                  {preflightError && paths.length > 0 && <button className="secondary" onClick={() => setPreflightAttempt((attempt) => attempt + 1)}>Retry</button>}
                  {!preflightError && unchangedPaths.length > 0 && <button className="secondary clear-unchanged" onClick={() => clearBatchFiles(unchangedPaths, 'unchanged')}><Trash2 size={14}/> Clear {unchangedPaths.length} unchanged</button>}
                  {featurettePaths.length > 0 && <button className="secondary clear-unchanged" disabled={renaming || undoing} title="Remove these files from the batch" onClick={() => clearBatchFiles(featurettePaths, 'featurette')}><Trash2 size={14}/> Clear {clearExtrasLabel}</button>}
                  {!preflightError && preflightPlan.blockedCount > 0 && <button className="secondary show-blocked" onClick={showFirstBlockedFile}><Search size={14}/> Show blocked file</button>}
                  {confirmationActionCount > 0 && <button className="secondary confirm-suggestions" onClick={() => { setConfirmAllResult(undefined); setConfirmAllOpen(true); }}><FileCheck2 size={15}/> {confirmationSuggestions.length ? `Review ${confirmationActionCount} match${confirmationActionCount === 1 ? '' : 'es'}` : `Resolve ${confirmationBlockers.length} unmatched`}</button>}
                </div></AnimatedPresence>
            </div>
            <AnimatedPresence show={activeMediaTab === 'movies' && paths.length > 0} className="movie-batch-filters-presence"><div className="movie-batch-filters" aria-label="Filter movie batch">
              <div>{(['all', 'ready', 'review', 'unmatched', 'unchanged', 'failed', 'deferred'] as MovieBatchFilter[]).map((filter) => (movieBatchFilterCounts[filter] > 0 || movieBatchFilter === filter) && <button key={filter} className={movieBatchFilter === filter ? 'active' : ''} aria-pressed={movieBatchFilter === filter} onClick={() => setMovieBatchFilter(filter)}>{filter[0].toUpperCase() + filter.slice(1)} <span>{movieBatchFilterCounts[filter]}</span></button>)}</div>
              <span className="movie-batch-retries">{movieBatchFilterCounts.unmatched > 0 && <button className="secondary" onClick={() => retryMovieMatches('unmatched')}><RefreshCw size={13}/> Retry unmatched</button>}{movieBatchFilterCounts.failed > 0 && <button className="secondary" onClick={() => retryMovieMatches('error')}><RefreshCw size={13}/> Retry failed</button>}</span>
            </div></AnimatedPresence>
            {paths.length > 0 && <div className={`match-list view-${fileViewMode} ${pinnedPreviewPath ? 'has-pinned-preview' : ''}`}>
              {visiblePaths.map((path) => {
                const item = matchesByPath.get(path);
                const likelyFeaturette = activeMediaTab === 'shows' && item?.likelyFeaturette && !item.match;
                const removalLabel = movieVideoRoles[path]?.kind === 'sample' ? 'Sample' : likelyFeaturette ? 'Likely featurette' : undefined;
                const movieFileMatch = movieMatches[path];
                const deferredToTv = activeMediaTab === 'movies' && deferredMoviePaths.has(path);
                const filename = item?.filename ?? filenameFromPath(path);
                const baseTags = parseReleaseTags(path, releaseAliases);
                const tags = applyReleaseOverrides(applyBatchReleaseMetadata({ ...baseTags, ...technicalTags[path] }, batchReleaseOverrides), {
                  source: sourceOverride === 'auto' ? undefined : sourceOverride,
                  aiUpscale: aiUpscaleOverride === 'auto' ? undefined : aiUpscaleOverride === 'on',
                });
                const probeState = probeStates[path];
                const inspecting = probeState === 'loading';
                const extension = filename.match(/(\.[^.]+)$/)?.[1] ?? '';
                const plannedTargetName = planItemsByPath.get(path)?.targetName;
                const plannedCompanions = planItemsByPath.get(path)?.companions ?? [];
                const activeFormatError = activeMediaTab === 'movies' ? movieFormatError : formatError;
                const activeFolderError = activeMediaTab === 'movies' ? movieFolderFormatError : folderFormatError;
                const status = activeMediaTab === 'movies' ? deferredToTv ? 'deferred' : movieFileMatch?.status ?? 'detecting' : item?.status ?? 'pending';
                const output = plannedTargetName ? extension ? plannedTargetName.slice(0, -extension.length) : plannedTargetName : activeFormatError ? 'Fix the filename template' : moveFiles && activeFolderError ? `Fix the ${activeMediaTab === 'movies' ? 'movie' : 'show'} folder pattern` : status === 'detecting' ? 'Searching TMDB…' : 'No suggested name';
                const confirmed = confirmedPaths.has(path);
                const movieVideoRole = movieVideoRoles[path];
                const roleTag = movieVideoRole?.kind === 'multipart' ? `Part ${movieVideoRole.part}` : movieVideoRole?.kind === 'extra' ? movieVideoRole.extraType === 'behindthescenes' ? 'Behind the scenes' : movieVideoRole.extraType[0].toUpperCase() + movieVideoRole.extraType.slice(1) : movieVideoRole?.kind === 'sample' ? 'Sample' : undefined;
                const audioLanguageTag = probeState === 'complete' || probeState === 'error' ? audioLanguagePresentation(tags?.audioLanguages, language) : undefined;
                const detailTags = tags ? [roleTag, tags.edition ? `Edition: ${tags.edition}` : undefined, releaseQualityLabel(tags.source, tags.resolution), tags.source !== 'Unknown' ? tags.source : undefined, tags.webOrigin, tags.videoCodec, tags.audioCodec, tags.channels, ...tags.flags, tags.group].filter(Boolean) : [];
                const extensionTitle = activeMediaTab === 'movies' ? movieFileMatch?.movie : show;
                const extensionContext: ExtensionMediaContext | undefined = extensionTitle ? {
                  kind: activeMediaTab === 'movies' ? 'movie' : 'show',
                  id: extensionTitle.id,
                  name: extensionTitle.name,
                  year: extensionTitle.year,
                  genreIds: extensionTitle.genreIds,
                  originalLanguage: extensionTitle.originalLanguage,
                  originCountries: extensionTitle.originCountries,
                  resolution: tags?.resolution,
                  source: tags?.source,
                  videoCodec: tags?.videoCodec,
                  audioCodec: tags?.audioCodec,
                  channels: tags?.channels,
                  audioLanguages: tags?.audioLanguages?.flatMap((language) => [language.name, language.code3, language.code2].filter((value): value is string => Boolean(value))),
                  flags: tags?.flags,
                  releaseGroup: tags?.group,
                  edition: tags?.edition,
                } : undefined;
                const extensionBadges = resolveExtensionBadges(extensionContext, extensionPreferences, installedExtensions);
                const extensionWarnings = resolveExtensionWarnings(extensionContext, extensionPreferences, installedExtensions);
                const planIssues = planIssuesByPath.get(path) ?? [];
                const blockingIssue = status === 'detecting' ? undefined : planIssues.find((issue) => issue.severity === 'error');
                const matchExplanation = item?.match?.reasons.length ? `Matched by ${item.match.reasons.join(' + ')}` : undefined;
                const displayedConfidence = activeMediaTab === 'movies'
                  ? movieFileMatch?.movie ? movieFileMatch.confidence : undefined
                  : item?.match?.score;
                const reviewExplanation = status === 'review' && displayedConfidence !== undefined
                  ? matchReviewExplanation(displayedConfidence, activeMediaTab === 'movies' ? movieFileMatch?.reasons ?? [] : item?.match?.reasons ?? [], activeMediaTab === 'shows' ? effectiveConfidenceThreshold : undefined)
                  : undefined;
                const visiblePlanIssues = status === 'detecting' ? [] : reviewExplanation ? planIssues.filter((issue) => issue.code !== 'review-required') : planIssues;
                const unchanged = unchangedPathSet.has(path);
                const fullProposedName = deferredToTv ? 'Deferred to TV mode' : plannedTargetName ?? (item ? output : `Waiting for ${activeMediaTab === 'movies' ? 'movie' : 'show'} metadata`);
                const previewPinned = pinnedPreviewPath === path;
                const removing = removingPaths.has(path);
                const matchingRequired = activeMediaTab === 'shows' && !confirmed && (status === 'review' || status === 'unmatched');
                const movieConfirmationRequired = activeMediaTab === 'movies' && !deferredToTv && movieFileMatch?.status === 'review' && Boolean(movieFileMatch.movie);
                const movieReviewRequired = activeMediaTab === 'movies' && !deferredToTv && movieFileMatch?.status !== 'confident';
                const confirmationHeld = heldConfirmationPaths.has(path);
                const keepReviewActionsFixed = matchingRequired || confirmationHeld;
                const renameGroupIndex = renameGroupIndexByPath.get(path);
                const activeRenameGroupIndex = work?.operation === 'Renaming' ? work.groupIndex : undefined;
                const renameRowState = renameGroupIndex === undefined ? undefined
                  : failedRenameGroupIndex === renameGroupIndex ? 'failed'
                    : renaming && renameBatchPhase === 'preparing' ? 'pending'
                      : renaming && renameBatchPhase === 'finalising' ? 'moved'
                        : renaming && activeRenameGroupIndex !== undefined ? renameGroupIndex < activeRenameGroupIndex ? 'moved' : renameGroupIndex === activeRenameGroupIndex ? work?.file?.phase === 'preparing' ? 'pending' : 'moving' : 'pending'
                      : undefined;
                const activeCompanion = renameRowState === 'moving' && work?.file
                  ? plannedCompanions.find((companion) => companion.sourcePath === work.file?.sourcePath)
                  : undefined;
                const activeCompanionLabel = activeCompanion && work?.file ? renameFilePhaseLabel(work.file.phase) : undefined;
                const activeCompanionPercent = activeCompanion && work?.file ? Math.round(work.file.fraction * 100) : undefined;
                const renameRowPercent = renameRowState === 'moved' ? 100 : renameRowState === 'moving' ? groupPercent : 0;
                const renameRowLabel = renameRowState === 'moving'
                  ? activeCompanion ? 'Sidecars' : work?.file ? renameFilePhaseLabel(work.file.phase) : moveFiles ? 'Moving' : 'Renaming'
                  : renameRowState === 'moved' ? 'Complete'
                    : renameRowState === 'failed' ? 'Failed'
                      : 'Pending';
                return <div className={`match-row-slot ${removing ? 'removing' : ''}`} key={path}><div className="match-row-collapse"><article ref={(element) => { if (element) matchRowElements.current.set(path, element); else matchRowElements.current.delete(path); }} tabIndex={blockingIssue ? -1 : undefined} className={`match-row ${activeMediaTab === 'movies' ? 'movie-batch-row' : ''} ${blockingIssue ? 'plan-blocked' : unchanged ? 'plan-unchanged' : ''} ${linkedPaths.has(path) || selectedMoviePath === path ? 'linked-highlight' : ''} ${previewPinned ? 'preview-pinned' : ''} ${removing ? 'removing' : ''}`} onPointerLeave={() => {
                  if (!confirmationHeld) return;
                  setHeldConfirmationPaths((current) => { const next = new Set(current); next.delete(path); return next; });
                }}>
                  <div data-row-scroll-anchor className={`status-dot ${inspecting ? 'inspecting' : blockingIssue ? 'unmatched' : unchanged ? 'unchanged' : confirmed ? 'confirmed' : status}`}>{inspecting || status === 'detecting' ? <LoaderCircle className="spin"/> : blockingIssue ? <X/> : confirmed || status === 'confident' ? <Check/> : status === 'review' ? '!' : status === 'unmatched' ? <X/> : status === 'deferred' ? <Tv/> : '…'}</div>
                  {activeMediaTab === 'movies' && (movieFileMatch?.movie
                    ? <button type="button" className="movie-row-poster" aria-label={`${selectedMoviePath === path ? 'Hide' : 'Show'} details for ${movieFileMatch.movie.name}`} aria-pressed={selectedMoviePath === path} onClick={() => selectMovie(path)}>{movieFileMatch.movie.posterUrl ? <img src={movieFileMatch.movie.posterUrl} alt=""/> : <Film size={18}/>}</button>
                    : <span className="movie-row-poster" aria-hidden="true"><Film size={18}/></span>)}
                  <div className="file-content" tabIndex={0} role="button" aria-pressed={activeMediaTab === 'movies' ? selectedMoviePath === path : undefined} aria-expanded={fileViewMode === 'detailed' ? undefined : previewPinned} aria-label={activeMediaTab === 'shows' ? `Highlight matched episodes for ${filename}` : movieFileMatch?.movie ? `${selectedMoviePath === path ? 'Deselect' : 'Show details for'} ${movieFileMatch.movie.name}` : fileViewMode === 'detailed' ? `Movie details unavailable for ${filename}` : `Show complete filenames for ${filename}`} onClick={() => { if (activeMediaTab === 'shows') selectLinkedEpisodes(path); else selectMovie(path); if (fileViewMode !== 'detailed') setPinnedPreviewPath((current) => current === path ? undefined : path); }} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); if (activeMediaTab === 'shows') selectLinkedEpisodes(path); else selectMovie(path); if (fileViewMode !== 'detailed') setPinnedPreviewPath((current) => current === path ? undefined : path); } }}>
                    {activeMediaTab === 'movies' && movieFileMatch?.movie && <div className="movie-row-identity">{movieFileMatch.movie.logoUrl ? <ContrastAwareLogo className="movie-row-logo" src={resolvedTheme === 'light' ? movieFileMatch.movie.lightBackgroundLogoUrl ?? movieFileMatch.movie.logoUrl : movieFileMatch.movie.logoUrl} alt={movieFileMatch.movie.name} theme={resolvedTheme}/> : <strong>{movieFileMatch.movie.name}</strong>}<span>{movieFileMatch.movie.year ?? 'Year unknown'} · TMDB {movieFileMatch.movie.id}</span></div>}
                    <div className="file-pair"><div className="original"><FileVideo size={15}/><span>{filename}</span></div><div className="arrow"><ChevronRight size={15}/></div><div className={`proposed ${matchExplanation ? 'has-match-tooltip' : ''} ${plannedTargetName && !deferredToTv ? 'editable' : ''}`} title={editingFilenamePath === path ? undefined : [matchExplanation, plannedTargetName && !deferredToTv ? 'Double-click to edit the proposed filename.' : undefined].filter(Boolean).join('\n') || undefined} onDoubleClick={(event) => { if (!plannedTargetName || deferredToTv) return; event.preventDefault(); event.stopPropagation(); startFilenameEditing(path, plannedTargetName); }}>{editingFilenamePath === path ? <><input autoFocus aria-label={`Edit proposed filename for ${filename}`} aria-invalid={Boolean(filenameDraftError)} value={filenameDraft} onClick={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()} onChange={(event) => { setFilenameDraft(event.target.value); setFilenameDraftError(undefined); }} onBlur={() => saveFilenameEditing(path)} onKeyDown={(event) => { event.stopPropagation(); if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); } else if (event.key === 'Escape') { event.preventDefault(); cancelFilenameEditing(); } }}/><span>{extension}</span>{filenameDraftError && <em className="plan-error">{filenameDraftError}</em>}</> : <>{deferredToTv ? 'TV episode detected' : item ? output : `Waiting for ${activeMediaTab === 'movies' ? 'movie' : 'show'} metadata`}<span>{item?.match ? extension : ''}</span>{probeState === 'error' && <em className="probe-error">Media details unavailable</em>}{blockingIssue && <em className="plan-error">{blockingIssue.message}</em>}</>}</div></div>
                    <AnimatedPresence show={fileViewMode === 'detailed'} className="file-details-presence"><div className="file-details">
                      {(reviewExplanation || visiblePlanIssues.length > 0) && <span className={`match-reasons ${blockingIssue ? 'has-error' : ''}`} title={[reviewExplanation, ...visiblePlanIssues.map((issue) => issue.message)].filter(Boolean).join(' ')}>{[reviewExplanation, ...visiblePlanIssues.map((issue) => issue.message)].filter(Boolean).join(' ')}</span>}
                      <span className="detail-tags">{extensionBadges.map((badge) => <small className={`extension-badge ${badge.tone}`} key={`${badge.extensionId}:${badge.label}`}>{badge.label}</small>)}{detailTags.map((tag, index) => <small className={String(tag).toLocaleUpperCase() === 'UNCENSORED' ? 'warning-tag' : undefined} key={`${tag}-${index}`}>{tag}</small>)}{audioLanguageTag && <small className={`audio-language-tag ${audioLanguageTag.tone}`} title={audioLanguageTag.title}>{audioLanguageTag.label}</small>}{!detailTags.length && !audioLanguageTag && extensionBadges.length === 0 ? <small>No release metadata</small> : null}</span>
                      {extensionWarnings.map((warning) => <span className={`extension-warning ${warning.tone}`} key={`${warning.extensionId}:${warning.message}`}><TriangleAlert size={12}/>{warning.message}</span>)}
                    </div></AnimatedPresence>
                    <AnimatedPresence show={plannedCompanions.length > 0} className="companion-presence">{fileViewMode === 'compact' ? <div data-active-sidecar-scroll-anchor={plannedCompanions.some((companion) => companion.sourcePath === activeRenameSourcePath) || undefined} className={`companion-summary ${activeCompanion ? 'active' : ''}`}>{activeCompanion && activeCompanionLabel ? `${activeCompanionLabel} sidecar ${activeCompanionPercent}%` : `${plannedCompanions.length} companion file${plannedCompanions.length === 1 ? '' : 's'}`}</div> : <div className="companion-files">
                      {plannedCompanions.map((companion) => <div data-active-sidecar-scroll-anchor={companion.sourcePath === activeRenameSourcePath || undefined} className={companion.sourcePath === activeCompanion?.sourcePath ? 'active' : undefined} key={companion.sourcePath}>
                        {companion.kind === 'subtitle' ? <Captions size={12}/> : companion.kind === 'artwork' ? <FileImage size={12}/> : <FileText size={12}/>}
                        <span title={companion.sourceName}>{companion.sourceName}</span><ChevronRight size={11}/><strong title={companion.targetName}>{companion.targetName ?? `Waiting for ${activeMediaTab === 'movies' ? 'movie' : 'episode'} match`}</strong>
                        {companion.sourcePath === activeCompanion?.sourcePath && activeCompanionLabel && <em className="companion-operation" role="status"><span>{activeCompanionLabel}</span><small>{activeCompanionPercent}%</small></em>}
                      </div>)}
                    </div>}</AnimatedPresence>
                    <AnimatedPresence show={fileViewMode !== 'detailed'} className="filename-preview-presence"><div className="filename-preview" onClick={(event) => { event.stopPropagation(); if (!previewPinned) setPinnedPreviewPath(path); }}>
                      <div><span>Original</span><code>{filename}</code></div>
                      <div><span>Proposed</span><code>{fullProposedName}</code></div>
                      {previewPinned && <button aria-label="Close filename preview" title="Close preview" onClick={(event) => { event.stopPropagation(); setPinnedPreviewPath(undefined); }}><X size={13}/></button>}
                    </div></AnimatedPresence>
                  </div>
                  {renameRowState ? <div className={`row-operation-progress ${renameRowState}`} role="status" aria-label={`${filename}: ${renameRowLabel}`}>
                    <span><strong>{renameRowLabel}</strong><small>{renameRowPercent}%</small></span>
                    <SmoothProgress value={renameRowPercent} max={100} label={`${filename} ${renameRowState} progress`} indeterminate={renameRowState === 'moving' && renameRowPercent === 0}/>
                  </div> : inspecting ? <div className="row-operation-progress inspecting" role="status" aria-label={`${filename}: scanning media information`}>
                    <span><strong>Scanning media</strong><small>Streams</small></span>
                    <SmoothProgress value={0} max={100} label={`${filename} media information scan`} indeterminate/>
                  </div> : <div className="row-trailing">
                    <div className={removalLabel ? "score likely-featurette" : "score"}><strong>{displayedConfidence !== undefined ? `${Math.round(displayedConfidence * 100)}%` : blockingIssue ? '!' : unchanged ? '—' : deferredToTv ? 'TV' : '—'}</strong><small>{removalLabel ?? (inspecting ? 'inspecting' : blockingIssue ? 'blocked' : unchanged ? 'unchanged' : deferredToTv ? 'deferred' : activeMediaTab === 'movies' ? movieFileMatch?.status ?? 'detecting' : confirmed ? 'confirmed' : status)}</small></div>
                    <div className={`row-extras with-edit ${(activeMediaTab === 'movies' || !keepReviewActionsFixed) ? 'with-review' : ''}`}>
                      <button className="row-refresh" aria-label={`Refresh media information for ${filename}`} title="Refresh media information" disabled={inspecting} onClick={() => void inspectMedia([path])}><RefreshCw className={inspecting ? 'spin' : ''} size={14}/></button>
                      <button className="row-remove" aria-label={`Remove ${filename} from batch`} title="Remove from batch" disabled={removing} onClick={() => removeFileFromBatch(path)}><Trash2 size={14}/></button>
                      <button className="row-edit" aria-label={`Edit metadata for ${filename}`} title="Edit metadata" disabled={activeMediaTab === 'movies' ? !movieFileMatch?.movie : !item?.match || !show} onClick={() => openMetadataEditor(path)}><FilePenLine size={14}/></button>
                      {activeMediaTab === 'shows' && !keepReviewActionsFixed && <button className="row-review" aria-label={`Review episode match for ${filename}`} title="Review episode match" disabled={!item} onClick={() => openMatchReview(path)}><ListChecks size={14}/></button>}
                      {activeMediaTab === 'movies' && deferredToTv && <button className="row-review required" aria-label={`Treat ${filename} as a movie and choose its match`} title="Treat as movie and choose match" onClick={() => forceMovieMatchReview(path)}><Film size={14}/></button>}
                      {activeMediaTab === 'movies' && !deferredToTv && <button className={`row-review ${movieReviewRequired ? 'required' : ''}`} aria-label={`Match movie for ${filename}`} title="Match movie" onClick={() => openMovieMatchReview(path)}><ListChecks size={14}/></button>}
                    </div>
                    {(matchingRequired && item?.match) || movieConfirmationRequired ? <button className="row-confirm" aria-label={`Confirm suggested ${activeMediaTab === 'movies' ? 'movie' : 'episode'} match for ${filename}`} title="Confirm suggested match" onClick={() => confirmSuggestedMatch(path)}><Check size={14}/></button> : confirmationHeld ? <span className="row-confirm confirmed" aria-label={`Confirmed episode match for ${filename}`} title="Episode match confirmed"><Check size={14}/></span> : null}
                    {keepReviewActionsFixed && <button className={`row-review ${matchingRequired ? 'required' : ''}`} aria-label={`Review episode match for ${filename}`} title="Review episode match" disabled={!item} onClick={() => openMatchReview(path)}><ListChecks size={14}/></button>}
                  </div>}
                </article></div></div>;
              })}
              <AnimatedPresence show={activeMediaTab === 'movies' && visiblePaths.length === 0}><div className="filtered-empty"><Search size={18}/><strong>No movies in this view</strong><span>Choose another filter to see the rest of the batch.</span></div></AnimatedPresence>
            </div>}
            {paths.length === 0 && <button className="dropzone dropzone-empty" onClick={addFiles}><FolderOpen size={30}/><span>Drop files or folders anywhere in this panel</span><small>or click to choose video files</small></button>}
            {paths.length > 0 && <div className="drop-target-overlay" aria-hidden="true"><FolderPlus size={30}/><strong>Add files or folders</strong><small>Drop anywhere in this panel</small></div>}
          </section>
        </section>
      </main>

      <footer><div><span className="legend confident"></span>{t('footer.ready', { count: preflightPlan.readyCount })} <span className="legend review"></span>{preflightError ? 'preflight failed' : t('footer.blocked', { count: preflightPlan.blockedCount })} <span className="tmdb-attribution">{activeMediaTab === 'shows' && activeShowMetadataAgent === 'tvdb-aired' ? 'Episode metadata supplied by TheTVDB. ' : ''}This product uses the TMDB API but is not endorsed or certified by TMDB.</span></div><div>{lastRename && ['completed', 'stopped', 'failed'].includes(lastRename.operation.status) && <button className="secondary" disabled={renaming || undoing} onClick={() => setUndoConfirmationOpen(true)}>{undoing ? <LoaderCircle className="spin" size={15}/> : <RotateCcw size={15}/>} {t('footer.undo')}</button>}<button className="secondary" disabled={!paths.length || checkingPlan || Boolean(preflightError) || renaming || undoing} onClick={() => void exportPlan()}>{t('footer.export')}</button><button className="primary" title={checkingPlan ? 'Waiting for the filesystem collision check' : preflightError ? 'Retry the failed preflight check before renaming' : undefined} disabled={!executableGroups.length || preflightPlan.blockedCount > 0 || checkingPlan || Boolean(preflightError) || renaming || undoing} onClick={() => (confirmBeforeRename || duplicateFileAction === 'hash') ? setRenameConfirmationOpen(true) : void executeRenames()}>{renaming ? <LoaderCircle className="spin" size={16}/> : null} {t('footer.rename', { count: preflightPlan.readyCount })} <ChevronRight size={16}/></button></div></footer>

      {posterPreview && <div className="poster-preview-layer">
        <button className="poster-preview-backdrop" aria-label={`Close ${posterPreview.kind} preview`} onClick={() => { setPosterPreview(undefined); setPosterZoomed(false); }}/>
        <section ref={posterPreviewDialog} className={`poster-preview-dialog ${posterPreview.kind} ${posterZoomed && posterCanZoom ? 'zoomed' : ''}`} role="dialog" aria-modal="true" aria-label={`${posterPreview.name}${posterPreview.year ? ` (${posterPreview.year})` : ''} ${posterPreview.kind}`}>
          <button className="poster-preview-image" disabled={!posterCanZoom} aria-label={posterCanZoom ? posterZoomed ? `Fit ${posterPreview.kind} to window` : `View ${posterPreview.kind} at full size` : undefined} aria-pressed={posterCanZoom ? posterZoomed : undefined} title={posterCanZoom ? posterZoomed ? 'Fit to window' : 'View at 100%' : undefined} onClick={() => { if (posterCanZoom) setPosterZoomed((zoomed) => !zoomed); }}><img ref={posterPreviewImage} src={fullSizeArtworkUrl(posterPreview.url)} alt={`${posterPreview.name}${posterPreview.year ? ` (${posterPreview.year})` : ''} ${posterPreview.kind}`} onLoad={() => { updatePosterZoomAvailability(); if (posterZoomed) centerPosterPreview(); }}/></button>
        </section>
        <button className="poster-preview-close" aria-label="Close poster preview" title="Close" autoFocus onClick={() => { setPosterPreview(undefined); setPosterZoomed(false); }}><X size={20}/></button>
      </div>}

      {editingMetadataPath && metadataDraft && <div className="confirmation-layer metadata-editor-layer" role="presentation">
        <button className="confirmation-backdrop" aria-label="Cancel metadata editing" onClick={() => { setEditingMetadataPath(undefined); setMetadataDraft(undefined); }}/>
        <form className="metadata-editor-dialog" role="dialog" aria-modal="true" aria-labelledby="metadata-editor-title" onSubmit={(event) => { event.preventDefault(); saveMetadataEditor(); }}>
          <div className="metadata-editor-heading"><div><p className="eyebrow">EDIT METADATA</p><h2 id="metadata-editor-title">{filenameFromPath(editingMetadataPath)}</h2></div><button type="button" className="icon-button" aria-label="Close metadata editor" onClick={() => { setEditingMetadataPath(undefined); setMetadataDraft(undefined); }}><X size={18}/></button></div>
          <div className="metadata-editor-body">
            <section><h3>{activeMediaTab === 'movies' ? 'Movie' : 'Show'}</h3><div className="metadata-field-grid">
              <label className="wide"><span>Title</span><input autoFocus value={metadataDraft.name} onChange={(event) => setMetadataDraft({ ...metadataDraft, name: event.target.value })}/></label>
              <label><span>Year</span><input inputMode="numeric" placeholder="Optional" value={metadataDraft.year} onChange={(event) => setMetadataDraft({ ...metadataDraft, year: event.target.value })}/></label>
              <label><span>{activeMediaTab === 'movies' ? 'TMDB ID' : 'TVDB ID'}</span><input inputMode="numeric" placeholder="Optional" value={metadataDraft.providerId} onChange={(event) => setMetadataDraft({ ...metadataDraft, providerId: event.target.value })}/></label>
            </div></section>
            {activeMediaTab === 'shows' && <section><h3>Episode metadata</h3><div className="metadata-episodes">{metadataDraft.episodes.map((episode, index) => <div className="metadata-episode" key={episode.id}><strong>Episode {index + 1}</strong><label><span>Season</span><input inputMode="numeric" value={episode.season} onChange={(event) => setMetadataDraft({ ...metadataDraft, episodes: metadataDraft.episodes.map((item) => item.id === episode.id ? { ...item, season: event.target.value } : item) })}/></label><label><span>Number</span><input inputMode="numeric" value={episode.number} onChange={(event) => setMetadataDraft({ ...metadataDraft, episodes: metadataDraft.episodes.map((item) => item.id === episode.id ? { ...item, number: event.target.value } : item) })}/></label><label className="episode-title"><span>Title</span><input value={episode.title} onChange={(event) => setMetadataDraft({ ...metadataDraft, episodes: metadataDraft.episodes.map((item) => item.id === episode.id ? { ...item, title: event.target.value } : item) })}/></label></div>)}</div></section>}
            <section><h3>Release metadata</h3><div className="metadata-field-grid release-fields">
              <label className="wide"><span>Edition</span><input placeholder="Optional" value={metadataDraft.edition} onChange={(event) => setMetadataDraft({ ...metadataDraft, edition: event.target.value })}/></label>
              <label><span>Resolution</span><input placeholder="1080p" value={metadataDraft.resolution} onChange={(event) => setMetadataDraft({ ...metadataDraft, resolution: event.target.value })}/></label>
              <label><span>Source</span><select value={metadataDraft.source} onChange={(event) => setMetadataDraft({ ...metadataDraft, source: event.target.value as Source })}><option value="Unknown">{SOURCE_LABELS.Unknown}</option>{SOURCE_GROUPS.map((group) => <optgroup label={group.label} key={group.label}>{group.sources.map((source) => <option value={source} key={source}>{SOURCE_LABELS[source]}</option>)}</optgroup>)}</select></label>
              <label><span>AI Upscale</span><span className="boolean-field"><input type="checkbox" checked={metadataDraft.aiUpscale} onChange={(event) => setMetadataDraft({ ...metadataDraft, aiUpscale: event.target.checked })}/><span>{metadataDraft.aiUpscale ? 'Yes' : 'No'}</span></span></label>
              <label><span>Video codec</span><input placeholder="H.264" value={metadataDraft.videoCodec} onChange={(event) => setMetadataDraft({ ...metadataDraft, videoCodec: event.target.value })}/></label>
              <label><span>Audio codec</span><input placeholder="AAC" value={metadataDraft.audioCodec} onChange={(event) => setMetadataDraft({ ...metadataDraft, audioCodec: event.target.value })}/></label>
              <label><span>Channels</span><input placeholder="2.0" value={metadataDraft.channels} onChange={(event) => setMetadataDraft({ ...metadataDraft, channels: event.target.value })}/></label>
              <label><span>Web origin</span><input placeholder="Netflix" value={metadataDraft.webOrigin} onChange={(event) => setMetadataDraft({ ...metadataDraft, webOrigin: event.target.value })}/></label>
              <label><span>Origin shorthand</span><input placeholder="NF" value={metadataDraft.webOriginShort} onChange={(event) => setMetadataDraft({ ...metadataDraft, webOriginShort: event.target.value })}/></label>
              <label><span>Release group</span><input placeholder="QxR" value={metadataDraft.group} onChange={(event) => setMetadataDraft({ ...metadataDraft, group: event.target.value })}/></label>
              <label className="wide"><span>Flags</span><input placeholder="Comma-separated" value={metadataDraft.flags} onChange={(event) => setMetadataDraft({ ...metadataDraft, flags: event.target.value })}/></label>
            </div></section>
            {metadataDraftExtensionFields.length > 0 && <section><h3>Extension metadata</h3><div className="metadata-field-grid release-fields">{metadataDraftExtensionFields.map((field) => <label key={field.id} title={field.description}><span>{field.label}</span><span className="boolean-field"><input type="checkbox" checked={metadataDraftFieldChecked(field)} onChange={(event) => setMetadataDraft({ ...metadataDraft, extensionBooleans: { ...metadataDraft.extensionBooleans, [field.id]: event.target.checked } })}/><span>{metadataDraftFieldChecked(field) ? 'Yes' : 'No'}</span></span><small>{field.description}</small></label>)}</div></section>}
            <section className={`metadata-live-preview ${metadataDraftError ? 'invalid' : ''}`}><h3>Filename preview</h3><code>{metadataDraftError ?? metadataDraftPreview ?? 'The active filename template is invalid.'}</code></section>
          </div>
          <div className="metadata-editor-actions">{metadataOverrides[editingMetadataPath] && <button type="button" className="secondary" onClick={() => { setMetadataOverrides((current) => Object.fromEntries(Object.entries(current).filter(([path]) => path !== editingMetadataPath))); setEditingMetadataPath(undefined); setMetadataDraft(undefined); }}>Reset to detected</button>}<span/><button type="button" className="secondary" onClick={() => { setEditingMetadataPath(undefined); setMetadataDraft(undefined); }}>Cancel</button><button className="primary" disabled={Boolean(metadataDraftError)}><FilePenLine size={15}/> Save metadata</button></div>
        </form>
      </div>}

      {batchMetadataOpen && <div className="confirmation-layer metadata-editor-layer" role="presentation">
        <button className="confirmation-backdrop" aria-label="Close batch metadata" onClick={() => setBatchMetadataOpen(false)}/>
        <form className="metadata-editor-dialog batch-metadata-dialog" role="dialog" aria-modal="true" aria-labelledby="batch-metadata-title" onSubmit={(event) => { event.preventDefault(); setBatchMetadataOpen(false); }}>
          <div className="metadata-editor-heading"><div><p className="eyebrow">BATCH METADATA</p><h2 id="batch-metadata-title">{paths.length} imported {activeMediaTab === 'movies' ? `movie${paths.length === 1 ? '' : 's'}` : `episode${paths.length === 1 ? '' : 's'}`}</h2></div><button type="button" className="icon-button" aria-label="Close batch metadata" onClick={() => setBatchMetadataOpen(false)}><X size={18}/></button></div>
          <div className="metadata-editor-body">
            <section className="batch-readonly-section"><h3>{activeMediaTab === 'movies' ? 'Movie' : 'Show'}</h3><div className="metadata-field-grid"><label className="wide"><span>Title</span><input disabled value={batchIdentityValues.name.common || (activeMediaTab === 'movies' ? 'Various movies' : 'Various shows')}/></label><label><span>Year</span><input disabled value={batchIdentityValues.year.common || 'Various years'}/></label><label><span>{activeMediaTab === 'movies' ? 'TMDB ID' : 'TVDB ID'}</span><input disabled value={batchIdentityValues.providerId.common || `Various ${activeMediaTab === 'movies' ? 'TMDB' : 'TVDB'} IDs`}/></label></div></section>
            {activeMediaTab === 'shows' && <section className="batch-readonly-section"><h3>Episode metadata</h3><div className="metadata-episodes"><div className="metadata-episode"><strong>Batch</strong><label><span>Season</span><input disabled value={batchIdentityValues.season.common || 'Multiple'}/></label><label><span>Number</span><input disabled value={batchIdentityValues.number.common || 'Multiple'}/></label><label className="episode-title"><span>Title</span><input disabled value={batchIdentityValues.title.common || 'Various episode titles'}/></label></div></div></section>}
            <section><h3>Release metadata</h3><p className="batch-metadata-guidance">Shared values are shown directly. “Multiple values” remain untouched until edited; clearing an edited field clears it from every file.</p><div className="metadata-field-grid release-fields">
              {BATCH_RELEASE_FIELDS.map((field) => { const overridden = Object.hasOwn(batchReleaseOverrides, field.key); const summary = batchReleaseValues[field.key]; return <label className={`${field.key === 'edition' || field.key === 'flags' ? 'wide ' : ''}batch-release-field ${summary.mixed && !overridden ? 'mixed' : ''}`} key={field.key}><span>{field.label}{overridden && <button type="button" aria-label={`Revert ${field.label}`} title="Restore original values" onClick={() => setBatchReleaseOverrides((current) => Object.fromEntries(Object.entries(current).filter(([key]) => key !== field.key)))}><RotateCcw size={11}/></button>}</span><input value={overridden ? batchReleaseOverrides[field.key] ?? '' : summary.common ?? ''} placeholder={summary.mixed && !overridden ? 'Multiple values' : field.placeholder} onChange={(event) => setBatchReleaseOverrides((current) => ({ ...current, [field.key]: event.target.value }))}/></label>; })}
              <label><span>Source</span><select value={sourceOverride} onChange={(event) => setSourceOverride(event.target.value as Source | 'auto')}><option value="auto">Keep detected values</option>{SOURCE_GROUPS.map((group) => <optgroup label={group.label} key={group.label}>{group.sources.map((source) => <option value={source} key={source}>{SOURCE_LABELS[source]}</option>)}</optgroup>)}</select></label><label><span>AI Upscale</span><TriStateCheckbox value={aiUpscaleOverride} onChange={setAiUpscaleOverride} label="AI Upscale batch override"/></label>
            </div></section>
            <section className={`metadata-live-preview ${(activeMediaTab === 'movies' ? movieFormatError : formatError) ? 'invalid' : ''}`}><h3>Filename preview</h3><code>{(activeMediaTab === 'movies' ? movieFormatError : formatError) ?? `${batchFilenameExample ?? 'No representative filename is available.'}.mkv`}</code></section>
          </div>
          <div className="metadata-editor-actions">{batchMetadataActive && <button type="button" className="secondary" onClick={() => { setSourceOverride('auto'); setAiUpscaleOverride('auto'); setBatchReleaseOverrides({}); }}>Reset to detected</button>}<span/><button type="button" className="secondary" onClick={() => setBatchMetadataOpen(false)}>Cancel</button><button className="primary"><FilePenLine size={15}/> Apply metadata</button></div>
        </form>
      </div>}

      {refreshConfirmation && <div className="confirmation-layer" role="presentation">
        <button className="confirmation-backdrop" aria-label="Cancel media refresh" onClick={() => setRefreshConfirmation(false)}/>
        <section className="confirmation-dialog" role="alertdialog" aria-modal="true" aria-labelledby="refresh-title" aria-describedby="refresh-description">
          <span className="confirmation-icon"><RefreshCw size={20}/></span>
          <h2 id="refresh-title">Refresh all media information?</h2>
          <p id="refresh-description">This will read the video and audio streams for all {paths.length} imported file{paths.length === 1 ? '' : 's'}. It may take a while for large libraries.</p>
          <div><button className="secondary" autoFocus onClick={() => setRefreshConfirmation(false)}>Cancel</button><button className="primary" onClick={() => { setRefreshConfirmation(false); void inspectMedia(paths); }}><RefreshCw size={15}/> Refresh all</button></div>
        </section>
      </div>}

      {clearConfirmation && <div className="confirmation-layer" role="presentation">
        <button className="confirmation-backdrop" aria-label="Cancel clearing imported media" onClick={() => setClearConfirmation(false)}/>
        <section className="confirmation-dialog" role="alertdialog" aria-modal="true" aria-labelledby="clear-title" aria-describedby="clear-description">
          <span className="confirmation-icon destructive"><Trash2 size={20}/></span>
          <h2 id="clear-title">Clear all imported media?</h2>
          <p id="clear-description">This removes {paths.length} file{paths.length === 1 ? '' : 's'} from the current batch and clears its match decisions and metadata overrides. Files on disk will not be changed.</p>
          <div><button className="secondary" autoFocus onClick={() => setClearConfirmation(false)}>Cancel</button><button className="primary destructive" onClick={clearBatch}><Trash2 size={15}/> Clear all</button></div>
        </section>
      </div>}

      {confirmAllOpen && <div className="confirmation-layer" role="presentation">
        <button className="confirmation-backdrop" aria-label="Cancel confirming suggested matches" onClick={() => setConfirmAllOpen(false)}/>
        <section className="confirmation-dialog match-confirmation-dialog" role="dialog" aria-modal="true" aria-labelledby="confirm-all-title" aria-describedby="confirm-all-description">
          <span className="confirmation-icon"><FileCheck2 size={20}/></span>
          <h2 id="confirm-all-title">{confirmAllResult ? `${confirmAllResult.confirmed} match${confirmAllResult.confirmed === 1 ? '' : 'es'} confirmed` : `Review ${confirmationActionCount} matching decision${confirmationActionCount === 1 ? '' : 's'}`}</h2>
          <p id="confirm-all-description">{confirmationSuggestions.length ? `${confirmationSuggestions.length} suggested ${activeMediaTab === 'movies' ? 'movie' : 'episode'} match${confirmationSuggestions.length === 1 ? ' is' : 'es are'} ready to accept.` : 'There are no remaining suggestions that can be accepted automatically.'}{confirmationBlockers.length ? ` ${confirmationBlockers.length} file${confirmationBlockers.length === 1 ? '' : 's'} still require manual attention.` : ''}</p>
          <div className="match-confirmation-groups">
            {confirmationSuggestions.length > 0 && <section><h3>Suggested matches</h3><ul className="confirmation-results actionable">{confirmationSuggestions.map((item) => <li key={item.path}><span><strong>{filenameFromPath(item.path)}</strong><small>{item.label}</small></span><button className="secondary" onClick={() => { setConfirmAllResult(undefined); confirmSuggestedMatch(item.path); }}><Check size={13}/> Accept</button></li>)}</ul></section>}
            {confirmationBlockers.length > 0 && <section><h3>Needs manual attention</h3><ul className="confirmation-results actionable">{confirmationBlockers.map((item) => {
              const canReview = activeMediaTab === 'movies'
                ? deferredMoviePaths.has(item.path) || Boolean(movieMatches[item.path] && movieMatches[item.path].status !== 'detecting')
                : Boolean(show && episodes.length && matchesByPath.get(item.path));
              return <li key={item.path}><span><strong>{filenameFromPath(item.path)}</strong><small>{item.reason}</small></span><button className="secondary" disabled={!canReview} title={canReview ? activeMediaTab === 'movies' && deferredMoviePaths.has(item.path) ? 'Treat as movie and choose its match' : `Choose a ${activeMediaTab === 'movies' ? 'movie' : 'TV episode'} match` : 'Load show metadata before choosing an episode.'} onClick={() => reviewFromConfirmation(item.path)}><ListChecks size={13}/> Review</button></li>;
            })}</ul></section>}
          </div>
          <div><button className="secondary" autoFocus onClick={() => setConfirmAllOpen(false)}>{confirmAllResult ? 'Done' : 'Close'}</button>{confirmationSuggestions.length > 0 && <button className="primary" onClick={confirmAllSuggestedMatches}><Check size={15}/> Accept all {confirmationSuggestions.length}</button>}</div>
        </section>
      </div>}

      {renameConfirmationOpen && <div className="confirmation-layer" role="presentation">
        <button className="confirmation-backdrop" aria-label={renaming ? 'Hide rename progress' : 'Cancel rename'} onClick={() => setRenameConfirmationOpen(false)}/>
        <section className="confirmation-dialog" role="alertdialog" aria-modal="true" aria-labelledby="rename-title" aria-describedby="rename-description">
          <span className="confirmation-icon"><FileCheck2 size={20}/></span>
          <h2 id="rename-title">{renaming ? `Sorting ${work?.groupsTotal ?? executableGroups.length} ${activeMediaTab === 'movies' ? 'movie' : 'episode'}${(work?.groupsTotal ?? executableGroups.length) === 1 ? '' : 's'}` : `Rename ${executableGroups.length} ${activeMediaTab === 'movies' ? 'movie' : 'episode'}${executableGroups.length === 1 ? '' : 's'}?`}</h2>
          <p id="rename-description">{renaming && work ? `${Math.max(0, work.total - renameCompletedFiles)} of ${work.total} files across ${work.groupsTotal ?? executableGroups.length} ${activeMediaTab === 'movies' ? 'movies' : 'episodes'} remain. You can leave this view and return while the operation continues.` : <>This will rename or move {executableFileCount} file{executableFileCount === 1 ? '' : 's'}, including companion files. {duplicateFileAction === 'delete' ? 'Sources whose destination filename is already occupied will be permanently deleted and cannot be restored with Undo.' : duplicateFileAction === 'hash' ? 'Identical files will be permanently deleted. Different files will get a numbered suffix.' : <>Existing destinations are automatically given an increment such as <code>(2)</code>.</>} The rename operation is logged for undo.{moveFiles && removeEmptySourceParents ? ' Empty source and companion folders will be removed after the move.' : ''}</>}</p>
          {renaming && work && <div className="rename-progress-details" role="status" aria-live="polite">
            <div className="rename-progress-heading"><strong>{work.operation === 'Undoing' ? 'Undoing completed renames' : renameControl === 'stop' ? 'Stopping after the current file' : renameControl === 'undo' ? 'Stopping and restoring files' : renameBatchPhase === 'preparing' ? 'Preparing the rename list' : renameBatchPhase === 'finalising' ? 'Finalising the rename operation' : work.groupsTotal ? `Sorting ${activeMediaTab === 'movies' ? 'movie' : 'episode'} ${(work.groupIndex ?? 0) + 1} of ${work.groupsTotal}` : renameCompleted < renameTotal ? `Processing file ${renameCompletedFiles + 1} of ${renameTotal}` : `Renamed ${renameTotal} files`}</strong><span>{renamePercent}%</span></div>
            <SmoothProgress className="rename-progress" value={renameCompleted} max={renameTotal} label="Overall file progress" indeterminate={work.operation === 'Renaming' && renameCompleted === 0} active={work.operation === 'Renaming' && renameCompleted > 0 && renameCompleted < renameTotal}/>
            {renameFileStage && <div className={`rename-file-stage ${renameFileStage.stalled ? 'stalled' : ''}`}><span>{renameFileStage.stalled ? <TriangleAlert size={15}/> : <RefreshCw className={work.file?.phase === 'copying' ? 'spin' : undefined} size={15}/>}</span><div><strong>{renameFileStage.title}</strong><small>{renameFileStage.detail}</small></div></div>}
            <AnimatedPresence show={groupProgressVisible} className="rename-group-progress-presence"><div className="rename-group-progress">
              <div className="rename-progress-heading"><strong>Processing {groupCompletedFiles} of {groupTotal} files for this {activeMediaTab === 'movies' ? 'movie' : 'episode'}</strong><span>{groupPercent}%</span></div>
              <SmoothProgress className="rename-progress secondary" value={groupCompleted} max={groupTotal} label={`${activeMediaTab === 'movies' ? 'Movie' : 'Episode'} ${(work.groupIndex ?? 0) + 1} associated file progress`}/>
            </div></AnimatedPresence>
            <div className="rename-time-grid">
              <span><small>Elapsed</small><strong>{formatDuration(renameElapsed)}</strong></span>
              <span><small>Estimated total</small><strong>{work.operation === 'Undoing' ? '—' : estimatedRenameTotal === undefined ? 'Calculating…' : formatDuration(estimatedRenameTotal)}</strong></span>
              <span><small>Remaining</small><strong>{work.operation === 'Undoing' ? '—' : renameFileStage?.stalled ? 'Waiting for storage…' : estimatedRenameRemaining === undefined ? 'Calculating…' : formatDuration(estimatedRenameRemaining)}</strong></span>
            </div>
          </div>}
          <div className="rename-dialog-actions">{renaming ? <><button className="primary destructive" disabled={Boolean(renameControl)} onClick={() => void controlActiveRename('undo')}><RotateCcw size={15}/> {renameControl === 'undo' ? 'Undo requested' : 'Undo'}</button><button className="secondary" disabled={Boolean(renameControl)} onClick={() => void controlActiveRename('stop')}><Square size={14}/> {renameControl === 'stop' ? 'Stopping…' : 'Stop'}</button></> : <><button className="secondary" autoFocus onClick={() => setRenameConfirmationOpen(false)}>Cancel</button><button className="primary" onClick={() => void executeRenames()}><FileCheck2 size={15}/> Rename files</button></>}</div>
        </section>
      </div>}

      {renameReport && reportOperation && <div className="confirmation-layer" role="presentation" onDragOver={(event) => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; } }} onDrop={dropFilesOnRenameReport}>
        <button className="confirmation-backdrop" aria-label="Close rename report" onClick={() => setRenameReport(undefined)}/>
        <section className={`confirmation-dialog rename-report ${reportOperation.status === 'completed' ? '' : 'warning'}`} role="dialog" aria-modal="true" aria-labelledby="rename-report-title" aria-describedby="rename-report-description">
          <span className="confirmation-icon">{reportOperation.status === 'completed' ? <Check size={20}/> : reportOperation.status === 'undone' ? <RotateCcw size={20}/> : reportOperation.status === 'failed' ? <AlertCircle size={20}/> : <Square size={18}/>}</span>
          <h2 id="rename-report-title">{reportOperation.status === 'completed' ? 'Rename complete' : reportOperation.status === 'undone' ? 'Rename undone' : reportOperation.status === 'failed' ? 'Rename failed' : 'Rename stopped'}</h2>
          <p id="rename-report-description">{reportOperation.status === 'completed' ? `${reportOperation.items.length} file${reportOperation.items.length === 1 ? '' : 's'} ${renameReport.moved ? 'moved and renamed' : 'renamed'} successfully.` : reportOperation.status === 'undone' ? `${reportOperation.items.length} completed file operation${reportOperation.items.length === 1 ? ' was' : 's were'} restored.` : reportOperation.status === 'failed' ? `${reportOperation.items.length} completed file${reportOperation.items.length === 1 ? ' was' : 's were'} kept at the renamed destination. ${reportOperation.failure ?? 'A later file could not be processed.'}` : `${reportOperation.items.length} file${reportOperation.items.length === 1 ? '' : 's'} completed before the operation stopped and were kept at their destinations.`}</p>
          <div className="rename-report-grid">
            <span><strong>{reportOperation.items.length}</strong><small>Files processed</small></span>
            <span><strong>{reportOperation.removedSourceJunkFiles?.length ?? 0}</strong><small>Junk files cleared</small></span>
            {!!reportOperation.deletedDuplicateFiles?.length && <span><strong>{reportOperation.deletedDuplicateFiles.length}</strong><small>Duplicates deleted</small></span>}
            <span><strong>{reportOperation.removedSourceDirectories?.length ?? 0}</strong><small>Folders removed</small></span>
            <span className={reportWarnings ? 'has-warnings' : ''}><strong>{reportWarnings}</strong><small>Warnings</small></span>
          </div>
          <div className="rename-report-notes">
            <span><RotateCcw size={14}/><span><strong>{reportOperation.status === 'undone' ? 'Original paths restored' : 'Undo is available'}</strong><small>{renameReport.result.logPath}</small></span></span>
            {reportOperation.externalLogPath && <span><FileText size={14}/><span><strong>Operation log saved</strong><small>{reportOperation.externalLogPath}</small></span></span>}
            {reportWarnings > 0 && <span className="warning"><TriangleAlert size={14}/><span><strong>{reportWarnings} warning{reportWarnings === 1 ? '' : 's'} recorded</strong><small>Open the debug console for details.</small></span></span>}
          </div>
          <div><button className="primary rename-report-done" autoFocus onClick={() => setRenameReport(undefined)}>Done{renameReportCountdown !== undefined && <span className="rename-report-countdown"><Clock3 size={12}/>{renameReportCountdown}</span>}</button></div>
        </section>
      </div>}

      {undoConfirmationOpen && lastRename && ['completed', 'stopped', 'failed'].includes(lastRename.operation.status) && <div className="confirmation-layer" role="presentation">
        <button className="confirmation-backdrop" aria-label="Cancel undo" onClick={() => setUndoConfirmationOpen(false)}/>
        <section className="confirmation-dialog" role="alertdialog" aria-modal="true" aria-labelledby="undo-title" aria-describedby="undo-description">
          <span className="confirmation-icon"><RotateCcw size={20}/></span>
          <h2 id="undo-title">Undo the last rename?</h2>
          <p id="undo-description">This will safely move {lastRename.operation.items.length} file{lastRename.operation.items.length === 1 ? '' : 's'} back to their original locations. Undo stops if an original path is now occupied.</p>
          <div><button className="secondary" disabled={undoing} onClick={() => setUndoConfirmationOpen(false)}>Cancel</button><button className="primary" disabled={undoing} onClick={() => void undoLastRename()}>{undoing && <LoaderCircle className="spin" size={15}/>} Undo rename</button></div>
        </section>
      </div>}

      {movieReviewPath && <div className="review-layer">
        <button className="review-backdrop" aria-label="Close movie match" onClick={() => setMovieReviewPath(undefined)}/>
        <aside className="review-panel movie-review-panel" aria-label="Match movie">
          <div className="review-heading"><div><p className="eyebrow">MOVIE MATCH</p><h2>Choose a movie</h2></div><button className="icon-button" aria-label="Close movie match" onClick={() => setMovieReviewPath(undefined)}><X size={18}/></button></div>
          <div className="review-file"><FileVideo size={17}/><span><strong>{filenameFromPath(movieReviewPath)}</strong><small>Search TMDB and choose the exact title and release year.</small></span></div>
          <label className="review-search"><Search size={15}/><input value={movieReviewQuery} onChange={(event) => { setMovieReviewQuery(event.target.value); setMovieReviewSelection(undefined); }} placeholder="Movie title, tmdb-…, or imdb-tt…" autoFocus/>{movieReviewSearching && <LoaderCircle className="spin" size={14}/>}</label>
          <div className="review-results-heading"><strong>Search results</strong><small>{movieReviewResults.length} movie{movieReviewResults.length === 1 ? '' : 's'}</small></div>
          <div className="movie-review-candidates" role="listbox" aria-label="Movie search results">
            {movieReviewResults.map((movie) => <button key={movieResultKey(movie)} role="option" aria-selected={movieReviewSelection === movieResultKey(movie)} className={movieReviewSelection === movieResultKey(movie) ? 'selected' : ''} onClick={() => setMovieReviewSelection(movieResultKey(movie))} onDoubleClick={() => void confirmMovieReview(movieResultKey(movie))}>
              {movie.posterUrl ? <img src={movie.posterUrl} alt=""/> : <span className="movie-review-poster-placeholder"><Film size={19}/></span>}
              <span><strong>{movie.name}</strong><small>{movie.year ?? 'Release year unknown'}{movie.runtimeMinutes ? ` · ${movie.runtimeMinutes} min` : ''} · {movie.mediaType === 'tv' ? 'TV miniseries · ' : ''}TMDB {movie.id}</small>{movie.overview && <em>{movie.overview}</em>}</span>
              {movieReviewSelection === movieResultKey(movie) && <Check size={16}/>}
            </button>)}
            {!movieReviewSearching && !movieReviewResults.length && <div className="review-empty">No movies found. Refine the title or add a release year.</div>}
          </div>
          {movieReviewError && <div className="movie-review-error"><AlertCircle size={14}/>{movieReviewError}</div>}
          <div className="review-footer"><span><FileCheck2 size={15}/> Double-click a result to confirm it immediately.</span><button className="primary" disabled={!movieReviewSelection || movieReviewSearching || movieReviewLoading} onClick={() => void confirmMovieReview()}>{movieReviewLoading && <LoaderCircle className="spin" size={14}/>} Confirm movie</button></div>
        </aside>
      </div>}

      {reviewingPath && reviewingItem && <div className="review-layer">
        <button className="review-backdrop" aria-label="Close match review" onClick={() => setReviewingPath(undefined)}/>
        <aside className="review-panel" aria-label="Review episode match">
          <div className="review-heading"><div><p className="eyebrow">MATCH REVIEW</p><h2>Choose an episode</h2></div><button className="icon-button" aria-label="Close match review" onClick={() => setReviewingPath(undefined)}><X size={18}/></button></div>
          <div className="review-file"><FileVideo size={17}/><span><strong>{reviewingItem.filename}</strong><small>Confirm the suggestion or search every episode in this show.</small></span></div>
          <label className="review-search"><Search size={15}/><input value={reviewSearch} onChange={(event) => setReviewSearch(event.target.value)} placeholder="Search by S03E12 or episode title" autoFocus/></label>
          <div className="review-results-heading"><strong>{reviewSearch.trim() ? 'Search results' : suggestedCandidates.length ? 'Suggested matches' : 'All episodes'}</strong><small>{reviewCandidates.length} episode{reviewCandidates.length === 1 ? '' : 's'}</small></div>
          <div className="review-candidates">
            {reviewCandidates.map((candidate, index) => {
              const selected = reviewCandidate ? candidateEpisodes(reviewCandidate).some((episode) => episode.id === candidate.episode.id) : false;
              const manual = candidate.reasons.includes('manually selected');
              return <button key={candidateKey(candidate)} className={selected ? 'selected' : ''} title="Click to select; Cmd/Ctrl-click toggles and Shift-click selects a range" onClick={(event) => selectReviewEpisode(event, candidate, index)} onDoubleClick={() => confirmMatchReview(candidate)}>
                <span className="candidate-code">{candidateLabel(candidate)}</span>
                <span><strong>{candidateTitle(candidate)}</strong><small>{manual ? 'Manual selection' : candidate.reasons.join(' · ') || 'No matching evidence'}</small></span>
                <span className="candidate-score">{manual ? 'Manual' : `${Math.round(candidate.score * 100)}%`}</span>
                {selected && <Check size={15}/>}
              </button>;
            })}
            {reviewCandidates.length === 0 && <div className="review-empty">{reviewSearch.trim() ? 'No episodes match that search.' : 'No episodes are available for this show.'}</div>}
          </div>
          <div className="review-footer"><span><FileCheck2 size={15}/> Cmd/Ctrl-click to add episodes · Shift-click for a range.</span><button className="primary" disabled={!reviewCandidate} onClick={() => confirmMatchReview()}>Confirm {reviewCandidate ? candidateEpisodes(reviewCandidate).length : 0} episode{reviewCandidate && candidateEpisodes(reviewCandidate).length === 1 ? '' : 's'}</button></div>
        </aside>
      </div>}

      {preferencesOpen && <div className="preferences-layer">
        <button className="preferences-backdrop" aria-label={t('prefs.close')} onClick={() => { setPreferencesOpen(false); setTemplateReferenceOpen(false); }}/>
        {templateReferenceOpen && <TemplateReferencePanel tab={preferenceMediaTab === 'movies' || selectedExtensionMediaTab?.tab.mediaKind === 'movie' ? 'movies' : 'shows'} onClose={() => setTemplateReferenceOpen(false)}/>}
        <aside className="preferences-panel" role="dialog" aria-modal="true" aria-label={t('prefs.title')}>
          <div className="preferences-heading"><div><p className="eyebrow">{t('prefs.settings')}</p><h2>{t('prefs.title')}</h2></div><button className="icon-button" aria-label={t('prefs.close')} onClick={() => { setPreferencesOpen(false); setTemplateReferenceOpen(false); }}><X size={18}/></button></div>
          <div className="preferences-workspace">
            <nav className="preferences-navigation" aria-label="Preference sections">
              <div className="preferences-navigation-scroll">
                {([
                  ['general', Settings, 'General', 'Appearance and file list'],
                  ['providers', KeyRound, 'API keys', 'Metadata provider access'],
                  ['libraries', FolderTree, 'Libraries & naming', 'Destinations and templates'],
                  ['renaming', RefreshCw, 'Renaming', 'Moves, sidecars and completion'],
                  ['extensions', Sparkles, 'Extensions', 'Optional integrations'],
                  ['advanced', SlidersHorizontal, 'Advanced', 'Aliases and power-user settings'],
                ] as const).map(([section, Icon, label, description]) => <button key={section} className={preferenceSection === section ? 'active' : ''} aria-current={preferenceSection === section ? 'page' : undefined} onClick={() => { setPreferenceSection(section); if (section !== 'libraries') setTemplateReferenceOpen(false); }}><Icon size={16}/><span><strong>{label}</strong><small>{description}</small></span></button>)}
                {developerMode && <button className={preferenceSection === 'debugging' ? 'active' : ''} aria-current={preferenceSection === 'debugging' ? 'page' : undefined} onClick={() => { setPreferenceSection('debugging'); setTemplateReferenceOpen(false); }}><Bug size={16}/><span><strong>Debugging</strong><small>Manual tests and diagnostics</small></span></button>}
              </div>
              <div className="preferences-navigation-footer">
                <div className="preferences-navigation-divider" aria-hidden="true"/>
                <button className={preferenceSection === 'about' ? 'active' : ''} aria-current={preferenceSection === 'about' ? 'page' : undefined} onClick={() => { setPreferenceSection('about'); setTemplateReferenceOpen(false); }}><Info size={16}/><span><strong>About</strong><small>Credits, privacy and licences</small></span></button>
              </div>
            </nav>
            <main className="preferences-content">
              <header className="preferences-content-heading"><p className="eyebrow">{preferenceSection === 'general' ? 'APPLICATION' : preferenceSection === 'providers' ? 'METADATA ACCESS' : preferenceSection === 'libraries' ? 'MEDIA LIBRARIES' : preferenceSection === 'renaming' ? 'FILE OPERATIONS' : preferenceSection === 'extensions' ? 'OPTIONAL FEATURES' : preferenceSection === 'advanced' ? 'POWER USER' : preferenceSection === 'debugging' ? 'TROUBLESHOOTING' : 'MEDIA RENAMER'}</p><h2>{preferenceSection === 'general' ? 'General' : preferenceSection === 'providers' ? 'API keys' : preferenceSection === 'libraries' ? 'Libraries & naming' : preferenceSection === 'renaming' ? 'Renaming' : preferenceSection === 'extensions' ? 'Extensions' : preferenceSection === 'advanced' ? 'Advanced' : preferenceSection === 'debugging' ? 'Debugging' : 'About'}</h2></header>
          <section hidden={preferenceSection !== 'providers'} className="preference-section provider-key-settings"><h3>Metadata provider credentials</h3><p>Choose a private Cloudflare Worker for built-in TMDB, TVDB and AniList metadata requests, or keep direct provider access. Local file processing and the metadata cache remain on this computer.</p>
          <div className="metadata-overrides">
            <label><span><strong>Metadata Worker URL</strong><small>{providerCredentialStatus?.workerActive ? `Worker mode active${providerCredentialStatus.workerUrl ? `: ${providerCredentialStatus.workerUrl}` : ''}. No direct metadata fallback.` : 'Optional. Enter the HTTPS origin of your own Worker.'}</small></span><input type="url" aria-label="Metadata Worker URL" placeholder="https://media-renamer-api.example.workers.dev" value={workerUrlDraft} disabled={workerConfigBusy || providerCredentialStatus?.available === false} onChange={(event) => setWorkerUrlDraft(event.target.value)}/></label>
            <label><span><strong>Private Worker access key</strong><small>The Worker’s access key, not your TMDB or TVDB credentials. Save URL and key together.</small></span><input type="password" autoComplete="new-password" aria-label="Private Worker access key" value={workerKeyDraft} placeholder={providerCredentialStatus?.workerSaved ? 'Saved — re-enter to change' : 'Paste private key'} disabled={workerConfigBusy || providerCredentialStatus?.available === false} onChange={(event) => setWorkerKeyDraft(event.target.value)}/></label>
            <span className="destination-actions"><button type="button" className="secondary" disabled={workerConfigBusy || providerCredentialStatus?.available === false || !workerUrlDraft.trim() || !workerKeyDraft.trim()} onClick={() => void saveMetadataWorker()}><ShieldCheck size={14}/>{workerConfigBusy ? 'Checking…' : 'Verify and enable Worker'}</button>{providerCredentialStatus?.workerSaved && <button type="button" className="secondary" disabled={workerConfigBusy} onClick={() => void removeMetadataWorker()}>Remove saved Worker</button>}</span>
          </div>
          {providerCredentialStatus?.workerError && <div className="notice"><AlertCircle size={17}/><span>{providerCredentialStatus.workerError}</span></div>}
          {providerCredentialStatus?.workerActive && !providerCredentialStatus.tvdbConfigured && <div className="notice"><AlertCircle size={17}/><span>TVDB access is missing from the Worker. Add an eligible TVDB key (and subscriber PIN if required) to its runtime secrets before sorting shows.</span></div>}
          <p>{providerCredentialStatus?.workerActive ? 'Direct credentials below are retained for direct mode only; they are not sent to the Worker.' : 'Media Renamer uses built-in access when this copy provides it. Add your own credentials for providers shown as missing or to override built-in TMDB access.'}</p>{providerCredentialStatus?.available === false && <div className="notice"><AlertCircle size={17}/><span><strong>Secure credential storage is unavailable.</strong> API keys cannot be saved on this system.</span></div>}{([
            ['TMDB_ACCESS_TOKEN', 'TMDB access token', providerCredentialStatus?.tmdbSaved, providerCredentialStatus?.tmdbBuiltIn ? 'Built-in access is available. A saved token overrides it.' : providerCredentialStatus?.tmdbConfigured ? 'TMDB access is already configured outside the app.' : 'Required for TMDB movie and artwork searches in this copy.'],
            ['TVDB_API_KEY', 'TVDB API key', providerCredentialStatus?.tvdbSaved, providerCredentialStatus?.tvdbConfigured ? 'TVDB access is already configured outside the app.' : 'Required for TV episode numbering and matching.'],
            ['TVDB_SUBSCRIBER_PIN', 'TVDB subscriber PIN', providerCredentialStatus?.tvdbPinSaved, 'Optional. Enter only when your TVDB key requires a subscriber PIN.'],
          ] as Array<[ProviderCredentialName, string, boolean | undefined, string]>).map(([name, label, saved, description]) => <label className="extension-text-setting extension-secret-setting" key={name}><span><strong>{label}</strong><small>{saved ? 'Saved securely in the operating system credential vault. Enter a new value only to replace it.' : description}</small></span><span className="extension-secret-control"><input type="password" autoComplete="new-password" value={providerCredentialDrafts[name] ?? ''} aria-label={label} placeholder={saved ? 'Saved — enter a replacement' : 'Paste credential'} disabled={providerCredentialStatus?.available === false} onChange={(event) => setProviderCredentialDrafts((current) => ({ ...current, [name]: event.target.value }))} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); void saveProviderCredential(name, label); } }}/><span className="destination-actions"><button type="button" className="secondary" disabled={providerCredentialStatus?.available === false || !providerCredentialDrafts[name]?.trim()} onClick={() => void saveProviderCredential(name, label)}><ShieldCheck size={14}/>{saved ? 'Replace' : 'Save'}</button>{saved && <button type="button" className="icon-button" aria-label={`Remove ${label}`} onClick={() => void removeProviderCredential(name, label)}><Trash2 size={14}/></button>}</span></span></label>)}{providerCredentialMessage && <output className={`settings-transfer-message ${providerCredentialMessage.status}`} role="status">{providerCredentialMessage.status === 'success' ? <Check size={14}/> : <AlertCircle size={14}/>} {providerCredentialMessage.message}</output>}</section>
          <section hidden={preferenceSection !== 'general'} className="preference-section settings-transfer"><h3>Import &amp; export</h3><p>Move all application preferences, library paths, templates, saved queues, rules, and extension settings in one JSON file. API keys stay in the operating system credential vault and are never included.</p><div className="destination-actions"><button type="button" className="secondary" onClick={() => void importAllSettings()}><Upload size={14}/>Import settings</button><button type="button" className="secondary" onClick={() => void exportAllSettings()}><Download size={14}/>Export settings</button></div>{settingsTransferMessage && <output className={`settings-transfer-message ${settingsTransferMessage.status}`} role="status">{settingsTransferMessage.status === 'success' ? <Check size={14}/> : <AlertCircle size={14}/>} {settingsTransferMessage.message}</output>}</section>
          <section hidden={preferenceSection !== 'general'} className="preference-section language-settings"><h3>{t('prefs.language')}</h3><p>{t('prefs.languageHelp')}</p><label><span>{t('prefs.systemLanguage')}</span><select value={languagePreference} onChange={(event) => setLanguagePreference(event.target.value as LanguagePreference)}>{LANGUAGE_OPTIONS.map((option) => <option value={option.value} key={option.value}>{option.value === 'system' ? `${t('common.automatic')} — ${LANGUAGE_OPTIONS.find((candidate) => candidate.value === language)?.label ?? 'English'}` : option.label}</option>)}</select></label></section>
          <section hidden={preferenceSection !== 'general'} className="preference-section"><h3>{t('prefs.appearance')}</h3><p>{t('prefs.appearanceHelp')}</p><div className="theme-switcher" role="group" aria-label="Light and dark appearance">
            {([['system', Monitor, t('common.automatic')], ['light', Sun, t('common.light')], ['dark', Moon, t('common.dark')]] as const).map(([value, Icon, label]) => (
              <button key={value} className={preference === value ? 'active' : ''} aria-label={`${label} appearance`} aria-pressed={preference === value} onClick={() => setPreference(value)}><Icon size={15}/><span>{label}</span></button>
            ))}
          </div><div className="palette-heading"><strong>{t('prefs.colourTheme')}</strong><small>{t('prefs.colourHelp')}</small></div><div className="palette-switcher" role="group" aria-label="Colour theme">
            {([['classic', 'Classic', '#7663dc'], ['ocean', 'Ocean', '#1688c9'], ['forest', 'Forest', '#27865b'], ['rose', 'Rose', '#c04f82'], ['amber', 'Amber', '#c47a16'], ['valentines', 'Valentine’s', '#d94f79'], ['pride', 'Pride', '#d65a9d'], ['bonfire', 'Bonfire Night', '#f28c28'], ['new-year', 'New Year', '#d6ad3c'], ['spring', 'Spring', '#4fa66b'], ['summer', 'Summer', '#e5a91a'], ['autumn', 'Autumn', '#b6672b'], ['winter', 'Winter', '#6c9ecf'], ['halloween', 'Halloween', '#e56b18'], ['christmas', 'Christmas', '#4f8fc9']] as Array<[ThemePalette, string, string]>).filter(([value]) => selectablePalettes.includes(value)).map(([value, label, colour]) => {
              const seasonal = !STANDARD_PALETTES.includes(value);
              return <button key={value} className={`${palette === value ? 'active' : ''} ${seasonal ? 'seasonal' : ''}`.trim()} aria-pressed={palette === value} onClick={() => setPalette(value, developerMode)}><span className={`palette-swatch ${value === 'pride' ? 'pride-swatch' : ''}`.trim()} style={{ '--palette-swatch': colour } as CSSProperties}/><span>{label}</span>{seasonal && <small>Seasonal</small>}</button>;
            })}
          </div></section>
          <section hidden={preferenceSection !== 'general'} className="preference-section"><h3>{t('prefs.fileList')}</h3><p>{t('prefs.fileListHelp')}</p><div className="view-mode-switcher" role="group" aria-label="File list view">
            {([['detailed', 'Detailed', 'Match evidence and detected media tags'], ['summary', 'Summary', 'Current filename and proposed filename'], ['compact', 'Compact', 'Short rows for larger batches']] as const).map(([value, label, description]) => (
              <button key={value} className={fileViewMode === value ? 'active' : ''} aria-pressed={fileViewMode === value} onClick={() => setFileViewMode(value)}><strong>{label}</strong><small>{description}</small></button>
            ))}
          </div><label className="preference-toggle"><span><ListChecks size={17}/><span><strong>{t('prefs.autoScrollRenameProgress')}</strong><small>{t('prefs.autoScrollRenameProgressHelp')}</small></span></span><input type="checkbox" checked={autoScrollRenameProgress} onChange={(event) => setAutoScrollRenameProgress(event.target.checked)}/></label></section>
          <section hidden={preferenceSection !== 'advanced'} className={`preference-section release-alias-settings ${parsedReleaseAliases.errors.length ? 'invalid' : ''}`}><h3>Release-tag and edition aliases</h3><p>Add personal filename vocabulary without replacing the built-in detector. Matches are case-insensitive, separator-tolerant, and require complete tokens.</p><label><span><strong>Aliases</strong><small><code>field = filename alias =&gt; output</code>; web origins may add <code>| shorthand</code>.</small></span><textarea value={releaseAliasText} onChange={(event) => setReleaseAliasText(event.target.value)} spellCheck={false} placeholder={'source = web download => WEB-DL\nedition = mindbending => Mind Bending\nvideoCodec = AVC => H.264\nwebOrigin = crunchy premium => Crunchyroll | CR'}/></label><small className="release-alias-fields">Fields: <code>source</code> <code>resolution</code> <code>videoCodec</code> <code>audioCodec</code> <code>channels</code> <code>flag</code> <code>webOrigin</code> <code>edition</code></small>{parsedReleaseAliases.errors.length ? <ul className="release-alias-errors">{parsedReleaseAliases.errors.map((error) => <li key={error}>{error}</li>)}</ul> : <div className="release-alias-status"><Check size={13}/>{parsedReleaseAliases.aliases.length ? `${parsedReleaseAliases.aliases.length} custom alias${parsedReleaseAliases.aliases.length === 1 ? '' : 'es'} active` : 'Built-in vocabulary only'}</div>}{releaseAliasText && <button className="clear-overrides" onClick={() => setReleaseAliasText('')}>Clear custom aliases</button>}</section>
          <section hidden={preferenceSection !== 'general'} className="preference-section"><h3>Reusable batch queues</h3><p>Reload a saved set of source files without changing anything on disk.</p>{savedBatchQueues.length ? savedBatchQueues.map((queue) => <div className="destination-row standalone" key={queue.id}><span><strong>{queue.name}</strong><small>{queue.mediaType === 'movies' ? 'Movies' : 'TV'} · {queue.paths.length} file{queue.paths.length === 1 ? '' : 's'}</small></span><span className="destination-actions"><button className="secondary" onClick={() => loadSavedQueue(queue)}><FolderOpen size={14}/>Load</button><button className="icon-button" aria-label={`Delete ${queue.name}`} onClick={() => setSavedBatchQueues((current) => current.filter((item) => item.id !== queue.id))}><Trash2 size={14}/></button></span></div>) : <small>No saved queues. Use Save queue above the file list.</small>}</section>
          <section hidden={preferenceSection !== 'renaming'} className="preference-section">
            <h3>Duplicate filenames</h3>
            <p>Choose what happens when files would use the same destination name.</p>
            <div className="view-mode-switcher" role="group" aria-label="Duplicate filenames">
              {([
                ['rename', 'Rename with a number', 'Keep both files using a suffix such as (2).'],
                ['hash', 'Check file hashes', 'Delete identical copies. Number files with different contents.'],
                ['delete', 'Delete duplicate', 'Keep the existing destination and delete the incoming copy.'],
              ] as const).map(([value, label, description]) => (
                <button key={value} type={'button'} className={duplicateFileAction === value ? 'active' : ''} aria-pressed={duplicateFileAction === value} onClick={() => setDuplicateFileAction(value)}>
                  <strong>{label}</strong><small>{description}</small>
                </button>
              ))}
            </div>
            {duplicateFileAction !== 'rename' && <div className="notice"><TriangleAlert size={17}/><span>Duplicate deletions are permanent. Undo can restore renamed files.</span></div>}
          </section>
          <section hidden={preferenceSection !== 'renaming'} className="preference-section"><h3>{t('prefs.fileMoves')}</h3><p>{t('prefs.fileMovesHelp')}</p><label className="preference-toggle"><span><Trash2 size={17}/><span><strong>{t('prefs.clearJunk')}</strong><small>{t('prefs.clearJunkHelp')}</small></span></span><input type="checkbox" checked={clearSourceJunk} onChange={(event) => setClearSourceJunk(event.target.checked)}/></label><label className="preference-toggle"><span><FolderTree size={17}/><span><strong>{t('prefs.removeEmpty')}</strong><small>{t('prefs.removeEmptyHelp')}</small></span></span><input type="checkbox" checked={removeEmptySourceParents} onChange={(event) => setRemoveEmptySourceParents(event.target.checked)}/></label></section>
          <section hidden={preferenceSection !== 'renaming'} className="preference-section"><h3>Plex metadata sidecars</h3><p>Create Plex NFO metadata and local artwork as part of the same reversible rename operation.</p><label className="preference-toggle"><span><FileText size={17}/><span><strong>Export NFO files</strong><small>Write movie, series, and episode NFOs, including multi-episode records.</small></span></span><input type="checkbox" checked={exportNfo} onChange={(event) => setExportNfo(event.target.checked)}/></label><label className="preference-toggle"><span><FileImage size={17}/><span><strong>Download Plex artwork</strong><small>Save every available provider poster, background, logo, and episode thumbnail using Plex names.</small></span></span><input type="checkbox" checked={exportPlexArtwork} onChange={(event) => setExportPlexArtwork(event.target.checked)}/></label></section>
          <section hidden={preferenceSection !== 'extensions'} className="preference-section extension-settings"><div className="extension-heading"><span><h3>Extensions</h3><p>Install optional packages that classify matched media and choose different destinations without changing the core renamer.</p></span><span className="destination-actions"><button className="icon-button" aria-label="Install extension" title="Install extension" disabled={extensionOperation || !window.mediaRenamer?.installExtension} onClick={() => void addExtension()}><FolderPlus size={16}/></button><button className="icon-button" aria-label="Open extensions folder" title="Open extensions folder" disabled={!window.mediaRenamer?.openExtensionsDirectory} onClick={() => void window.mediaRenamer?.openExtensionsDirectory()}><FolderOpen size={16}/></button></span></div>{installedExtensions.length ? installedExtensions.map((extension) => {
            const extensionPreference = extensionPreferences[extension.id] ?? { enabled: false, settings: {} };
            const publishState = extensionPublishStates[extension.id];
            const sourceLabel = extension.source === 'development' ? 'Development' : extension.source === 'preinstalled' ? 'Preinstalled' : 'Installed';
            const mediaTabSettingKeys = new Set((extension.mediaSettingsTabs ?? []).map((tab) => tab.baseFolderSettingKey));
            const localSettings = extension.settings.filter((setting) => !mediaTabSettingKeys.has(setting.key));
            const sizeFields = (extension.metadataBooleanFields ?? []).filter((field) => field.defaultBelowMb !== undefined);
            const hasLocalOptions = (extension.capabilities?.length ?? 0) > 0 || localSettings.length > 0 || sizeFields.length > 0 || (extension.statisticsAdapters?.length ?? 0) > 0 || extension.canUninstall;
            const saveSizeSetting = (key: string, value: string) => setExtensionPreferences((current) => {
              const preference = current[extension.id] ?? { enabled: false, settings: {} };
              return { ...current, [extension.id]: { ...preference, settings: { ...preference.settings, [key]: value } } };
            });
            return <article className={`extension-card ${extensionPreference.enabled ? 'enabled' : 'disabled'}`} key={extension.id}><header className="extension-card-heading"><ExtensionIcon name={extension.icon}/><span className="extension-card-summary"><span className="extension-card-title"><h3>{extension.name}</h3><small className="extension-source">{sourceLabel}</small><small className="extension-version">v{extension.version}</small></span><p>{extension.description}</p></span><label className="extension-enable"><span>{extensionPreference.enabled ? 'Enabled' : 'Enable'}</span><input type="checkbox" checked={extensionPreference.enabled} onChange={(event) => setExtensionPreferences((current) => ({ ...current, [extension.id]: { ...current[extension.id], enabled: event.target.checked, settings: current[extension.id]?.settings ?? {} } }))}/></label></header><fieldset className="extension-options" disabled={!extensionPreference.enabled}>{!hasLocalOptions && <div className="extension-options-empty"><strong>No additional options</strong><small>{(extension.mediaSettingsTabs?.length ?? 0) > 0 ? 'Library destinations and naming options are available under Libraries & naming.' : 'This extension is ready to use when enabled.'}</small></div>}{(extension.capabilities ?? []).map((capability) => {
              const granted = extensionPreference.grantedCapabilities?.includes(capability.id) ?? false;
              return <label className="extension-capability" key={capability.id}><span><ShieldCheck size={16}/><span><strong>{capability.id === 'network.metadata' ? 'Metadata network access' : capability.id === 'home-assistant.statistics' ? 'Home Assistant statistics access' : capability.id}</strong><small>{capability.reason}</small>{capability.origins?.length ? <code>{capability.origins.join(', ')}</code> : null}</span></span><input type="checkbox" checked={granted} onChange={(event) => setExtensionPreferences((current) => { const existing = current[extension.id] ?? { enabled: false, settings: {} }; const grants = new Set(existing.grantedCapabilities ?? []); if (event.target.checked) grants.add(capability.id); else grants.delete(capability.id); return { ...current, [extension.id]: { ...existing, grantedCapabilities: [...grants] } }; })}/></label>;
            })}{sizeFields.map((field) => {
              const enabledKey = `auto-below-mb.${field.key}`;
              const thresholdKey = `below-mb.${field.key}`;
              const automatic = extensionPreference.settings[enabledKey] === 'on';
              const threshold = extensionPreference.settings[thresholdKey] ?? String(field.defaultBelowMb);
              const inputId = `extension-threshold-${extension.id}:${field.key}`;
              return <div className="extension-text-setting extension-size-setting" key={field.key}>
                <label className="extension-size-toggle"><input type="checkbox" checked={automatic} onChange={(event) => saveSizeSetting(enabledKey, event.target.checked ? 'on' : 'off')}/> Automatically apply {field.filenameToken}</label>
                <fieldset className="extension-size-threshold" disabled={!automatic}>
                  <legend>Apply below this file size (MB)</legend>
                  <div className="extension-size-controls">
                  <input type="range" min={0} max={500} value={Math.min(500, Number(threshold))} disabled={!automatic} aria-label={`${field.label} threshold slider (MB)`} onChange={(event) => saveSizeSetting(thresholdKey, event.target.value)}/>
                  <input id={inputId} aria-label="File size threshold (MB)" type="number" min={0} step="any" value={threshold} onChange={(event) => {
                    const { value, valueAsNumber } = event.target;
                    if (!value || (Number.isFinite(valueAsNumber) && valueAsNumber >= 0)) saveSizeSetting(thresholdKey, value);
                  }} onBlur={() => { if (!threshold) saveSizeSetting(thresholdKey, String(field.defaultBelowMb)); }}/>
                  </div>
                </fieldset>
              </div>;
            })}{localSettings.map((setting) => {
              const value = extensionPreference.settings[setting.key] ?? '';
              if (setting.type === 'directory') return <div className="destination-row standalone" key={setting.key}><span><strong>{setting.label}</strong><small>{value || setting.description}</small></span><span className="destination-actions"><button className="secondary" onClick={() => void chooseExtensionFolder(extension.id, setting.key, setting.pickerKind)}><FolderTree size={14}/>{value ? 'Change' : 'Choose'}</button>{value && <button className="icon-button" aria-label={`Clear ${setting.label}`} onClick={() => setExtensionPreferences((current) => ({ ...current, [extension.id]: { ...current[extension.id], enabled: current[extension.id]?.enabled ?? false, settings: Object.fromEntries(Object.entries(current[extension.id]?.settings ?? {}).filter(([key]) => key !== setting.key)) } }))}><X size={14}/></button>}</span></div>;
              if (setting.type === 'text') return <label className="extension-text-setting" key={setting.key}><span><strong>{setting.label}</strong><small>{setting.description}</small></span><input type="url" value={value} placeholder={setting.placeholder} onChange={(event) => setExtensionPreferences((current) => ({ ...current, [extension.id]: { ...current[extension.id], enabled: current[extension.id]?.enabled ?? false, settings: { ...(current[extension.id]?.settings ?? {}), [setting.key]: event.target.value } } }))}/></label>;
              const secretIdentity = `${extension.id}:${setting.key}`;
              const status = extensionSecretStatuses[secretIdentity];
              const draft = extensionSecretDrafts[secretIdentity] ?? '';
              return <label className="extension-text-setting extension-secret-setting" key={setting.key}><span><strong>{setting.label}</strong><small>{status?.saved ? 'Saved securely in the operating system credential vault. Enter a new value only to replace it.' : status?.available === false ? 'Secure credential storage is unavailable.' : setting.description}</small></span><span className="extension-secret-control"><input type="password" autoComplete="new-password" value={draft} aria-label={setting.label} placeholder={status?.saved ? 'Saved — enter a replacement token' : setting.placeholder ?? 'Paste token'} disabled={status?.available === false} onChange={(event) => setExtensionSecretDrafts((current) => ({ ...current, [secretIdentity]: event.target.value }))} onKeyDown={(event) => { if (event.key === 'Enter' && draft.trim()) { event.preventDefault(); void saveExtensionSecret(extension.id, setting.key, setting.label, draft); } }}/><span className="destination-actions"><button type="button" className="secondary" disabled={status?.available === false || !draft.trim()} onClick={() => void saveExtensionSecret(extension.id, setting.key, setting.label, draft)}><ShieldCheck size={14}/>{status?.saved ? 'Replace' : 'Save'}</button>{status?.saved && <button type="button" className="icon-button" aria-label={`Remove ${setting.label}`} onClick={() => void deleteExtensionSecret(extension.id, setting.key, setting.label)}><Trash2 size={14}/></button>}</span></span></label>;
            })}{(extension.statisticsAdapters?.length ?? 0) > 0 && <div className="extension-publish-row"><button className={`secondary extension-publish ${publishState?.status ?? ''}`.trim()} disabled={publishState?.status === 'publishing'} aria-live="polite" onClick={() => void publishExtensionStatistics(extension.id)}>{publishState?.status === 'success' ? <Check size={14}/> : publishState?.status === 'error' ? <AlertCircle size={14}/> : <RefreshCw className={publishState?.status === 'publishing' ? 'spin' : ''} size={14}/>}<span>{publishState?.status === 'publishing' ? 'Publishing…' : publishState?.status === 'success' ? 'Published successfully' : publishState?.status === 'error' ? 'Publish failed' : 'Publish current statistics'}</span></button>{publishState && publishState.status !== 'publishing' && <output className={`extension-publish-message ${publishState.status}`} role="status">{publishState.message}</output>}</div>}{extension.canUninstall && <button className="clear-overrides" disabled={extensionOperation} onClick={() => void removeExtension(extension)}><Trash2 size={14}/>Uninstall extension</button>}</fieldset></article>;
          }) : <div className="extension-empty"><Sparkles size={18}/><span><strong>No extensions installed</strong><small>Media Renamer works normally without extensions. Install only the packages you want.</small></span></div>}<small>Extensions run only after metadata is matched. Invalid or incompatible packages are ignored, and normal TV or movie destinations remain available.</small></section>
          <section hidden={preferenceSection !== 'renaming'} className="preference-section after-rename-settings"><h3>{t('prefs.afterRename')}</h3><p>{t('prefs.afterRenameHelp')}</p>
            <label className="preference-toggle"><span><Trash2 size={17}/><span><strong>{t('prefs.autoClear')}</strong><small>{t('prefs.autoClearHelp')}</small></span></span><input type="checkbox" checked={autoClearCompletedBatch} onChange={(event) => setAutoClearCompletedBatch(event.target.checked)}/></label>
            <label className="preference-toggle"><span><BellRing size={17}/><span><strong>{t('prefs.completionChime')}</strong><small>{t('prefs.completionChimeHelp')}</small></span></span><input type="checkbox" checked={completionChime} onChange={(event) => setCompletionChimeEnabled(event.target.checked)}/></label>
            <label className="preference-toggle"><span><BellRing size={17}/><span><strong>{t('prefs.completionNotification')}</strong><small>{t('prefs.completionNotificationHelp')}</small></span></span><input type="checkbox" checked={completionNotification} onChange={(event) => setCompletionNotification(event.target.checked)}/></label>
            <label className="preference-toggle"><span><FileCheck2 size={17}/><span><strong>{t('prefs.confirmBeforeRename')}</strong><small>{t('prefs.confirmBeforeRenameHelp')}</small></span></span><input type="checkbox" checked={confirmBeforeRename} onChange={(event) => setConfirmBeforeRename(event.target.checked)}/></label>
            <label className="preference-toggle"><span><Monitor size={17}/><span><strong>{t('prefs.renameProgressModal')}</strong><small>{t('prefs.renameProgressModalHelp')}</small></span></span><input type="checkbox" checked={showRenameProgressModal} onChange={(event) => setShowRenameProgressModal(event.target.checked)}/></label>
            <label className="preference-toggle"><span><ListChecks size={17}/><span><strong>{t('prefs.completionReport')}</strong><small>{t('prefs.completionReportHelp')}</small></span></span><input type="checkbox" checked={completionReport} onChange={(event) => setCompletionReport(event.target.checked)}/></label>
            <label className="preference-toggle"><span><Clock3 size={17}/><span><strong>{t('prefs.completionReportAutoClose')}</strong><small>{t('prefs.completionReportAutoCloseHelp')}</small></span></span><input type="checkbox" checked={completionReportAutoClose} onChange={(event) => setCompletionReportAutoClose(event.target.checked)}/></label>
            <label className="preference-toggle"><span><FileText size={17}/><span><strong>{t('prefs.saveLog')}</strong><small>{t('prefs.saveLogHelp')}</small></span></span><input type="checkbox" checked={createExternalRenameLog} onChange={(event) => setCreateExternalRenameLog(event.target.checked)}/></label>
            {createExternalRenameLog && <div className="destination-row standalone"><span><strong>Operation log folder</strong><small>{renameLogFolder || 'Use the active TV or Movie destination; otherwise use the renamed files’ common folder'}</small></span><span className="destination-actions"><button className="secondary" onClick={() => void chooseBaseFolder('Log')}><FolderTree size={14}/>{renameLogFolder ? 'Change' : 'Choose'}</button>{renameLogFolder && <button className="icon-button" aria-label="Clear operation log folder" title="Use the active media destination" onClick={() => setRenameLogFolder('')}><X size={14}/></button>}</span></div>}
          </section>
          <div hidden={preferenceSection !== 'libraries'} className="preferences-library-settings">
          <div className="preference-media-tabs" role="tablist" aria-label="Media settings">
            <button role="tab" aria-selected={preferenceMediaTab === 'shows'} className={preferenceMediaTab === 'shows' ? 'active' : ''} onClick={() => setPreferenceMediaTab('shows')}><Tv size={15}/> {t('prefs.shows')}</button>
            <button role="tab" aria-selected={preferenceMediaTab === 'movies'} className={preferenceMediaTab === 'movies' ? 'active' : ''} onClick={() => setPreferenceMediaTab('movies')}><Film size={15}/> {t('prefs.movies')}</button>
            {extensionMediaTabs.map(({ extension, tab, preferenceKey }) => <button key={preferenceKey} role="tab" aria-selected={preferenceMediaTab === preferenceKey} className={preferenceMediaTab === preferenceKey ? 'active extension-tab' : 'extension-tab'} onClick={() => setPreferenceMediaTab(preferenceKey)}><Sparkles size={15}/> {tab.label}<small>{extension.name}</small></button>)}
          </div>
          {selectedExtensionMediaTab ? (() => {
            const { extension, tab } = selectedExtensionMediaTab;
            const stored = extensionPreferences[extension.id]?.settings ?? {};
            const parentBaseFolder = tab.mediaKind === 'show' ? tvBaseFolder : movieBaseFolder;
            const parentFolderTemplate = tab.mediaKind === 'show' ? showFolderTemplate : movieFolderTemplate;
            const parentFileTemplate = tab.mediaKind === 'show' ? episodeTemplate : movieTemplate;
            const baseFolder = stored[tab.baseFolderSettingKey] ?? parentBaseFolder;
            const folderTemplate = stored[tab.folderTemplateSettingKey] ?? tab.defaultFolderTemplate ?? parentFolderTemplate;
            const fileTemplate = stored[tab.fileTemplateSettingKey] ?? tab.defaultFileTemplate ?? parentFileTemplate;
            const folderSource = stored[tab.folderTemplateSettingKey] !== undefined ? 'Customized for this extension' : tab.defaultFolderTemplate ? 'Using the extension default' : `Inherited from ${tab.mediaKind === 'show' ? 'Shows' : 'Movies'}`;
            const fileSource = stored[tab.fileTemplateSettingKey] !== undefined ? 'Customized for this extension.' : tab.defaultFileTemplate ? 'Using the extension default.' : `Inherited from ${tab.mediaKind === 'show' ? 'Shows' : 'Movies'}.`;
            const folderError = tab.mediaKind === 'show' ? showFolderTemplateError(folderTemplate) : movieFolderTemplateError(folderTemplate);
            const fileError = tab.mediaKind === 'show' ? templateError(fileTemplate) : movieTemplateError(fileTemplate);
            const setSetting = (key: string, value: string) => setExtensionPreferences((current) => ({ ...current, [extension.id]: { ...current[extension.id], enabled: current[extension.id]?.enabled ?? true, settings: { ...(current[extension.id]?.settings ?? {}), [key]: value } } }));
            const clearSetting = (key: string) => setExtensionPreferences((current) => ({ ...current, [extension.id]: { ...current[extension.id], enabled: current[extension.id]?.enabled ?? true, settings: Object.fromEntries(Object.entries(current[extension.id]?.settings ?? {}).filter(([candidate]) => candidate !== key)) } }));
            return <div className="preference-media-panel extension-media-panel" role="tabpanel" aria-label={`${tab.label} settings`}>
              <section className="preference-section extension-inheritance-note"><Sparkles size={18}/><span><strong>{tab.note}</strong><small>Each value inherits from {tab.mediaKind === 'show' ? 'Shows' : 'Movies'} until you customize it here. Clear an override to resume inheriting future changes.</small></span></section>
              <section className={`preference-section destination-settings ${folderError ? 'invalid' : ''}`}><div className="format-heading"><span><h3>{tab.mediaKind === 'show' ? 'Show' : 'Movie'} destination</h3><p>Inherited values are shown until this extension supplies its own override.</p></span></div>
                <div className="destination-row"><span><strong>{tab.mediaKind === 'show' ? 'TV' : 'Movie'} base folder</strong><small>{baseFolder || (tab.mediaKind === 'show' ? 'Create the show folder beside each source' : 'Create the movie folder beside its source')}{stored[tab.baseFolderSettingKey] === undefined ? ' · Inherited' : ' · Customized'}</small></span><span className="destination-actions"><button className="secondary" onClick={() => void chooseExtensionFolder(extension.id, tab.baseFolderSettingKey, tab.mediaKind === 'show' ? 'TV' : 'Movie')}><FolderTree size={14}/>{stored[tab.baseFolderSettingKey] === undefined ? 'Customize' : 'Change'}</button>{stored[tab.baseFolderSettingKey] !== undefined && <button className="icon-button" aria-label="Restore inherited base folder" title="Restore inherited value" onClick={() => clearSetting(tab.baseFolderSettingKey)}><RotateCcw size={14}/></button>}</span></div>
                <div className="folder-template-field"><span><strong>{tab.mediaKind === 'show' ? 'Show' : 'Movie'} folder pattern</strong><small>{folderSource}</small></span><TemplateEditor value={folderTemplate} onChange={(value) => setSetting(tab.folderTemplateSettingKey, value)} ariaLabel={`${tab.mediaKind === 'show' ? 'Show' : 'Movie'} folder pattern`}/></div>
                {stored[tab.folderTemplateSettingKey] !== undefined && <button className="clear-overrides" onClick={() => clearSetting(tab.folderTemplateSettingKey)}><RotateCcw size={13}/>{tab.defaultFolderTemplate ? 'Use extension default' : 'Use inherited folder pattern'}</button>}
                {folderError ? <small className="format-error">{folderError}</small> : <div className="format-preview"><span>Output</span><strong>{tab.mediaKind === 'show' ? joinPath(baseFolder || 'Source folder', formatShowFolder(folderTemplate, 'Example Anime', 2026, '12345', 1)) : joinPath(baseFolder || 'Source folder', formatMovieFolder(folderTemplate, 'Example Anime Movie', 2026, '12345'))}</strong></div>}
              </section>
              <section className={`preference-section format-editor ${fileError ? 'invalid' : ''}`}>
                <div className="format-heading"><span><h3>{tab.mediaKind === 'show' ? 'Episode' : 'Movie'} filename template</h3><p>{fileSource}</p></span>{stored[tab.fileTemplateSettingKey] !== undefined && <button onClick={() => clearSetting(tab.fileTemplateSettingKey)}>{tab.defaultFileTemplate ? 'Use extension default' : 'Use inherited'}</button>}</div>
                <TemplateEditor value={fileTemplate} onChange={(value) => setSetting(tab.fileTemplateSettingKey, value)}/>
                {fileError ? <small className="format-error">{fileError}</small> : <small className="format-help"><button className={`reference-link ${templateReferenceOpen ? 'active' : ''}`} aria-expanded={templateReferenceOpen} onClick={() => setTemplateReferenceOpen((open) => !open)}>Open template reference</button></small>}
              </section>
            </div>;
          })() : preferenceMediaTab === 'shows' ? <div className="preference-media-panel" role="tabpanel" aria-label="Shows settings">
            <section className="preference-section"><h3>Episode order</h3><p>Show numbering and titles always use TVDB Aired so generated filenames match Plex libraries that use TVDB ordering. TMDB continues to supply search, artwork, and supplementary metadata.</p><div className="metadata-overrides"><label><span><strong>Show episodes</strong><small>TVDB Aired is fixed to prevent silent season and episode shifts between providers.</small></span><select value="tvdb-aired" aria-label="Show episode order" disabled><option value="tvdb-aired">TVDB Aired (Plex-compatible)</option></select></label></div>{provider && !provider.tvdbConfigured && <div className="notice"><AlertCircle size={17}/><span><strong>TVDB credentials are not configured.</strong> Add an eligible TVDB API key before sorting shows.</span></div>}</section>
            <section className="preference-section"><h3>Episode matching</h3><label className="preference-toggle"><span><Sparkles size={17}/><span><strong>Match episode names</strong><small>Best effort when numbering and titles disagree</small></span></span><input type="checkbox" checked={titleMatching} onChange={(event) => { setTitleMatching(event.target.checked); addDebug('info', `Episode-title matching ${event.target.checked ? 'enabled' : 'disabled'}`); }}/></label><label className="confidence-threshold"><span><strong>Automatic confirmation</strong><small>Matches at or above this confidence are accepted without review.</small></span><output>{matchConfidenceThreshold}%</output><input type="range" min="50" max="100" step="1" value={matchConfidenceThreshold} aria-label="Automatic match confirmation threshold" aria-valuetext={`${matchConfidenceThreshold}% confidence`} onChange={(event) => setMatchConfidenceThreshold(Number(event.target.value))}/><span className="confidence-range"><small>50%</small><small>100%</small></span></label>{showMatchDecisionId && <div className="destination-row standalone"><span><strong>Rule for {show?.name}</strong><small>{activeShowRule ? `Title matching ${activeShowRule.titleMatching ? 'on' : 'off'} · ${activeShowRule.confidenceThreshold}% confirmation` : 'Use the current matching settings whenever this show is selected.'}</small></span><span className="destination-actions"><button className="secondary" onClick={() => setShowRules((current) => [...current.filter((rule) => rule.showId !== showMatchDecisionId), { showId: showMatchDecisionId, titleMatching, confidenceThreshold: matchConfidenceThreshold, updatedAt: Date.now() }])}>{activeShowRule ? 'Update rule' : 'Save rule'}</button>{activeShowRule && <button className="icon-button" aria-label={`Remove rule for ${show?.name}`} title="Use global matching settings" onClick={() => setShowRules((current) => current.filter((rule) => rule.showId !== showMatchDecisionId))}><X size={14}/></button>}</span></div>}</section>
            <section className="preference-section"><h3>Episode naming</h3><label className="preference-toggle"><span><ListChecks size={17}/><span><strong>Compact multi-episode names</strong><small>Remove part markers and consolidate matching titles when one file contains multiple episodes.</small></span></span><input type="checkbox" checked={compactMultiEpisodeNames} onChange={(event) => setCompactMultiEpisodeNames(event.target.checked)}/></label></section>
            <section className={`preference-section destination-settings ${folderFormatError ? 'invalid' : ''}`}><h3>Show destination</h3><p>Optionally move renamed episodes into a show folder beneath a dedicated TV library.</p>
              <div className="destination-row"><span><strong>TV base folder</strong><small>{tvBaseFolder || 'Create the show folder beside each source'}</small></span><span className="destination-actions"><button className="secondary" onClick={() => void chooseBaseFolder('TV')}><FolderTree size={14}/>{tvBaseFolder ? 'Change' : 'Choose'}</button>{tvBaseFolder && <button className="icon-button" aria-label="Clear TV base folder" title="Create the show folder beside each source" onClick={() => setTvBaseFolder('')}><X size={14}/></button>}</span></div>
              <div className="folder-template-field"><span><strong>Show folder pattern</strong><small>Use seasonFolder for “Season 5” and “Specials” automatically.</small></span><TemplateEditor value={showFolderTemplate} onChange={setShowFolderTemplate} ariaLabel="Show folder pattern"/></div>
              {!folderFormatError && <small className="format-help"><code>{'{{show.name}}'}</code><code>{'{{show.year}}'}</code><code>{'{{show.tvdbId}}'}</code><code>{'{{season}}'}</code><code>{'{{seasonPadded}}'}</code><code>{'{{seasonFolder}}'}</code><code>{'{{isSpecial}}'}</code><button className={`reference-link ${templateReferenceOpen ? 'active' : ''}`} aria-expanded={templateReferenceOpen} onClick={() => setTemplateReferenceOpen((open) => !open)}>Reference</button></small>}
              {folderFormatError ? <small className="format-error">{folderFormatError}</small> : <><div className="format-preview"><span>Season</span><strong>{joinPath(tvBaseFolder || 'Source folder', formatShowFolder(showFolderTemplate, 'Star Trek: The Next Generation', 1987, '71470', 1))}</strong></div><div className="format-preview"><span>Specials</span><strong>{joinPath(tvBaseFolder || 'Source folder', formatShowFolder(showFolderTemplate, 'Star Trek: The Next Generation', 1987, '71470', 0))}</strong></div></>}
            </section>
            <section className={`preference-section format-editor ${formatError ? 'invalid' : ''}`}>
              <div className="format-heading"><span><h3>Episode filename template</h3><p>Lay it out like a script. Runs of whitespace and indentation become one filename space.</p></span><span className="template-heading-actions"><button onClick={() => saveTemplateFavourite('shows')} disabled={Boolean(formatError)}><Heart size={13}/>Save favourite</button><button onClick={() => setEpisodeTemplate(DEFAULT_EPISODE_TEMPLATE)} disabled={episodeTemplate === DEFAULT_EPISODE_TEMPLATE}>Reset</button></span></div>
              <TemplateEditor value={episodeTemplate} onChange={setEpisodeTemplate}/>
              <div className="favourite-template-library">
                <div className="favourite-template-heading"><span><strong>Favourite templates</strong><small>Apply a saved format or keep it updated from the editor above.</small></span><small>{savedEpisodeTemplates.filter((item) => item.mediaKind === 'shows').length}</small></div>
                {savedEpisodeTemplates.some((item) => item.mediaKind === 'shows') ? <div className="favourite-template-list">{savedEpisodeTemplates.filter((item) => item.mediaKind === 'shows').map((favourite) => {
                  const favouriteName = episodeTemplateFavouriteName(favourite);
                  const editingName = templateRenameTarget?.id === favourite.id;
                  return <div className={favourite.template === episodeTemplate ? 'active' : ''} key={favourite.id}>{editingName ? <form className="favourite-template-inline-name" onSubmit={(event) => { event.preventDefault(); saveEpisodeTemplateFavouriteName(); }}><Heart size={13}/><input autoFocus aria-label={`Name for ${favouriteName}`} value={templateRenameDraft} placeholder={episodeTemplateFavouriteName({ ...favourite, name: '' })} onChange={(event) => setTemplateRenameDraft(event.target.value)}/><button className="icon-button save" type="submit" aria-label="Save template name" title="Save name"><Check size={13}/></button><button className="icon-button" type="button" aria-label="Cancel renaming template" title="Cancel" onClick={() => { setTemplateRenameTarget(undefined); setTemplateRenameDraft(''); }}><X size={13}/></button></form> : <><button className="favourite-template-apply" onClick={() => setEpisodeTemplate(favourite.template)}><Heart size={13}/><span><strong>{favouriteName}</strong><small>{favourite.template === episodeTemplate ? 'Currently applied' : favourite.name ? 'Custom name' : 'Automatic name'}</small></span></button><span className="favourite-template-actions"><button className="icon-button" aria-label={`Update ${favouriteName} from current editor`} title="Update from current editor" disabled={Boolean(formatError) || favourite.template === episodeTemplate} onClick={() => updateEpisodeTemplateFavourite(favourite)}><RefreshCw size={13}/></button><button className="icon-button" aria-label={`Rename ${favouriteName}`} title="Rename favourite" onClick={() => renameEpisodeTemplateFavourite(favourite)}><FilePenLine size={13}/></button><button className="icon-button" aria-label={`Delete ${favouriteName}`} title="Delete favourite" onClick={() => { if (window.confirm(`Delete the favourite template “${favouriteName}”?`)) setSavedEpisodeTemplates((current) => current.filter((item) => item.id !== favourite.id)); }}><Trash2 size={13}/></button></span></>}</div>;
                })}</div> : <small className="favourite-template-empty">No favourites saved yet. Adjust the editor, then choose Save favourite.</small>}
              </div>
              {formatError ? <small className="format-error">{formatError}</small> : <small className="format-help"><code>{'{{show.name}}'}</code> <code>{'{{show.tvdbId}}'}</code> <code>{'{{episode.range}}'}</code> <code>{'{{#episodes}}…{{/episodes}}'}</code> <code>{'{{technical}}'}</code> <code>{'{{release.edition}}'}</code> <code>{'{{release.audioCodec}}'}</code> <code>{'{{audio.languageCodes3}}'}</code><button className={`reference-link ${templateReferenceOpen ? 'active' : ''}`} aria-expanded={templateReferenceOpen} onClick={() => setTemplateReferenceOpen((open) => !open)}>Reference</button></small>}
              {singleEpisodeFormatExample && <div className="format-preview"><span>Single</span><strong>{singleEpisodeFormatExample}.mkv</strong></div>}
              {multiEpisodeFormatExample && <div className="format-preview"><span>Merged</span><strong>{multiEpisodeFormatExample}.mkv</strong></div>}
            </section>
          </div> : <div className="preference-media-panel" role="tabpanel" aria-label="Movies settings">
            <section className="preference-section"><h3>Metadata agent</h3><p>Provider switching will be available when additional agents are ready.</p><div className="metadata-overrides"><label><span><strong>Movies</strong><small>TMDB currently supplies movie search, artwork, and metadata.</small></span><select value="tmdb" disabled aria-label="Movie metadata agent"><option value="tmdb">TMDB</option></select></label></div></section>
            <section className={`preference-section destination-settings ${movieFolderFormatError ? 'invalid' : ''}`}><h3>Movie destination</h3><p>Configure the separate library destination that the movie workflow will use.</p>
              <div className="destination-row"><span><strong>Movie base folder</strong><small>{movieBaseFolder || 'Create the movie folder beside its source'}</small></span><span className="destination-actions"><button className="secondary" onClick={() => void chooseBaseFolder('Movie')}><FolderTree size={14}/>{movieBaseFolder ? 'Change' : 'Choose'}</button>{movieBaseFolder && <button className="icon-button" aria-label="Clear movie base folder" title="Create the movie folder beside its source" onClick={() => setMovieBaseFolder('')}><X size={14}/></button>}</span></div>
              <div className="folder-template-field"><span><strong>Movie folder pattern</strong><small>Supports movie, collection, edition, and nested-folder fields.</small></span><TemplateEditor value={movieFolderTemplate} onChange={setMovieFolderTemplate} ariaLabel="Movie folder pattern"/></div>
              {!movieFolderFormatError && <small className="format-help"><code>{'{{movie.name}}'}</code><code>{'{{movie.year}}'}</code><code>{'{{movie.edition}}'}</code><code>{'{{movie.collection.name}}'}</code><code>{'{{movie.tmdbId}}'}</code><code>{'{{movie.imdbId}}'}</code><button className={`reference-link ${templateReferenceOpen ? 'active' : ''}`} aria-expanded={templateReferenceOpen} onClick={() => setTemplateReferenceOpen((open) => !open)}>Reference</button></small>}
              {movieFolderFormatError ? <small className="format-error">{movieFolderFormatError}</small> : <div className="format-preview"><span>Output</span><strong>{joinPath(movieBaseFolder || 'Source folder', formatMovieFolder(movieFolderTemplate, 'Blade Runner: 2049', 2017, '335984'))}</strong></div>}
            </section>
            <section className={`preference-section format-editor ${movieFormatError ? 'invalid' : ''}`}>
              <div className="format-heading"><span><h3>Movie filename template</h3><p>Controls the filename produced by the movie workflow.</p></span><span className="template-heading-actions"><button onClick={() => saveTemplateFavourite('movies')} disabled={Boolean(movieFormatError)}><Heart size={13}/>Save favourite</button><button onClick={() => setMovieTemplate(DEFAULT_MOVIE_TEMPLATE)} disabled={movieTemplate === DEFAULT_MOVIE_TEMPLATE}>Reset</button></span></div>
              <TemplateEditor value={movieTemplate} onChange={setMovieTemplate}/>
              <div className="favourite-template-library">
                <div className="favourite-template-heading"><span><strong>Favourite templates</strong><small>Apply a saved format or keep it updated from the editor above.</small></span><small>{savedEpisodeTemplates.filter((item) => item.mediaKind === 'movies').length}</small></div>
                {savedEpisodeTemplates.some((item) => item.mediaKind === 'movies') ? <div className="favourite-template-list">{savedEpisodeTemplates.filter((item) => item.mediaKind === 'movies').map((favourite) => {
                  const favouriteName = episodeTemplateFavouriteName(favourite);
                  const editingName = templateRenameTarget?.id === favourite.id;
                  return <div className={favourite.template === movieTemplate ? 'active' : ''} key={favourite.id}>{editingName ? <form className="favourite-template-inline-name" onSubmit={(event) => { event.preventDefault(); saveEpisodeTemplateFavouriteName(); }}><Heart size={13}/><input autoFocus aria-label={`Name for ${favouriteName}`} value={templateRenameDraft} placeholder={episodeTemplateFavouriteName({ ...favourite, name: '' })} onChange={(event) => setTemplateRenameDraft(event.target.value)}/><button className="icon-button save" type="submit" aria-label="Save template name" title="Save name"><Check size={13}/></button><button className="icon-button" type="button" aria-label="Cancel renaming template" title="Cancel" onClick={() => { setTemplateRenameTarget(undefined); setTemplateRenameDraft(''); }}><X size={13}/></button></form> : <><button className="favourite-template-apply" onClick={() => setMovieTemplate(favourite.template)}><Heart size={13}/><span><strong>{favouriteName}</strong><small>{favourite.template === movieTemplate ? 'Currently applied' : favourite.name ? 'Custom name' : 'Automatic name'}</small></span></button><span className="favourite-template-actions"><button className="icon-button" aria-label={`Update ${favouriteName} from current editor`} title="Update from current editor" disabled={Boolean(movieFormatError) || favourite.template === movieTemplate} onClick={() => updateEpisodeTemplateFavourite(favourite)}><RefreshCw size={13}/></button><button className="icon-button" aria-label={`Rename ${favouriteName}`} title="Rename favourite" onClick={() => renameEpisodeTemplateFavourite(favourite)}><FilePenLine size={13}/></button><button className="icon-button" aria-label={`Delete ${favouriteName}`} title="Delete favourite" onClick={() => { if (window.confirm(`Delete the favourite template “${favouriteName}”?`)) setSavedEpisodeTemplates((current) => current.filter((item) => item.id !== favourite.id)); }}><Trash2 size={13}/></button></span></>}</div>;
                })}</div> : <small className="favourite-template-empty">No favourites saved yet. Adjust the editor, then choose Save favourite.</small>}
              </div>
              {movieFormatError ? <small className="format-error">{movieFormatError}</small> : <small className="format-help"><code>{'{{movie.name}}'}</code> <code>{'{{movie.year}}'}</code> <code>{'{{movie.tmdbId}}'}</code> <code>{'{{movie.imdbId}}'}</code> <code>{'{{release.edition}}'}</code> <code>{'{{technical}}'}</code> <code>{'{{release.audioCodec}}'}</code> <code>{'{{audio.languageCodes3}}'}</code><button className={`reference-link ${templateReferenceOpen ? 'active' : ''}`} aria-expanded={templateReferenceOpen} onClick={() => setTemplateReferenceOpen((open) => !open)}>Reference</button></small>}
              {movieFormatExample && <div className="format-preview"><span>Output</span><strong>{movieFormatExample}.mkv</strong></div>}
            </section>
          </div>}
          </div>
          <section hidden={preferenceSection !== 'debugging'} className="preference-section developer-settings debug-demo-builder">
            <div className="format-heading"><span><h3>Workspace simulation</h3><p>Enter fake filenames, then run them through the normal TVDB or TMDB search, matching, editing, and progress UI without touching disk.</p></span>{activeDebugDemo && <span className="debug-demo-active"><Bug size={13}/>Demo loaded</span>}</div>
            <div className="debug-demo-controls">
              <label><span>Workspace</span><select value={debugDemoKind} onChange={(event) => { const kind = event.target.value as DebugDemoMediaKind; setDebugDemoKind(kind); setDebugDemoText(kind === 'shows' ? DEBUG_DEMO_SHOW_SAMPLE : DEBUG_DEMO_MOVIE_SAMPLE); }}><option value="shows">TV shows</option><option value="movies">Movies</option></select></label>
              <label className="debug-demo-speed"><span>Step speed <strong>{debugDemoStepMilliseconds} ms</strong></span><input type="range" min="100" max="3000" step="100" value={debugDemoStepMilliseconds} onChange={(event) => { const milliseconds = Number(event.target.value); setDebugDemoStepMilliseconds(milliseconds); setActiveDebugDemo((current) => current ? { ...current, stepMilliseconds: milliseconds } : current); }}/></label>
              <button className="primary" disabled={Boolean(parsedDebugDemo.errors.length) || !parsedDebugDemo.items.length || renaming} onClick={loadDebugDemo}><Bug size={14}/>Load demo workspace</button>
            </div>
            <label className="debug-demo-script"><span>Scenario rows</span><textarea rows={7} spellCheck={false} value={debugDemoText} onChange={(event) => setDebugDemoText(event.target.value)}/></label>
            {parsedDebugDemo.errors.length > 0 && <div className="debug-demo-errors" role="alert">{parsedDebugDemo.errors.map((message) => <span key={message}><AlertCircle size={13}/>{message}</span>)}</div>}
            <div className="debug-demo-legend" aria-label="Demo scenario legend">
              <strong>Legend</strong>
              <code>fake filename | simulation flags</code>
              <dl>
                <div><dt><code>success</code></dt><dd>Complete this row normally (the default).</dd></div>
                <div><dt><code>fail=copying</code></dt><dd>Fail at preparing, copying, flushing, publishing, or removing-source.</dd></div>
                <div><dt><code>copy</code> / <code>rename</code></dt><dd>Show a staged cross-storage copy or a single atomic rename.</dd></div>
                <div><dt><code>sidecars=2</code></dt><dd>Add zero to twenty simulated companion subtitle files.</dd></div>
                <div><dt><code>S02E03</code></dt><dd>TV filenames need episode numbering; the filename is used to find the real show and episode.</dd></div>
                <div><dt><code># note</code></dt><dd>Add a comment; blank lines are ignored.</dd></div>
              </dl>
              <small><ShieldCheck size={13}/>Safe simulation: provider searches are real, but loading and running demo data never watches, probes, creates, renames, copies, or deletes a file. After matching, use the normal inline filename and metadata editors to make further changes.</small>
            </div>
          </section>
          <section hidden={preferenceSection !== 'debugging'} className="preference-section developer-settings"><h3>Manual notification tests</h3><p>Send fixed test notifications without renaming files. Your operating system may suppress them according to its notification or focus settings.</p><div className="destination-row standalone"><span><BellRing size={17}/><span><strong>Native system notifications</strong><small>Test each outcome displayed after a rename operation.</small></span></span><span className="destination-actions"><button className="secondary" onClick={() => void testSystemNotification('success')}>Success</button><button className="secondary" onClick={() => void testSystemNotification('stopped')}>Stopped</button><button className="secondary" onClick={() => void testSystemNotification('error')}>Failure</button></span></div>{debugTestResult && <div className={`debug-test-status ${debugTestResult.status}`} role={debugTestResult.status === 'error' ? 'alert' : 'status'}>{debugTestResult.status === 'success' ? <Check size={13}/> : debugTestResult.status === 'warning' ? <TriangleAlert size={13}/> : <AlertCircle size={13}/>}<span>{debugTestResult.message}</span></div>}</section>
          <section hidden={preferenceSection !== 'debugging'} className="preference-section developer-settings"><h3>Audio tests</h3><p>Play the same sounds used when a rename finishes or fails.</p><div className="destination-row standalone"><span><Volume2 size={17}/><span><strong>Completion chimes</strong><small>Uses the current colour theme’s success and error tones.</small></span></span><span className="destination-actions"><button className="secondary" onClick={() => prepareCompletionChime(palette)?.play()}>Success sound</button><button className="secondary" onClick={() => prepareErrorChime(palette)?.play()}>Error sound</button></span></div></section>
          <section hidden={preferenceSection !== 'debugging'} className="preference-section developer-settings"><h3>Diagnostic tools</h3><p>Inspect local provider, matching, and filesystem activity while reproducing a problem.</p><div className="destination-row standalone"><span><SquareTerminal size={17}/><span><strong>Debug console</strong><small>Session-local diagnostic events; no logs are uploaded.</small></span></span><span className="destination-actions"><button className="secondary" onClick={() => { setDebugDocked(true); setPreferencesOpen(false); void window.mediaRenamer?.dockDebugConsole(); }}><SquareTerminal size={14}/>Open</button><button className="secondary" onClick={() => { setDeveloperMode(false); setDeveloperVersionClicks(0); setDeveloperUnlockMessage(undefined); setDebugDocked(false); setPreferenceSection('advanced'); }}>Disable developer mode</button></span></div></section>
          <div hidden={preferenceSection !== 'about'} className="about-preferences">
            <section className="about-hero">
              <div className="about-logo-lockup">
                <img className="about-app-logo" src={bundledAsset('media-renamer-icon.png')} alt=""/>
                <a className="about-author-badge" href="https://github.com/manix84" target="_blank" rel="noopener noreferrer" aria-label="View Rob's GitHub profile"><span aria-hidden="true" style={{ '--avatar-image': `url(${bundledAsset('rob-avatar.svg')})` } as CSSProperties}/></a>
              </div>
              <h3>Media Renamer</h3>
              <p>A confidence-first desktop renamer for TV episodes and movies.</p>
              <dl className="about-details">
                <div><dt>Version</dt><dd>{appVersion}</dd></div>
                <div><dt>Platforms</dt><dd>Windows, macOS &amp; Linux</dd></div>
                <div><dt>Built by</dt><dd>Rob</dd></div>
                <div><dt>Cost</dt><dd>Free</dd></div>
                <div><dt>Licence</dt><dd>MIT</dd></div>
                <div><dt>Privacy</dt><dd>No ads, no tracking, local-first storage</dd></div>
                <div><dt>Purpose</dt><dd>Preview, organise and safely rename personal TV and movie libraries.</dd></div>
              </dl>
              <div className="about-copy">
                <p>Media Renamer turns inconsistent TV episode and movie filenames into clear, consistent library names. Every proposed change stays visible before anything moves, with collision checks, progress controls and undo support for completed work.</p>
                <p>File paths, preferences, rename history and extensions stay on your computer. Metadata is requested only from the providers needed for the features you choose; the app contains no advertising or behavioural analytics.</p>
                <p>I’m Rob, a software engineer who likes building practical, focused tools that respect the people using them. Media Renamer is free to use, and optional sponsorship helps keep it maintained.</p>
              </div>
              <div className="about-actions">
                <a className="primary" href="https://github.com/manix84/media-renamer" target="_blank" rel="noopener noreferrer"><ExternalLink size={14}/>View source</a>
                <a className="secondary" href="https://github.com/sponsors/manix84" target="_blank" rel="noopener noreferrer"><Heart size={14}/>Sponsor Rob</a>
              </div>
              <small className="about-sponsor-note">Sponsorship supports maintenance, releases and continued free access.</small>
            </section>
            <section className="preference-section provider-credits"><h3>Credits &amp; licences</h3><p>Media Renamer uses independent metadata services and open-source software. Provider names and logos remain the property of their respective owners.</p><div className="provider-credit"><a className="provider-logo-link" href="https://www.themoviedb.org/" target="_blank" rel="noopener noreferrer" aria-label="Visit The Movie Database"><img src={bundledAsset('tmdb-logo.svg')} alt="The Movie Database (TMDB)"/></a><span><strong>The Movie Database</strong><small>This product uses the TMDB API but is not endorsed or certified by TMDB.</small></span></div><div className="provider-credit"><a className="provider-logo-link" href="https://thetvdb.com/" target="_blank" rel="noopener noreferrer" aria-label="Visit TheTVDB"><img className="thetvdb-logo dark-theme-logo" src={bundledAsset('thetvdb-logo-dark.png')} alt="TheTVDB"/><img className="thetvdb-logo light-theme-logo" src={bundledAsset('thetvdb-logo-light.png')} alt="TheTVDB"/></a><span><strong>TheTVDB</strong><small>Metadata provided by TheTVDB. Please consider adding missing information or subscribing. Optional access requires eligible user credentials; Media Renamer does not distribute a shared subscriber PIN.</small></span></div><div className="provider-credit"><a className="provider-logo-link" href="https://anilist.co/" target="_blank" rel="noopener noreferrer" aria-label="Visit AniList"><img className="anilist-logo" src={bundledAsset('anilist-logo.png')} alt="AniList"/></a><span><strong>AniList</strong><small>Enabled anime extensions may request public metadata from AniList after the user grants network access.</small></span></div><div className="provider-credit open-source-credit"><span className="provider-wordmark">Open source</span><span><strong>Application foundations</strong><small>Built with Electron (MIT), React (MIT), TypeScript (Apache-2.0), Vite (MIT), CodeMirror (MIT) and Lucide (ISC). Dependency source and licence details are available from the project repository.</small></span></div></section>
          </div>
            </main>
          </div>
          <div className="preferences-version"><button type="button" aria-label={`Media Renamer version ${appVersion}`} onClick={clickVersion}>Media Renamer {appVersion}</button>{developerUnlockMessage && <span className="preferences-version-message" role="status" key={developerUnlockMessage}>{developerUnlockMessage}</span>}</div>
        </aside>
      </div>}

      {developerMode && debugDocked && (
        <DebugPanel entries={debugEntries} mode="docked" dockPosition={dockPosition} onDockPositionChange={setDockPosition} onResizeStart={beginDockResize} onClear={() => void window.mediaRenamer?.clearDebugEntries()} onPopout={() => {
          setDebugDocked(false);
          void window.mediaRenamer?.openDebugConsole();
        }}/>
      )}
    </div>
  );
}
