# What's New

This file is the source of truth for user-facing release notes. Add noteworthy changes beneath **Unreleased** as they land. Before tagging a release, move those entries into a versioned section whose heading matches the package version.

## [Unreleased]

## [0.11.0] - 2026-12-19

### Added

- Import and export preferences as timestamped JSON backups, with a warning before replacing settings.
- Configure TMDB and TVDB credentials in Preferences when needed.

### Fixed

- Clean up duplicate template favourites and restore movie templates to the Movies tab.
- Load bundled About artwork in packaged builds.
- Improve movie matching, episode code detection, audio language display, and duplicate file handling.

## [0.10.0] - 2026-11-20

### Added

- Episode review now shows discrete rows and supports Ctrl/Cmd and Shift selection when one media file contains multiple episodes.
- Multi-episode filenames can compact matching part titles while preserving the complete episode range, with an option to retain provider titles unchanged.
- The project now has a shorter, screenshot-led README and focused guides for every Preferences section.

### Fixed

- TV show numbering and titles now consistently use TVDB Aired ordering so generated filenames remain aligned with Plex libraries configured the same way.

## [0.9.2] - 2026-11-19

### Fixed

- Updated a vulnerable build-time dependency to prevent excessive resource use when processing malicious glob patterns.

## [0.9.1] - 2026-11-19

### Fixed

- Fresh and upgraded portable profiles now use the bundled TMDB episode provider by default instead of showing a developer-only TVDB `.env` warning; TVDB remains an optional advanced agent only when credentials are configured.

## [0.9.0] - 2026-11-19

### Added

- macOS releases now include universal installer and data-portable downloads that run natively on both Apple silicon and Intel Macs, alongside the smaller Apple silicon editions.

## [0.8.1] - 2026-11-19

### Fixed

- Stopping a cross-device move now cancels the active copy immediately, removes its partial temporary file, and preserves every file that already completed; later per-file failures likewise keep successful renames in place instead of rolling the batch back.

## [0.8.0] - 2026-11-19

### Added

- Windows releases now provide an explicitly unsigned MSI installer, while Windows, macOS, and Linux each provide a data-portable edition that keeps preferences, history, caches, and extensions beside the application.
- A cross-platform installation guide clearly separates installed and portable usage, documents expected unsigned Windows and macOS warnings, and explains checksum and build-provenance verification.

### Fixed

- Show and movie destination settings no longer expose unintended remembered-destination dropdowns beside the folder picker.
- Favourite template rows now show an explicit Rename action that opens an inline name editor; Enter saves, Escape cancels, and an empty value restores the automatic name.

## [0.7.0] - 2026-11-19

### Added

- Optional native system notifications now report completed, stopped, and failed rename operations, and return to Media Renamer when clicked.
- A new Debugging preferences tab provides manual native-notification and completion-sound tests alongside the local debug console.
- TVDB Aired is now the default and authoritative source for Plex-oriented TV episode numbering and titles; TMDB remains an explicit fallback option.
- Unconfirmed match rows now keep their confidence percentage visible and explain the automatic-confirmation threshold and matching evidence that caused review.
- Long-running moves now identify the active file stage, explain destination flushing and finalisation, and warn when storage stops reporting progress.
- Per-row operation badges now use the active one-word stage, such as Copying, Flushing, Finalising, or Removing, instead of a generic Moving label.
- Automatic rename-progress scrolling now centres the active item's compact header instead of its potentially large expanded companion-file list.
- Active subtitles, artwork, and other sidecars now receive their own highlighted operation stage and percentage instead of appearing as one long parent-file rename.
- Switching a movie-like miniseries batch to TV now automatically searches for its show when filenames use numbered Part, Pt, CD, or Disc markers.
- Rename-list preparation and finalisation now appear as batch-level stages beside View progress instead of being attached to the first and last media rows.
- Rows remain Pending while their filesystem setup is being prepared, becoming active only when rename or copy work actually begins.
- Long active filenames now wrap safely inside the progress dialog instead of overflowing its stage panel.
- TV and movie filename templates now start with editable default favourites, support recognisable field-derived names, and can be reapplied, updated, renamed, or deleted; Anime inherits the corresponding regular template until independently customized.
- The Move files/In place choice now remains unchanged between batches while still returning to Move files after an application restart.
- Movie rows can now be selected and deselected to show a full-height details sidebar with artwork, description, genres, collection information, and principal cast.
- Poster enlargement now lives in the movie details sidebar, while movie and show clearart can also be opened at full size; row poster thumbnails no longer open the artwork viewer.

### Fixed

- Packaged macOS builds now load their interface correctly instead of opening an empty window.

## [0.6.0] - 2026-11-12

### Added

- The project website now offers Light, Dark, and automatic system themes, with a matching genuine app screenshot populated from real Severance artwork and Season 1–2 episode metadata.

### Fixed

- macOS release bundles now receive a complete ad-hoc signature so Gatekeeper no longer misidentifies the unsigned application as damaged.

## [0.5.0] - 2026-11-12

### Added

- A dedicated Media Renamer website now introduces the confidence-first workflow, provides current platform downloads, and documents privacy, verification, and the pending SignPath Foundation signing programme.

## [0.4.1] - 2026-11-12

### Added

- Media Renamer is now published under the MIT License, with SHA-256 checksums, verifiable GitHub build provenance, and clear installation guidance for unsigned macOS and Windows releases.

## [0.4.0] - 2026-11-12

### Added

- A dedicated About preferences tab now brings together Media Renamer's purpose, privacy details, author links, provider credits, and open-source licence acknowledgements.

