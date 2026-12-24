# VaultPlay — Specification

## 1. Overview & Guardrails

**VaultPlay** is an offline, local-only music player for Android, built for people who keep their own audio files on their device. It supports **Android 11 (API 30)** and later (`minSdk = 30`, `compileSdk = 36`, `targetSdk = 36` / Android 16).

- **Offline-first and private:** No accounts, streaming, cloud sync, or telemetry. Local playback works completely offline; **online metadata lookup is strictly user-initiated** (batch-fetching song metadata and cover art from the MusicBrainz API + Cover Art Archive directly from the frontend, with optional manual editing; no background or automatic network calls).
- **Organized by tags and folders:** Songs are grouped by artist, album, and genre, and the device's folder structure is kept.
- **One-handed use:** Interactive touch targets of at least **48 dp** everywhere.
- **Strict wording:** Use `Songs`, `Albums`, `Artists`, `Genres`, `Folders`, and `Queue`. Never use `"Tracks"`, `"Playlists"`, `"For You"`, `"Discover"`, or `"Radio"` in user-facing copy.
- **Out of scope:** AI/LLM features, year-based views or filters, iOS and CarPlay, equalizer, playlists, lyrics, watch apps, Android Automotive OS. *(Phone-projected **Android Auto** is in scope via FR-7; user-initiated MusicBrainz metadata completion, manual editing, and file renaming are in scope via FR-8.)*
- **Initial theme scope (v1):** **Light variant (`Daylight & Teal`) only.** Dark variant (`Midnight & Teal`) and system/manual theme override are deferred to a follow-up phase, while all UI styling uses semantic theme tokens so Dark mode can be enabled later without screen refactors.
- **Design reference & precedence:** Stitch project **`VaultPlay - Offline Music Player App`** (`projects/4786429181605472862`, Light screens) and future exported reference files (`DESIGN.md`, `tailwind.config.js`, `components/*.html`, `screens/*/*.html`). **Where Stitch or design reference files conflict with this spec, this spec wins.** (See [Section 8](#8-stitch-alignment-status) for Stitch sync status.)

### Technical Decisions

| Area | Decision |
| :--- | :--- |
| **Framework** | React Native `0.86.3` (**New Architecture**), **Expo SDK 57 (`~57.0.34`) with Prebuild (CNG) + custom Dev Client**, React `19.2.3`, **TypeScript in `strict` mode**, Android only. *(Stay on Expo SDK 57 for v1: SDK 58 breaks NativeWind v4.)* |
| **Android SDK** | `minSdk = 30` (Android 11), `compileSdk = 36`, `targetSdk = 36` (Android 16) via `expo-build-properties` |
| **Styling** | **NativeWind v4** (`nativewind@4.2.7` + hoisted `react-native-css-interop@0.2.7` + pinned `react-native-reanimated@4.5.1` & `react-native-worklets@0.10.1`) mapped to VaultPlay semantic design tokens (`tailwind.config.js`) |
| **Icons** | Material Symbols Outlined (bundled offline; filled variant on primary play/pause) |
| **Playback** | [`react-native-audio-browser`](https://github.com/radio-garden/react-native-audio-browser) exact-pinned at **`1.0.1`** (MIT) + **`react-native-nitro-modules@0.37.2`** (no `^` or `~`). Verified in Milestone 1 behind `src/playback/PlaybackService.ts`. |
| **Storage** | Local SQLite database on the device via `expo-sqlite` (`~57.0.7`), abstracted behind `SqlExecutor` (`src/storage/database.ts`) for Node/Jest unit tests |

- **Monetization & playback abstraction:** The app will be monetized. All playback, queue, and Android Auto browse-tree/session calls MUST go through a single internal interface so the playback library can be replaced without changing UI or domain logic. The fallback is `@rntp/player` with a paid license.

### Rules for the Coding Agent

1. **Real-device spike before UI:** Before building screens, prove on a real Android device that the playback library plays local files (including verifying ALAC), edits the queue, and works with Android Auto (including when the phone app is closed). Report what fails.
2. **Verify current docs:** Check current library documentation before using an API. Do not rely on memory.
3. **Requirement-driven tests:** Write tests from the requirements before marking one done.
4. **Destructive action safety:** Never delete a user's file without the confirmation dialog.
5. **Honest reporting:** If a requirement cannot be met, report it. Do not silently drop or fake it.

---

## 2. Functional Requirements

### FR-1 Library scan

- **Formats:** MP3, FLAC, AAC/M4A, WAV, OGG/Opus, and ALAC. Verify ALAC playback on target devices, and detect codec from container/stream metadata rather than extension alone (`.m4a` may contain AAC or ALAC).
- **Tags:** Reads ID3v2, Vorbis comments, MP4 atoms, and RIFF/WAV tags consistently across both MediaStore and SAF-picked folders. *(While `MediaStore.Audio.Media.GENRE` and `RELATIVE_PATH` exist on all API 30+ devices, a native tag reader is still used for RIFF/WAV tags, exact codec detection such as ALAC vs. AAC and Opus vs. Vorbis, and SAF URIs.)*
- **Tag scope:** Organization uses `artist`, `album`, and `genre` only (no `year` or `albumArtist`). `title`, `trackNumber`, `duration`, `artwork`, `codec`, `fileSizeBytes`, and `dateAdded` are read for display and ordering.
- **Missing values (normalized at scan time):**
  - `title` → file name without extension
  - `artist` → `"Unknown Artist"`
  - `album` → parent folder name
  - `genre` → `"Unknown Genre"`
- **Incremental rescan & resilience:** A rescan adds, updates, and removes only what changed, preserving stable `Song.id` values for unchanged files so queue and playback state remain valid. A corrupt file is skipped and logged.
- **Rescan triggers:**
  - Automatically after permission grant or SAF folder selection.
  - Automatically (incremental diff) on app launch and foreground resume.
  - Manually via **pull-to-refresh** on Library screens (toast: `"Scanning device folders for audio..."`) and via `"Scan device again"` on Empty Library.

### FR-2 Library and folders

- **Tabs:** `Songs`, `Albums`, `Artists`, `Genres`, `Folders`.
- **Albums:** Grouped strictly by `(album, artist)` and ordered by `trackNumber ASC NULLS LAST`, then `title ASC`. `Album.genre` is derived as the most frequent genre among the album's songs (falling back to `"Unknown Genre"`).
- **Folders:** Mirrors the device folder structure, including nested folders such as `/Music/Salsa`. Folders without direct supported audio files are hidden. The `Folders` tab displays a flat list of audio-containing folders showing folder name and full display path (`"{N} songs · {displayPath}"`); `Folder.parentId` is stored in SQLite to retain exact directory ancestry.

### FR-3 Playback

- **Controls:** Play, pause, seek, previous, next, shuffle, repeat (`off` / `all` / `one`).
- **Background & hardware:** Continues in the background and with the screen locked, with media notification, Bluetooth (AVRCP), and headset controls.
- **Audio focus:** Pauses on phone calls and when headphones disconnect (`ACTION_AUDIO_BECOMING_NOISY`).
- **Persistence:** Queue (`Up next`), current song, playback position (`positionMs`), shuffle, repeat, and `sourceContext` are persisted and restored after app restart.
- **Context playback:** Tapping a song in Library, Detail, or Search starts playing it immediately and populates `Up next` with the remaining songs in that view's current order, updating `sourceContext`.

### FR-4 Queue

- **Swipe to queue:** Swiping a song right on any song row adds it to the end of `Up next`, with haptic feedback and an `"Added to queue"` toast containing an **Undo** action.
- **Song menu:** Offers the same `"Add to queue"` action (triggering the same toast with **Undo**).
- **Queue editing:** `Up next` supports drag to reorder, swipe left (and remove button) to remove, and `Clear`.
- **`Clear` behavior:** Clears **`Up next` only**, leaving the currently playing song in `"Now playing"` intact and showing the empty `Up next` state.
- **Duplicate handling:** Queue entries use unique internal item IDs (`queueItemId`) so the same song can be queued multiple times and reordered/removed unambiguously.

### FR-5 Search

- **Scope:** Matches song `title`, `artist`, `album`, and `genre` (never years).
- **Matching:** Case-insensitive and accent/diacritic-insensitive (`"cancion"` finds `"Canción"`), backed by Unicode NFD diacritic-stripped normalized columns / SQLite FTS5 (`unicode61 remove_diacritics 2`), updating live while typing.
- **Results:** Displays `"{N} matching songs"` (with full interactive song rows) plus matching **Albums**, **Artists**, and **Genres**.

### FR-6 Share and delete

- **Share:** Sends the audio file through the Android share sheet (`Intent.ACTION_SEND` with `content://` URI and `FLAG_GRANT_READ_URI_PERMISSION`).
- **Delete:** Permanently removes the physical audio file, its SQLite library entry, and all of its queue entries — **only after confirmation** in VaultPlay's `Delete confirmation` dialog.
- **OS confirmation (MediaStore, API 30+):** Confirming VaultPlay's dialog triggers `MediaStore.createDeleteRequest()` for MediaStore files (presenting Android's OS-level delete confirmation — two-step UX explicitly accepted), or `DocumentsContract.deleteDocument()` for SAF-picked files. DB/queue removal and the `"Deleted {filename} from device"` toast execute only after physical deletion succeeds.
- **Currently playing delete:** If the deleted song is currently playing, playback advances to the next queued song (or stops cleanly and hides the mini-player if `Up next` is empty).

### FR-7 Android Auto

- **Browse tree:** Exposes `Artists`, `Albums`, `Genres`, and `Folders` as Android Auto's 4 root browse tabs (intentionally omitting flat `Songs` and a separate `Queue` tab; the active queue remains accessible through Android Auto's native Now Playing queue view), and controls playback.
- **App-closed support:** Works when the phone app is closed (cold-started via `MediaLibraryService`), using Android Auto's platform car screens, including while offline (`androidControllerOfflineError: false`).

### FR-8 Batch Metadata Update & File Renaming (Frontend-Only)

- **Multi-select entry:** Long-pressing any song row in Library, Detail, or Search fires light haptic feedback and enters multi-select mode (`Select Songs for Metadata`) with that song selected. Tapping any row in multi-select mode toggles its selection.
- **Selection controls:** Header displays `"{N} selected"` and `"{total} songs on device"` alongside a `"Select all"` / `"Clear"` toggle button (e.g., selecting 10 of 100 songs, or all 100 songs). Whenever `N >= 1` songs are selected, the bottom contextual action bar displays **`Get metadata ({N})`** and **`Edit manually`**. Exiting via `close` or system Back clears the selection.
- **Mandatory overwrite warning:** Before any fetch or file modification runs, `Update Metadata & File Names` MUST display a prominent `error-container` warning explicitly advising the user that the operation updates the `{N}` selected songs with new metadata, song name, and cover art, **removing and replacing** their previous file names, tags, and embedded covers.
- **Frontend-only MusicBrainz + Cover Art Archive lookup:**
  - All network requests execute directly from the frontend (no custom backend server) and **only** after the user taps `Fetch & update {N} songs`.
  - **Offline guard:** If the device is offline when starting a MusicBrainz fetch, abort cleanly with an error toast (`"No internet connection. Connect to fetch metadata."`) without modifying any files.
  - **Query normalization:** Build lookup queries from existing non-default tags (`title`, `artist`, `album`) or regex-cleaned filenames (stripping leading track numbers like `1_` / `01 - `, extensions, underscores, and noise tokens such as `[320kbps]` / `(Official Audio)`), validating candidate recordings against `durationMs` tolerance when available.
  - **Rate-limit compliance:** Send a consistent, identifiable `User-Agent` header (`VaultPlay/{version} ({contact})`) and pace frontend MusicBrainz requests sequentially at **≤ 1 request per 1.1 seconds** with exponential backoff on HTTP `429` / `503`.
  - **Cover art fetch:** When a MusicBrainz release/release-group match is found, fetch front cover artwork from **Cover Art Archive** (e.g., `front-500`), falling back gracefully without failing the song if no cover image is available.
- **Optional manual overrides:**
  - **Single song (`N = 1`):** User may optionally override `Song name`, `Artist`, `Album`, `Genre`, and `Cover art` (picking a local image via Android's system photo picker).
  - **Multiple songs (`N > 1`):** Only batch-safe shared fields (`Artist`, `Album`, `Genre`, and `Cover art`) are editable; `Song name` is hidden/disabled to prevent overwriting distinct titles and causing filename collisions.
  - Non-empty manual overrides take precedence over fetched MusicBrainz values. Tapping `Edit manually` focuses the `Manual edit` section and also supports saving manual-only edits offline without calling MusicBrainz.
- **File renaming (`Song Name - Artist.ext`):**
  - Every updated file is renamed in its existing parent folder to `{sanitizedTitle} - {sanitizedArtist}.{ext}`, preserving its original file extension (`.mp3`, `.flac`, `.m4a`, `.wav`, `.ogg`, etc.).
  - **Sanitization & collision safety:** Strip/replace Android-illegal filename characters (`/ \ : * ? " < > |` and control characters), collapse repeated spaces, and trim trailing dots/spaces. If a different file with the exact target name already exists in the same folder, append a numeric suffix (`Song Name - Artist (2).ext`) so no existing file is overwritten.
- **Execution, unmatched handling & sync:**
  - Executes immediately upon tapping `Fetch & update {N} songs` (after any required Android `MediaStore.createWriteRequest` OS confirmation), showing live progress (`"Updating {done} of {total}..."`) and a `Cancel` action that stops remaining songs cleanly without corrupting the in-flight file.
  - **Unmatched songs are skipped unchanged** (retaining their original filename, tags, and cover art).
  - For each updated song, write tags + embedded cover art to the physical audio file, update local cached artwork (`expo-file-system`), update VaultPlay's SQLite database (`songs`, `songs_fts`, derived albums/artists/genres) preserving `Song.id` where possible, and refresh active playback metadata if the currently playing song was modified.
  - Show a completion summary toast (e.g., `"Updated 8 of 10 songs · 2 unmatched"` or `"Updated 10 songs"`).

---

## 3. Design System

**Phase 1 active theme:** Light (**Daylight & Teal**).
**Deferred (post-v1):** Dark (**Midnight & Teal**) and system/manual theme override. All components MUST consume semantic token names (e.g., `bg-surface`, `text-on-surface`, `bg-primary`) so Dark mode can be switched on later without touching screen layouts.

### Colors

| Token | Light (Active v1) | Dark (Deferred) | Use |
| :--- | :--- | :--- | :--- |
| `primary` | `#00685F` | `#6BD8CB` | Play button, active tab, progress, active song highlight |
| `on-primary` | `#FFFFFF` | `#003732` | Content on primary |
| `primary-container` | `#008378` | `#29A195` | Secondary emphasis |
| `secondary-container` | `#C2EBE3` | `#274D48` | Icon badges, active chips |
| `tertiary` | `#924628` | `#FFB59A` | Accents, badges |
| `error` | `#BA1A1A` | `#FFB4AB` | Delete, permission warning |
| `error-container` | `#FFDAD6` | `#93000A` | Error badge background |
| `surface` / `background` | `#F8F9FF` | `#031427` | Screen background |
| `surface-container-lowest` | `#FFFFFF` | `#000F21` | Cards, search bar, sheets |
| `surface-container-low` | `#EFF4FF` | `#0B1C30` | Song rows, secondary cards |
| `surface-container` | `#E5EEFF` | `#102034` | Mini-player, bottom sheets |
| `surface-container-high` | `#DCE9FF` | `#1B2B3F` | Secondary buttons, inactive tabs |
| `on-surface` | `#0B1C30` | `#D3E4FE` | Headings, song titles |
| `on-surface-variant` | `#3D4947` | `#BCC9C6` | Subtitles, durations |
| `outline-variant` | `#BCC9C6` | `#3D4947` | 1 dp dividers and borders |

### Typography

Bundle all three font families locally for offline use:

| Style | Font | Size / Line height | Use |
| :--- | :--- | :--- | :--- |
| `display-lg-mobile` | Red Hat Display 700/600 | 28 / 34 | Screen titles |
| `headline-lg` | Red Hat Display 700/600 | 24 / 30 | State headings, Now Playing song |
| `headline-md` | Red Hat Display 700/600 | 20 / 26 | Detail and dialog headings |
| `title-md` | Commissioner 400/600 | 16 / 22 | Row and album titles |
| `body-md` | Commissioner 400/600 | 14 / 20 | Subtitles, helper text |
| `label-lg` | Commissioner 400/600 | 14 / 20 | Buttons, tabs |
| `mono-md` | Red Hat Mono 500, tabular | 13 / 18 | Playback times |
| `mono-sm` | Red Hat Mono 500, tabular | 12 / 16 | Durations, paths, codec, size |

### Spacing, Shape & Motion

- **Spacing:** Page margin `16 dp`; row spacing `8–12 dp`; section spacing `24–32 dp`; minimum touch target `48 dp`.
- **Radii:** Thumbnails `8 dp`; cards, mini-player, and sheets `12–24 dp`; primary buttons, play button, chips, and tabs fully rounded (`9999`).
- **Motion:** State changes `100 ms ease-out`; sheet enter `220 ms cubic-bezier(0.2, 0, 0, 1)`; sheet exit `150 ms cubic-bezier(0.3, 0, 1, 1)`.

---

## 4. Screens

**Global rules:**
- All **Library, Detail, and Search** screens show the **Mini-player** whenever a song is loaded (hidden when nothing is loaded; **not** shown on `Now Playing` or `Queue`).
- All **song rows** across Library, Detail, and Search support **swipe right to queue** (revealing a teal `"Queue"` pill, firing haptics + `"Added to queue"` toast with **Undo**) and opening the **`Song menu` bottom sheet** via `more_vert`.
- Stick strictly to the elements below; do not add unrequested header buttons (no extra `search` or `playlist_add` buttons on Detail, Now Playing, or Queue headers) and show **no years anywhere**.

### Music access permission
- Top bar: logo, `"VaultPlay"`, badge `"Offline only"`.
- Title: `"Access music stored on your device"`.
- Subtitle: `"VaultPlay scans your local audio files and mirrors your folders—like Salsa or Jazz—without accounts, streaming, or uploads."`
- Cards:
  - `"Automatic metadata library"`: `"Organizes songs, albums, artists, and genres from your file tags."`
  - `"Mirrors your folders"`: `"Browse your exact device folders whenever you want."`
  - `"Private by design"`: `"Audio files stay on your phone. Nothing is ever sent online."`
- Primary CTA: `"Allow music access"` → opens system permission prompt, then navigates to `Library`, `Empty library`, or `Permission denied`.
- Secondary CTA: `"Choose folders manually"` → opens system SAF folder picker (`ACTION_OPEN_DOCUMENT_TREE`), then scans picked folder(s) and navigates to `Library` or `Empty library`.
- Footer: `"You can pick specific folders like /Music/Salsa in the system file picker."`

### Permission denied
- Top bar: logo, `"VaultPlay"`, `"Offline player"`.
- Error badge, `"Music access is off"`, `"VaultPlay needs permission to read audio files stored on your device. Nothing leaves your phone."`
- Numbered steps: `1. Open your device Settings`, `2. Allow Music & Audio access for VaultPlay`.
- `"Open Settings"` opens the app's Android settings screen, showing toast `"Opening app permission settings"`.
- `"Try again"` rechecks permission and rescans (also recheck automatically when returning to the foreground).

### Library
- Header: `"Library"`, `"{N} songs on device"`, `Shuffle` pill button, and `Search` icon button.
- Horizontal pill tabs below: `Songs`, `Albums`, `Artists`, `Genres`, `Folders`.
- Pull-to-refresh triggers an incremental rescan with toast `"Scanning device folders for audio..."`.
- **Songs:** Hint `"Swipe a song right to add to queue"`; interactive sort chip (`A–Z`, `Recently Added`, `Duration`). Row: `48 dp` artwork, title, artist, duration, `more_vert` menu button. Tap plays. Swipe right reveals teal `"Queue"` pill.
- **Albums:** `"{N} albums on device"`, `A–Z`, two-column grid with artwork, title, artist, `"{N} songs"` *(no year)*. Shuffle shows toast `"Shuffling {N} local albums"`.
- **Artists:** `"{N} artists on device"`, `A–Z`; avatar, name, `"{X} albums · {Y} songs"`, chevron.
- **Genres:** `"{N} genres"`, sort `"By songs"`; icon, name, `"{N} songs"` *(no year range)*, chevron.
- **Folders:** `"{N} folders on device"`, badge `"Device storage"`, and a compact `"Choose folder"` action (for adding SAF folders post-onboarding); rows with folder icon, name, `"{N} songs · {displayPath}"`, chevron.

### Empty library
- Library header with `"0 songs on device"`, `Search`, and tabs.
- `"No music files found"`. `"Copy MP3, FLAC, AAC, or WAV files into your device's Music or Downloads folder, then scan again."`
- Card `"Folders checked"`: `/Music · /Downloads` (plus any SAF-picked folder paths).
- `"Scan device again"` rescans, showing toast `"Scanning device folders for audio..."`.
- `"Choose folder"` opens the SAF folder picker.

### Detail screens
Each has a **Back button** in the header (no extra `search` or `playlist_add` actions).
- **Album:** Artwork (`160–180 dp`), title, tappable artist (navigates to Artist detail), `"{genre} · {N} songs · {duration}"` *(no year)*, `Play all` and `Shuffle`, track-number ordered song list.
- **Artist:** Artwork, name, `"{primaryGenre} · {N} albums · {N} songs"` *(no year range)*, `Play all` and `Shuffle`, `Albums` section *(no year on cards)*, `Songs` section with `"{shown} of {total}"` (displays up to **5 songs** initially with a `"Show all ({total})"` action when `total > 5`).
- **Genre:** Name, `"{N} songs"`, `Play all` and `Shuffle` *(no decade/year filters or year sort)*, rows with title, artist *(no year)*, duration.
- **Folder:** Name, `displayPath`, `"{N} files"`, swipe hint, rows with title, `artist · album`, duration.

### Search
- Back button, search input (`"Songs, albums, artists, and genres"`), clear button.
- Recent or suggested non-year chips (e.g. `"Salsa"`, `"Jazz"`) with a clearable active filter.
- `"{N} matching songs"` (full interactive song rows with artwork, swipe-to-queue, and `more_vert`), plus matching **Albums**, **Artists**, and **Genres** sections.

### Mini-player
- Docked above the bottom safe area on Library, Detail, and Search screens (hidden when `currentSongId === null`).
- Top `1 dp` `outline-variant` border and a **`3 dp` `primary` progress bar** along the top edge.
- `44 dp` artwork, title, artist, **Play/Pause** button (`48 dp`), and **Next** button (`48 dp`).
- Tapping the body opens `Now Playing`.

### Now Playing
- Header: **Dismiss chevron** (`expand_more`), centered source context (e.g., `"Playing from folder"` + `/Music/Salsa`), and **Queue** icon button *(no Search icon)*.
- Large artwork, title, `artist · album` *(no year)*, codec badge (e.g. `FLAC`, `MP3`, `ALAC`).
- Seek bar with elapsed and total time (`mono-md`, tabular).
- Transport row: `Shuffle`, `Previous`, `Play/Pause`, `Next`, `Repeat`.
- Footer pill: `"Up next: {title}"` (or `"Queue"` when `Up next` is empty) opening `Queue`.

### Queue
- Header: **Close button** (`close`), `"Queue"`, `"Clear"` *(no Search icon)*.
- `"Now playing"` row (current song), followed by `"Up next ({N} songs)"` with drag handles, swipe-left to remove, and remove button.
- Empty `Up next` state: `"Queue is empty. Swipe any song right in Library to add it here."`
- No mini-player shown on this screen.

### Song menu (Bottom sheet)
- Header: artwork, title, `artist · album · duration`, `filePath`.
- Actions: `"Add to queue"`, `"Share"`, `"Delete"` (`error` color), `"Cancel"`.

### Delete confirmation
- Title: `"Delete song from device?"`
- Body: `"This permanently removes the audio file from your device storage and cannot be undone."`
- Preview card: artwork, title, `artist · duration`, `filePath · formattedSize`.
- Actions: `"Cancel"` or `"Delete file"` (`error` fill).
- After confirmed physical deletion: toast `"Deleted {filename} from device"`.

### Select Songs for Metadata (Multi-select mode)
- Entered by long-pressing any song row in Library, Detail, or Search. Replaces the Mini-player with the contextual selection bar while active.
- **Sticky header** (`border-b outline-variant`):
  - Left: `close` icon button (`48 dp`, exits selection mode), title `"{N} selected"` (`headline-md`, `tabular-nums`), subtitle `"{total} songs on device"` (`body-md`, `tabular-nums`).
  - Right: pill toggle button (`48 dp` min height, `surface-container-high`) labeled `"Select all"` (switches to `"Clear"` when all songs in the current list are selected).
- **Helper hint row:** `touch_app` icon (`primary`) + `"Long-press a song to select · Tap to toggle"`.
- **Selectable song rows** (`min-h 72 dp`, `surface-container-lowest`, selected border `primary/40`, unselected `outline-variant`):
  - Leading checkbox (`primary`), `48 dp` cover artwork, `title` (`title-md`), `artist` (`body-md`), and current physical filename (`mono-sm`, e.g., `track_04_final.mp3`). Tapping anywhere on the row toggles selection.
- **Sticky bottom action bar** (`surface-container`, `border-t outline-variant`, visible whenever `N >= 1`):
  - Primary pill CTA (`primary`, `48 dp` min height): `auto_fix_high` icon + `"Get metadata ({N})"` → opens `Update Metadata & File Names` in fetch mode.
  - Secondary pill CTA (`surface-container-high`, `48 dp` min height): `edit` icon (`primary`) + `"Edit manually"` → opens `Update Metadata & File Names` focused on `Manual edit`.

### Update Metadata & File Names
- No Mini-player shown on this task-flow screen.
- **Sticky header** (`border-b outline-variant`): `arrow_back` button (`48 dp`, returns to `Select Songs for Metadata`), `"Update metadata"` (`headline-md`), and right `secondary-container` count pill `"{N} songs"` (`label-md`, `tabular-nums`).
- **Overwrite warning card** (`error-container`, `on-error-container`):
  - Leading `warning` icon (`24 dp`).
  - Title: `"Existing names, tags, and covers will be replaced"`.
  - Body: `"This updates the {N} selected songs with new metadata, song name, and cover art, removing their previous file names, tags, and embedded covers."`
- **"What will happen" summary card** (`surface-container-lowest`, `outline-variant` border):
  - Explains that matched songs fetch title, artist, album, genre, and cover art online, rename files in their current folder using `Song Name - Artist.ext` (keeping the original extension), and leave unmatched songs untouched.
- **Selected songs confirmation card** (`surface-container-lowest`, `outline-variant` border):
  - Lists the selected songs (artwork, current title, and current physical filename) so the user can double-check which files will be updated (showing up to 5 initially with a `"Show all ({N})"` toggle when `N > 5`).
- **Manual edit card** (`surface-container-lowest`, `outline-variant` border):
  - Header row: `"Manual edit"` + `"Optional override"`.
  - `Song name` text input (`48 dp` min height): **shown/enabled only when `N = 1`**; hidden or disabled with helper note `"Song name can only be edited one song at a time"` when `N > 1`.
  - `Artist` text input (`48 dp` min height).
  - Two-column row: `Album` text input and `Genre` text input *(replaces Stitch's `Year` field to preserve VaultPlay's no-year rule)*.
  - `Cover art` row: `48 dp` thumbnail preview, `"Cover art"` label, source subtitle (`"From MusicBrainz"` or `"Custom image"`), and `"Change cover"` pill button (`48 dp` min height, launches Android system photo picker).
- **Sticky bottom action bar** (`surface-container`, `border-t outline-variant`):
  - Primary pill CTA (`primary`, `48 dp` min height): `cloud_download` icon + `"Fetch & update {N} songs"` (when opened via `Edit manually` with manual edits only, supports `"Save changes to {N} songs"`). During execution, displays progress (`"Updating {done} of {total}..."`).
  - Secondary pill CTA (`surface-container-high`, `48 dp` min height): `"Cancel"` (returns to `Select Songs for Metadata` or cancels an in-progress batch).
- **Toast feedback:** `"Fetching MusicBrainz metadata for {N} songs..."` on start, and completion summary (`"Updated {updated} of {total} songs · {unmatched} unmatched"` or `"Updated {updated} songs"`).

---

## 5. Data Model

```ts
export interface Song {
  id: string;
  title: string;
  artist: string;          // defaults to "Unknown Artist"
  album: string;           // defaults to parent folder name
  albumId: string;
  artistId: string;
  genre: string;           // defaults to "Unknown Genre"
  trackNumber?: number;
  durationMs: number;
  codec: string;
  fileSizeBytes: number;
  dateAdded: number;
  filePath: string;        // display path, e.g. /Music/Salsa/Pedro Navaja.flac
  uri: string;             // content:// URI (MediaStore or SAF)
  sourceType: "mediastore" | "saf";
  artworkUri?: string;
  folderId: string;
}

export interface Album {
  id: string;
  title: string;
  artist: string;
  genre: string;           // derived most-frequent song genre ("Unknown Genre" fallback)
  songCount: number;
  totalDurationMs: number;
  artworkUri?: string;
}

export interface Artist {
  id: string;
  name: string;
  primaryGenre: string;    // derived most-frequent song genre ("Unknown Genre" fallback)
  albumCount: number;
  songCount: number;
  artworkUri?: string;
}

export interface Genre {
  id: string;
  name: string;
  songCount: number;
}

export interface Folder {
  id: string;
  parentId?: string;
  name: string;
  displayPath: string;
  songCount: number;
}

export interface QueueItem {
  queueItemId: string;
  songId: string;
}

export interface PlaybackState {
  currentSongId: string | null;
  upNext: QueueItem[];
  historySongIds: string[];
  isPlaying: boolean;
  positionMs: number;
  shuffleEnabled: boolean;
  repeatMode: "off" | "all" | "one";
  sourceContext: {
    type: "library" | "album" | "artist" | "genre" | "folder" | "search";
    label: string;
  };
}

export interface ManualMetadataOverride {
  title?: string;          // only applicable when selectedSongIds.length === 1
  artist?: string;
  album?: string;
  genre?: string;
  coverArtLocalUri?: string;
}

export interface MetadataCandidate {
  recordingMbid: string;
  releaseMbid?: string;
  title: string;
  artist: string;
  album?: string;
  genre?: string;
  trackNumber?: number;
  coverArtUrl?: string;
  confidence: number;      // 0..100 MusicBrainz match score
}

export interface BatchMetadataProgress {
  total: number;
  processed: number;
  updated: number;
  unmatched: number;
  failed: number;
  currentSongTitle?: string;
  cancelled: boolean;
}

export interface BatchMetadataResult {
  updatedSongIds: string[];
  unmatchedSongIds: string[];
  failedItems: Array<{ songId: string; reason: string }>;
  cancelled: boolean;
}
```

---

## 6. Android Implementation Notes

- **SDK versions:** `minSdkVersion = 30` (Android 11), `compileSdkVersion = 36`, `targetSdkVersion = 36` (Android 16), configured via `expo-build-properties`.
- **Expo Prebuild & native config:** Configure Android manifest permissions, Android Auto `automotive_app_desc.xml`, and native bridges (tag scanner, SAF, file delete/share) via Expo Config Plugins (`plugins/withVaultPlayAndroid.js`) and local Expo Modules so `CI=1 npx expo prebuild --platform android --clean` stays deterministic.
  - **Expo SDK 57 `app.config.ts` rules:** Do **not** set removed config keys `edgeToEdgeEnabled` or `newArchEnabled` (both are enabled unconditionally in SDK 57). Keep `android.allowBackup: false` to prevent cloud backups of local SQLite data.
  - **Dependency hoisting & pinning:** Keep `babel-preset-expo` (`~57.0.17`) and `react-native-css-interop` (`0.2.7`) explicitly listed in `package.json` so npm hoists them for Metro/NativeWind v4. Keep `react-native-reanimated` (`4.5.1`), `react-native-worklets` (`0.10.1`), and `react-native-safe-area-context` (`~5.7.0`) aligned with Expo SDK 57's `bundledNativeModules.json` to avoid native Gradle version-assertion failures.
- **Permissions:**
  - API 33+ (Android 13+): `READ_MEDIA_AUDIO`
  - API 30–32 (Android 11–12L): `READ_EXTERNAL_STORAGE` with `android:maxSdkVersion="32"`
  - Foreground playback service (API 34+): `FOREGROUND_SERVICE` and `FOREGROUND_SERVICE_MEDIA_PLAYBACK` with `android:foregroundServiceType="mediaPlayback"` (merged automatically by `react-native-audio-browser`)
  - **Blocked transitive permissions (`android.blockedPermissions`):** Explicitly strip `WRITE_EXTERNAL_STORAGE`, `READ_MEDIA_VISUAL_USER_SELECTED`, `READ_MEDIA_IMAGES`, and `READ_MEDIA_VIDEO` so `expo-media-library`'s library manifest does not leak them into the merged APK manifest.
  - **Release hardening (Milestone 4):** `INTERNET` and `ACCESS_NETWORK_STATE` are retained for **user-initiated** MusicBrainz / Cover Art Archive metadata lookups (FR-8); continue stripping `CHANGE_WIFI_MULTICAST_STATE` and `SonosRouteProviderService` in production release builds, and keep `READ_MEDIA_IMAGES` blocked (use Android's system `PickVisualMedia` photo picker for `"Change cover"`, which requires zero storage image permissions).
- **Folder picking:** Storage Access Framework (`ACTION_OPEN_DOCUMENT_TREE`) via `expo-file-system` `Directory.pickDirectoryAsync()`, which calls `contentResolver.takePersistableUriPermission()` automatically on Android (persisting tree URIs in SQLite).
- **Batch metadata writing & file renaming (FR-8, API 30+):**
  - **Tag writer:** Use pure-JVM `jaudiotagger` inside `modules/vaultplay-media` to write ID3v2 (MP3), Vorbis comments (FLAC/OGG), and MP4 atoms (M4A/ALAC) including embedded cover art. Because `jaudiotagger` is pure Java/Kotlin, it introduces zero `.so` binaries and preserves 16 KB native page alignment.
  - **MediaStore files (`sourceType === "mediastore"`):** Request write access for the entire batch in a single OS prompt via `MediaStore.createWriteRequest(contentResolver, uris)`. Write updated tags safely (via temporary file + atomic copy into the `ParcelFileDescriptor`) and rename by updating `MediaStore.MediaColumns.DISPLAY_NAME` to `{Song Name} - {Artist}.{ext}`.
  - **SAF files (`sourceType === "saf"`):** Use persisted SAF tree write permissions via `contentResolver.openFileDescriptor(uri, "rw")` for tag writes and `DocumentsContract.renameDocument()` for file renaming.
  - **Playback consistency:** If a renamed/retagged song is currently loaded in Media3 ExoPlayer, refresh its URI/metadata in `PlaybackService` after the write completes so `Now Playing` and the lock-screen notification reflect the new title, artist, and cover art immediately.
- **Audio & Android Auto (`react-native-audio-browser@1.0.1`):**
  - Media3 with `com.audiobrowser.Service` (`MediaLibraryService`, `foregroundServiceType="mediaPlayback"`) and `com.audiobrowser.HeadlessTaskService`, accessed exclusively through `src/playback/PlaybackService.ts` (zero imports of `react-native-audio-browser` outside `src/playback/`).
  - `index.ts` MUST register `AppRegistry.registerHeadlessTask("AudioBrowser", ...)` calling the same idempotent `bootstrapPlayback()` used by the foreground app so Android Auto cold-starts when the phone UI is closed.
  - `configureBrowser()` MUST set `androidControllerOfflineError: false` so offline / Airplane Mode Android Auto never shows false network errors.
  - `restorePersistedState()` MUST preserve any live native queue (`if (!force && getQueue().length > 0) return`) so reopening the phone UI does not overwrite or pause active background / Android Auto playback, and MUST guard native event listeners (`isRestoring`) while applying `setShuffle`, `setRepeatMode`, `setQueue`, and `pause` so intermediate native events do not clobber SQLite.
  - **Queue & Shuffle edge cases discovered in Milestone 1 (to address in Milestone 2/3):**
    1. When a queue finishes naturally (`PlaybackState.ENDED` in `Player.kt`), `playWhenReady` resets to `false`; appending a song via `+ Queue` after `ENDED` leaves it paused until Play/Next. Handle this intentionally in the Queue UX/adapter.
    2. When `Shuffle` is ON, ExoPlayer plays in shuffled order while a naive `queue[activeIndex + 1..]` slice renders linear queue order; synchronize `Up next` display and reorder behavior with Shuffle state cleanly.
- **Deletion:** Always confirm via VaultPlay's `Delete confirmation` dialog first, then execute:
  - `sourceType === "mediastore"` (all supported APIs, 30+): `MediaStore.createDeleteRequest()` (two-step UX with Android OS prompt accepted).
  - `sourceType === "saf"` (all supported APIs, 30+): `DocumentsContract.deleteDocument()` using the persisted SAF tree permission.
- **Android 15–16 (`targetSdk = 36`) requirements:**
  - **Edge-to-edge enforced:** All screen headers and the docked Mini-player MUST respect system bar safe-area insets (`react-native-safe-area-context`).
  - **Predictive Back:** Enabled by default on API 36; verify smooth back transitions across Library, Detail, Search, Now Playing, and Queue.
  - **16 KB native page size:** Verified passing in Milestone 1 (`22/22` `arm64-v8a` `.so` libraries aligned at `0x4000` via `zipalign -c -P 16 -v 4` + NDK `llvm-readelf -l`, with `expo.useLegacyPackaging=false`). Re-verify after adding any new native module (such as Milestone 2's native tag reader).
  - **ALAC device coverage:** Verified playing cleanly on Android 16 (POCO X7) with stock Media3 ExoPlayer (no FFmpeg extension needed). Still spot-check ALAC on an older Android 11–12 (API 30–32) device before Play Store release.

---

## 7. Milestone 1 Real-Device Spike — COMPLETED (GO)

Verified on a physical **POCO X7 (`24095PCADG`, Android 16 / API 36)** with **Android Auto `18.1.664444-release`** and **Desktop Head Unit (`DHU 2.0-mac-arm64`)**, plus `npm run typecheck`, `npm test` (`12/12` passing), `expo export --platform android`, and 16 KB `.so` alignment checks:

- [x] **Local file playback:** Verified local `content://` playback from both MediaStore and SAF (`Pick SAF Folder`) across all 6 codecs: **MP3, FLAC, AAC/M4A, WAV, OGG/Opus, and ALAC** (stock Media3 ExoPlayer).
- [x] **Background & hardware controls:** Verified lock-screen/background playback, `FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK` notification (`com.audiobrowser.Service`), and Bluetooth playback (`JBL Charge 6`).
- [x] **Queue editing & persistence:** Verified appending duplicates to `Up next`, reordering, removing, clearing `Up next`, seek (`+5s`), and cold-kill SQLite queue/position restoration.
- [x] **Android Auto:** Verified all 4 root tabs (`Artists`, `Albums`, `Genres`, `Folders`), Next/Pause/Now Playing controls, and cold-start with the phone UI closed (`com.audiobrowser.HeadlessTaskService`).

### Handoff & Next Milestone

- **Completed foundation in repo:** `app.config.ts`, `plugins/withVaultPlayAndroid.js`, `index.ts`, `src/types/domain.ts`, `src/storage/{database,playbackStateRepo,spikeLibraryRepo}.ts`, `src/playback/{PlaybackService,AudioBrowserPlaybackAdapter,queueLogic,browseTree,bootstrap}.ts`, `scripts/generate-spike-audio.sh`, and unit tests in `__tests__/`.
- **Temporary spike code to replace in Milestones 2–3:** `src/spike/localFiles.ts`, `src/spike/SpikeScreen.tsx`, and `src/storage/spikeLibraryRepo.ts` (replace with production FR-1 scanner/tag parser, full SQLite repositories + FTS5 search, and Stitch-aligned Light UI screens).
- **Next milestone (Milestone 2):** FR-1 incremental library scanner & native tag/artwork parser (ID3v2, Vorbis comments, MP4 atoms, RIFF/WAV tags, exact codec detection, MediaStore + SAF), nested folder mirroring, FR-5 accent-insensitive FTS5 search, and FR-6 share + two-step delete core — all with requirement-driven tests before Milestone 3 UI screens.

---

## 8. Stitch Alignment Status

All **17 Light screens** in Stitch (`projects/4786429181605472862`, `VaultPlay - Offline Music Player App`) have been synced and verified against this v1 spec (15 updated, 2 already compliant: `Permission Denied` and `Delete Confirmation Dialog`):

- **Zero year references/filters** across all Light screens (`Permission`, `Library`, `Library: Albums`, `Library: Genres`, `Album: Siembra`, `Artist: Willie Colon`, `Genre: Jazz`, `Search`, `Now Playing`).
- **Canonical Mini-player** (`3 dp` top `primary` progress bar + `48 dp` Play/Pause + `48 dp` **Next**) present on all 10 Library, Detail, and Search screens, and removed from `Queue`.
- **Strict headers:** Removed unrequested `playlist_add` and `search` header actions on Detail, Now Playing, and Queue screens; updated `Now Playing` to a **dismiss chevron** (`expand_more`) and `Queue` to a **close button** (`close`).
- **Interactive & accessibility parity:** Added **Undo** action to queue toasts, interactive sort chip on `Songs` (`A–Z` / `Recently Added` / `Duration`), `"Choose folder"` action on `Library: Folders`, full song rows + grouped Albums/Artists/Genres + non-year clearable chips in `Search`, `176 dp` artwork & tappable artist link on `Album`, `"5 of 18"` + `"Show all (18)"` on `Artist`, leading genre icons on `Library: Genres`, bottom sheet `Song Menu` links (no inline dropdowns), and `>= 48 dp` touch targets on all tabs, chips, and handles.
- **Batch metadata screens (FR-8):** Aligned with Stitch Light screens `Select Songs for Metadata` (`node_15317017278743682751`) and `Update Metadata & File Names` (`node_2018102948960719136`), with two explicit spec-precedence adjustments: (1) `Genre` replaces Stitch's `Year` input to preserve VaultPlay's no-year rule, and (2) `Song name` manual override is enabled only when `N = 1` to prevent filename collisions in multi-song batches.
- **Note on Stitch Design System (`VaultPlay — Design System`):** Left untouched to preserve its exact `Red Hat Display` / `Commissioner` / `Red Hat Mono` typography configuration (the `update_design_system` API does not expose those font enums); ignore the legacy `slider-range` / `slider-discrete` sticker-sheet previews and deferred Dark screens for v1.