## [0.3.0] - 2026-11-11

### Added

- TMDB is now the default source for TV episode ordering, with persisted optional TVDB aired ordering for users who configure their own eligible credentials.
- Provider credits now include TMDB's approved logo and required notice, alongside clear TVDB and AniList usage disclosures.
- Release builds now compile the protected TMDB credential into a stripped, fixed-origin native request helper so packaged apps work without asking users to configure provider credentials.

## [0.2.2] - 2026-11-11

### Fixed

- Windows releases now publish distinct installer and portable executable filenames instead of allowing one target to overwrite the other.

## [0.2.1] - 2026-11-11

### Fixed

- Cross-platform release tests no longer apply POSIX file-mode expectations on Windows, where those permission bits are not supported.

## [0.2.0] - 2026-11-11

### Added

- Cross-platform packaging for Linux, Windows, and macOS through GitHub Actions, including AppImage, Debian, RPM, USB-portable, NSIS, DMG, and ZIP releases.
- Automatic semantic version selection, release-note rollover, and regenerated GitHub Releases whenever a prepared change reaches `main`.
- Community health files for contribution, support, security, and issue reporting.
- Nested rename progress for movie batches, showing both overall file progress and progress through each movie's video and associated sidecars.
- Clickable movie-row posters using the same full-size, zoomable preview as TV-show artwork.
- Rename progress recovery after a renderer refresh, with the live dialog and Stop/Undo controls restored automatically and a persistent **View progress** action.
- Bidirectional episode navigation: selecting a file highlights its matched episode(s), while selecting an episode highlights and reveals its associated file(s); click again to toggle the selection off, click away, or wait 40 seconds.
- Smoother rename progress during cross-filesystem moves, detecting separate filesystems before attempting an atomic rename, reporting bytes copied within the active file, and distinguishing pending work with moving stripes from measurable work with a periodic progress sweep.
- Split-title episode handling that offers either episode or the combined match, while using the first episode number and a shared title without trailing part markers for combined filenames.
- A selected-episode detail pane in the episode sidebar with the episode capture and description.
- Reliable TVDB episode captures fetched through the trusted Electron host, with validated image responses and a clean placeholder when artwork cannot be loaded.
- TMDB episode captures merged into TVDB-aired metadata by season and episode number when TVDB does not provide an image.
- Episode-grouped rename progress that counts videos as episodes while tracking each episode's subtitles and other sidecars on a secondary progress bar.
- Light-background show and movie clearlogos selected in TMDB quality order, with a tight dark outline preserving the original logo colours and keeping pale artwork legible.
- Automatic TVDB discovery when TMDB has no show result or a selected TMDB show lacks a usable TVDB cross-reference.
- Media-detail pills aligned beneath the original filename they describe, with match evidence available by hovering over the proposed filename.
- Inline proposed-filename editing by double-click, with companion files following the edited basename.
- Windows-compatible sanitization of slashes and other reserved characters in provider-supplied show, movie, collection, and edition folder names.
- Red warning treatment for the `UNCENSORED` media flag.
- A clear restart prompt instead of a raw IPC error when a development renderer is newer than its running Electron host.
- Rename execution on virtual and cloud-backed filesystems that do not support hard links, using native rename or temporary-copy publication instead.
- A documented self-contained provider and release-security plan covering credential containment, Electron hardening, artifact inspection, provenance, and rotation.

## [0.1.0] - 2026-10-26

### Added

- Confidence-first TV episode and movie matching with explicit review for uncertain results.
- Safe rename and move execution with preflight validation, durable history, rollback, and undo.
- Configurable naming templates, release metadata detection, subtitle organisation, and optional Plex sidecars.
- Saved library roots, repeatable batch queues, appearance themes, localization, and developer diagnostics.
- A capability-gated extension system with Anime library routing and declarative examples.

### Security

- Provider credentials remain in the Electron main process.
- Filesystem operations and extension manifests are validated at the application boundary.

[Unreleased]: https://github.com/manix84/media-renamer/compare/v0.11.0...HEAD
[0.11.0]: https://github.com/manix84/media-renamer/releases/tag/v0.11.0
[0.10.0]: https://github.com/manix84/media-renamer/releases/tag/v0.10.0
[0.9.2]: https://github.com/manix84/media-renamer/releases/tag/v0.9.2
[0.9.1]: https://github.com/manix84/media-renamer/releases/tag/v0.9.1
[0.9.0]: https://github.com/manix84/media-renamer/releases/tag/v0.9.0
[0.8.1]: https://github.com/manix84/media-renamer/releases/tag/v0.8.1
[0.8.0]: https://github.com/manix84/media-renamer/releases/tag/v0.8.0
[0.7.0]: https://github.com/manix84/media-renamer/releases/tag/v0.7.0
[0.6.0]: https://github.com/manix84/media-renamer/releases/tag/v0.6.0
[0.5.0]: https://github.com/manix84/media-renamer/releases/tag/v0.5.0
[0.4.1]: https://github.com/manix84/media-renamer/releases/tag/v0.4.1
[0.4.0]: https://github.com/manix84/media-renamer/releases/tag/v0.4.0
[0.3.0]: https://github.com/manix84/media-renamer/releases/tag/v0.3.0
[0.2.2]: https://github.com/manix84/media-renamer/releases/tag/v0.2.2
[0.2.1]: https://github.com/manix84/media-renamer/releases/tag/v0.2.1
[0.2.0]: https://github.com/manix84/media-renamer/releases/tag/v0.2.0
[0.1.0]: https://github.com/manix84/media-renamer/releases/tag/v0.1.0
