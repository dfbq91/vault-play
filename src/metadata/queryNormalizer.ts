import { SUPPORTED_AUDIO_EXTENSIONS } from "../scanner/normalizer";
import type {
  ManualMetadataOverride,
  MetadataCandidate,
  Song,
} from "../types/domain";
import { extractFilename, extractParentDir } from "./filenameSanitizer";

const KNOWN_AUDIO_EXTENSIONS = new Set([
  ...SUPPORTED_AUDIO_EXTENSIONS,
  ".wma",
  ".aiff",
  ".aif",
  ".alac",
]);

/**
 * Strips ONLY a trailing known audio file extension (e.g. `.mp3`, `.m4a`).
 * Unlike generic `stripExtension`, this preserves dots inside song titles such as
 * `"Charlie Palmieri _ Eddie _ . VAMONOS PAL MONTE"` or `"Orq. Zodiac"`.
 */
export function stripKnownAudioExtension(raw: string): string {
  const trimmed = raw.trim();
  const dotIdx = trimmed.lastIndexOf(".");
  if (dotIdx > 0 && dotIdx < trimmed.length - 1) {
    const ext = trimmed.slice(dotIdx).toLowerCase();
    if (KNOWN_AUDIO_EXTENSIONS.has(ext)) {
      return trimmed.slice(0, dotIdx);
    }
  }
  return trimmed;
}

export interface MusicBrainzArtistCreditRaw {
  name?: string;
  joinphrase?: string;
  artist?: {
    id?: string;
    name?: string;
  };
}

export interface MusicBrainzReleaseRaw {
  id?: string;
  title?: string;
  status?: string;
  "release-group"?: {
    id?: string;
    "primary-type"?: string;
    "secondary-types"?: string[];
  };
  media?: Array<{
    track?: Array<{
      number?: string;
      position?: number;
    }>;
  }>;
}

export interface MusicBrainzTagRaw {
  name?: string;
  count?: number;
}

export interface MusicBrainzRecordingRaw {
  id: string;
  score?: number;
  title?: string;
  length?: number;
  "artist-credit"?: MusicBrainzArtistCreditRaw[];
  releases?: MusicBrainzReleaseRaw[];
  tags?: MusicBrainzTagRaw[];
  genres?: MusicBrainzTagRaw[];
}

export interface MetadataLookupQuery {
  title: string;
  artist?: string;
  album?: string;
  durationMs?: number;
  luceneQuery: string;
  fallbackLuceneQuery?: string;
  swappedLuceneQuery?: string;
}

const DEFAULT_ARTISTS = new Set([
  "",
  "unknown",
  "unknown artist",
  "<unknown>",
  "various",
  "various artists",
  "varios",
  "varios artistas",
  "desconocido",
  "desconocida",
  "artista desconocido",
  "v.a.",
  "va",
  "n/a",
  "none",
]);

const DEFAULT_ALBUMS = new Set([
  "",
  "unknown",
  "unknown album",
  "<unknown>",
  "desconocido",
  "album desconocido",
  "álbum desconocido",
  "music",
  "musica",
  "música",
  "downloads",
  "download",
  "descargas",
  "audio",
  "songs",
]);

const DEFAULT_ALBUM_PREFIX_RE = /^(?:unknown\s+album|[aá]lbum\s+desconocido)\b/i;

const BRACKET_GROUP_RE = /[\[\(\{]([^\]\)\}]+)[\]\)\}]/g;

/**
 * Matches download / YouTube / rip noise keywords inside a bracketed group,
 * including English & Spanish compound forms like "(Lyrics-Letras)",
 * "(Video Oficial | 4K)", "(Con Letra)", "[Official Audio - 320kbps]", etc.
 */
const NOISE_BRACKET_INNER_RE =
  /(?:^|[\s\-–—/|,&·•])(?:official(?:\s*(?:audio|video|music\s*video|lyric\s*video|visualizer))?|(?:video|audio|clip)\s*oficial|music\s*video|lyric\s*video|lyrics?|letras?|con\s+letra|visualizer|sub(?:titulad[oa]|s)?(?:\s+(?:al\s+)?(?:espa[nñ]ol|english|esp))?|hd|hq|4k|uhd|(?:320|256|192|128)\s*kbps|mp3|flac|m4a|wav|aac|ogg|alac|remaster(?:ed)?(?:\s*\d{4})?|explicit|clean|topic|full\s*song|free\s*download|descarga\s*gratis|prod\.?\s*by\b|www\.|^(?:audio|video)$)(?:$|[\s\-–—/|,&·•])/i;

function isNoiseBracketContent(inner: string): boolean {
  const trimmed = inner.trim();
  if (!trimmed) return true;
  if (/^(?:audio|video)$/i.test(trimmed)) return true;
  return NOISE_BRACKET_INNER_RE.test(trimmed);
}

export function stripNoiseBrackets(value: string): string {
  return value.replace(BRACKET_GROUP_RE, (full, inner: string) =>
    isNoiseBracketContent(inner) ? " " : full
  );
}

function hasNoiseBracket(value: string): boolean {
  let found = false;
  value.replace(BRACKET_GROUP_RE, (full, inner: string) => {
    if (isNoiseBracketContent(inner)) {
      found = true;
    }
    return full;
  });
  return found;
}

const LEADING_DISC_TRACK_RE =
  /^(?:(?:cd|disc|disk)\s*\d{1,2}\s*[-_.]+\s*)?(?:(?:track\s*)\d{1,3}[\s._-]+|\d{1,3}\s*[-_.]+\s*|0\d{1,2}\s+(?=[a-zA-Z\u00C0-\u024F]))/i;

const TRAILING_BITRATE_RE =
  /\b(?:320|256|192|128)\s*kbps\b|\b(?:official\s*audio|official\s*video|video\s*oficial|audio\s*oficial|letra\s*oficial|completa)\b/gi;

/**
 * Matches an 11-character YouTube video ID appended directly with `-` (e.g.
 * `(Letra)-BOKacydVgYo`), requiring mixed-case (>=2 uppercase) or digits so
 * normal capitalized words like `-Instrumental` or `-Remastered` are preserved.
 */
const TRAILING_YOUTUBE_ID_RE =
  /(?<=[\)\]a-zA-Z0-9])-(?=(?:[a-z0-9_-]*[A-Z]){2}|[A-Za-z_-]*\d)[A-Za-z0-9_-]{11}$/;

const TRAILING_SLASH_NOISE_RE =
  /\s*(?:\/\/|\|)\s*(?:letra|letras|lyrics?|video\s*oficial|audio\s*oficial|official\s*(?:video|audio)|hd|4k)(?=\s*(?:[-–—]|$))/gi;

const LEADING_ZERO_PADDED_TRACK_RE = /^0\d{1,3}[\s._-]+(?=[a-zA-Z\u00C0-\u024F])/;

const LUCENE_SPECIAL_RE = /([+\-&|!(){}\[\]^"~*?:\\\/])/g;

const QUERY_STOPWORDS = new Set([
  "the",
  "a",
  "an",
  "and",
  "or",
  "of",
  "in",
  "on",
  "at",
  "to",
  "for",
  "with",
  "by",
  "from",
  "el",
  "la",
  "los",
  "las",
  "un",
  "una",
  "unos",
  "unas",
  "y",
  "e",
  "o",
  "de",
  "del",
  "en",
  "con",
  "por",
  "para",
  "al",
  "su",
  "sus",
  "feat",
  "ft",
  "featuring",
  "vs",
  "x",
]);

const SPANISH_POR_NON_ARTIST_RHS = new Set([
  "ti",
  "mi",
  "el",
  "ella",
  "eso",
  "esto",
  "todo",
  "nada",
  "siempre",
  "favor",
  "que",
  "un",
  "una",
  "tu",
  "su",
  "nos",
  "nosotros",
  "ustedes",
  "ellos",
  "ellas",
  "amor",
  "dios",
  "fin",
  "hoy",
  "aqui",
  "alla",
]);

const YOUTUBE_TOPIC_SUFFIX_RE = /\s+[-–—]\s+topic$/i;
const LIKELY_UPLOADER_CHANNEL_RE =
  /vevo$|\b(?:lyrics?|letras?|karaoke|channel|canal|uploads?)\b|\b(?:salsa|bachata|reggaeton|rock|pop|latin|cumbia|merengue|music|musica|música)\s+(?:premium|hd|tv|hits|classics|clasicos|clásicos)\b/i;

const GENERIC_UMBRELLA_GENRES = new Set([
  "latin",
  "pop",
  "music",
  "world",
  "international",
]);

function normalizeCompareKey(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function tokenizeAll(value: string): string[] {
  return normalizeCompareKey(value)
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

function significantTokens(value: string): string[] {
  const all = tokenizeAll(value);
  const filtered = all.filter((t) => !QUERY_STOPWORDS.has(t));
  return filtered.length > 0 ? filtered : all;
}

function stripStopwordsForFallback(value: string): string {
  const words = value.trim().split(/\s+/).filter(Boolean);
  const kept = words.filter((w) => {
    const key = normalizeCompareKey(w).replace(/[^a-z0-9]+/g, "");
    return key.length > 0 && !QUERY_STOPWORDS.has(key);
  });
  return kept.length > 0 ? kept.join(" ") : value.trim();
}

function tokenMatchesSet(token: string, set: ReadonlySet<string>): boolean {
  if (set.has(token)) return true;
  if (token.length >= 4) {
    for (const candidate of set) {
      if (
        candidate.length >= 4 &&
        (candidate.startsWith(token) || token.startsWith(candidate))
      ) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Computes token overlap from query -> candidate and candidate -> query,
 * ignoring common English/Spanish stopwords so words like "con" or "por"
 * cannot cause false matches.
 */
export function computeTextTokenOverlap(
  queryText: string,
  candidateText: string
): { queryCoverage: number; candidateCoverage: number } {
  const qTokens = significantTokens(queryText);
  const cTokens = significantTokens(candidateText);
  if (qTokens.length === 0 || cTokens.length === 0) {
    return { queryCoverage: 0, candidateCoverage: 0 };
  }
  const qSet = new Set(qTokens);
  const cSet = new Set(cTokens);

  let qMatched = 0;
  for (const t of qSet) {
    if (tokenMatchesSet(t, cSet)) qMatched += 1;
  }
  let cMatched = 0;
  for (const t of cSet) {
    if (tokenMatchesSet(t, qSet)) cMatched += 1;
  }

  return {
    queryCoverage: qMatched / qSet.size,
    candidateCoverage: cMatched / cSet.size,
  };
}

/**
 * Returns false for punctuation-only or single-character garbage filenames like `"-_.m4a"`
 * so we skip lookup immediately without making futile API calls or false matches.
 */
export function isLookupQueryViable(
  query: Pick<MetadataLookupQuery, "title" | "artist">
): boolean {
  const titleAlphaNum = tokenizeAll(query.title).join("");
  return titleAlphaNum.length >= 2;
}

export function stripParentheticals(value: string): string {
  return value
    .replace(/\s*[\(\[\{][^\]\)\}]*[\)\]\}]?/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function isLikelyUploaderChannel(artist: string): boolean {
  const trimmed = artist.trim();
  if (!trimmed) return false;
  return LIKELY_UPLOADER_CHANNEL_RE.test(trimmed);
}

function cleanArtistTag(raw: string): string {
  return raw.replace(YOUTUBE_TOPIC_SUFFIX_RE, "").trim();
}

function splitPorTitleArtist(
  text: string
): { title: string; artist: string } | null {
  const match = text.match(/^(.+?)\s+por\s+(.+)$/i);
  if (!match) return null;
  const rawTitle = match[1]!.trim();
  const rawArtistPart = match[2]!.trim();
  if (rawTitle.length < 2 || rawArtistPart.length < 2) return null;

  // Strip trailing featured credit ("con ...", "feat. ...", "ft. ...") for cleaner artist lookup
  const primaryArtist = rawArtistPart
    .replace(/\s+(?:con|feat\.?|ft\.?|featuring)\s+.+$/i, "")
    .trim();
  const artist = primaryArtist.length >= 2 ? primaryArtist : rawArtistPart;

  const artistWords = tokenizeAll(artist);
  if (
    artistWords.length === 1 &&
    (artistWords[0]!.length < 4 ||
      SPANISH_POR_NON_ARTIST_RHS.has(artistWords[0]!))
  ) {
    return null;
  }
  return { title: rawTitle, artist };
}

export function escapeLucenePhrase(value: string): string {
  return value.replace(LUCENE_SPECIAL_RE, "\\$1").replace(/\s+/g, " ").trim();
}

function isNonDefaultArtist(artist: string | undefined): boolean {
  if (!artist) return false;
  const trimmed = artist.trim();
  const lower = trimmed.toLowerCase();
  if (DEFAULT_ARTISTS.has(lower)) return false;
  if (/^\d+$/.test(trimmed)) return false; // e.g. "007"
  if (lower.startsWith("desconocid") || lower.startsWith("unknown")) {
    return false;
  }
  return true;
}

function isNonDefaultAlbum(
  album: string | undefined,
  parentFolderName: string
): boolean {
  if (!album) return false;
  const trimmed = album.trim();
  const lower = trimmed.toLowerCase();
  if (DEFAULT_ALBUMS.has(lower)) {
    return false;
  }
  if (DEFAULT_ALBUM_PREFIX_RE.test(trimmed)) {
    return false;
  }
  // If album fell back to a generic parent folder name, don't over-constrain the query
  if (lower === parentFolderName.toLowerCase() && DEFAULT_ALBUMS.has(lower)) {
    return false;
  }
  return true;
}

function parseSocialHandleToArtist(handle: string): string | undefined {
  const cleaned = handle
    .trim()
    .replace(/^@+/, "")
    .replace(/(?:oficial|official|music|tv|vevo)$/i, "")
    .trim();
  if (cleaned.length < 3) return undefined;
  // Split CamelCase handles like "YeisonJimenez" or "CiroQuiñonez"
  const split = cleaned
    .replace(/([a-z\u00e0-\u00ff])([A-Z\u00c0-\u00df])/g, "$1 $2")
    .replace(/[._-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return split.length >= 3 ? split : undefined;
}

interface ParsedFilenameForLookup {
  title: string;
  artist?: string;
  uploaderChannel?: string;
  isDashPair?: boolean;
}

function parseFilenameForLookup(raw: string): ParsedFilenameForLookup {
  let working = stripKnownAudioExtension(raw).trim();
  // Strip trailing 11-char YouTube video ID (e.g. "(Letra)-BOKacydVgYo")
  working = working.replace(TRAILING_YOUTUBE_ID_RE, "").trim();
  // Replace URL-style "+" word separators (e.g. "PREPARA+TU+PALO+-+CLAUDIA+SALOMONE")
  if (/(?:[A-Za-z0-9]\+[A-Za-z0-9]|\+-\+|\+_\+)/.test(working)) {
    working = working.replace(/\+/g, " ");
  }
  // Normalize triple+ underscores ("___") and repeated dots ("....") as dash separators
  working = working.replace(/_{3,}/g, " - ");
  working = working.replace(/\.{3,}/g, " - ");
  // Normalize "__" before Letra / Lyrics (e.g. "Soy - Hansel y Raul __ Letra")
  working = working.replace(/\s*__\s*/g, " // ");
  working = working.replace(TRAILING_SLASH_NOISE_RE, " ");
  working = working.replace(/\s*\/\/\s*/g, " ");
  working = stripNoiseBrackets(working);
  working = working.replace(TRAILING_BITRATE_RE, " ");
  // Strip leading track numbers BEFORE converting "_" to spaces so "1_so_what" is stripped
  // while bare song-title numbers like "2 Minutes to Midnight" are preserved.
  working = working.replace(LEADING_DISC_TRACK_RE, "").trim();
  working = working.replace(/_/g, " ");
  // Clean stray standalone "." separators like "Charlie Palmieri   Eddie   . VAMONOS PAL MONTE"
  working = working.replace(/\s+\.\s+/g, " - ");
  working = working.replace(/\s+/g, " ").trim();
  working = working.replace(LEADING_DISC_TRACK_RE, "").trim();
  // Re-strip noise brackets / trailing noise if exposed after underscore cleanup
  working = stripNoiseBrackets(working);
  working = working.replace(TRAILING_BITRATE_RE, " ");
  working = working.replace(/\s+/g, " ").trim();
  working = working.replace(/^[-–—.\s]+|[-–—.\s]+$/g, "").trim();

  // Handle dash-separated segments (spaced " - " first, then tight "A-B" if 2 clean sides)
  const segments = working
    .split(/\s+[-–—]\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  // Handle YouTube "@handle" collaboration filenames like:
  // "El Embustero Remix - @yeisonmajeofficial - @CiroQuiñonezOficial - @YeisonJimenez - @LuisAlfonso"
  if (segments.length >= 2 && segments.some((s) => s.startsWith("@"))) {
    const nonHandles = segments.filter((s) => !s.startsWith("@"));
    const handles = segments.filter((s) => s.startsWith("@"));
    if (nonHandles.length >= 1) {
      const title = nonHandles[0]!;
      // Prefer a CamelCase handle that splits cleanly into first + last name
      const parsedHandles = handles
        .map(parseSocialHandleToArtist)
        .filter((h): h is string => Boolean(h));
      const bestArtist =
        parsedHandles.find((h) => h.includes(" ")) ?? parsedHandles[0];
      return {
        title,
        artist: bestArtist,
      };
    }
  }

  // Handle 3+ dash-separated segments like YouTube downloads:
  // "Artist - Title (Official Video) - ChannelName" or "Artist - Title - Artist"
  if (segments.length >= 3) {
    const first = segments[0]!;
    const last = segments[segments.length - 1]!;
    const middle = segments.slice(1, -1).join(" - ").trim();
    if (
      first.length >= 2 &&
      middle.length >= 2 &&
      !/^\d+$/.test(first) &&
      (normalizeCompareKey(first) === normalizeCompareKey(last) ||
        isLikelyUploaderChannel(last) ||
        YOUTUBE_TOPIC_SUFFIX_RE.test(last))
    ) {
      return {
        artist: cleanArtistTag(first),
        title: middle,
        uploaderChannel: last,
      };
    }
  }

  // Check for "Artist - Title" (or "Title - Artist" / "Title por Artist - Channel") pattern
  const separatorMatch = working.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (separatorMatch) {
    const left = separatorMatch[1]!.trim();
    const right = separatorMatch[2]!.trim();
    if (left.length >= 2 && right.length >= 2 && !/^\d+$/.test(left)) {
      if (isLikelyUploaderChannel(right)) {
        const porParsed = splitPorTitleArtist(left);
        if (porParsed) {
          return {
            title: porParsed.title,
            artist: porParsed.artist,
            uploaderChannel: right,
          };
        }
        return { title: left, uploaderChannel: right };
      }
      return { artist: left, title: right, isDashPair: true };
    }
  }

  // Handle tight hyphen separator without spaces like "PANTEON DE AMOR-ORQ ZODIAC" or "VIDA VENCIDA-GRAN COMBO"
  const tightDashMatch = working.match(/^([A-Za-z0-9\u00C0-\u024F\s'&.,]{3,})-([A-Za-z0-9\u00C0-\u024F\s'&.,]{3,})$/);
  if (tightDashMatch) {
    const left = tightDashMatch[1]!.trim();
    const right = tightDashMatch[2]!.trim();
    if (left.includes(" ") || right.includes(" ")) {
      return { artist: left, title: right, isDashPair: true };
    }
  }

  const porParsed = splitPorTitleArtist(working);
  if (porParsed) {
    return { title: porParsed.title, artist: porParsed.artist };
  }

  return { title: working };
}

/**
 * Strips extensions, leading track numbers, underscores, URL `+` spaces,
 * YouTube video IDs, `@handle` lists, repeated dot separators, and common
 * download noise tokens from a raw filename or uncleaned title.
 * Also extracts `Artist - Title` when present.
 */
export function cleanFilenameForLookup(raw: string): {
  title: string;
  artist?: string;
} {
  const parsed = parseFilenameForLookup(raw);
  return parsed.artist
    ? { artist: parsed.artist, title: parsed.title }
    : { title: parsed.title };
}

/**
 * Builds a MusicBrainz / iTunes metadata lookup query from manual overrides,
 * existing non-default tags, or regex-cleaned filename.
 */
export function buildMetadataLookupQuery(
  song: Song,
  override?: ManualMetadataOverride,
  allowTitleOverride = false
): MetadataLookupQuery {
  const filename = extractFilename(song.filePath);
  const rawFilenameBase = stripKnownAudioExtension(filename).trim();
  const parentDir = extractParentDir(song.filePath);
  const parentFolderName = parentDir.split("/").filter(Boolean).pop() ?? "";

  const cleanedFile = parseFilenameForLookup(filename);
  const songTitleTrimmed = song.title.trim();

  const rawSongArtist = isNonDefaultArtist(song.artist)
    ? cleanArtistTag(song.artist)
    : undefined;

  // Detect 3-segment YouTube filenames like "Soy - Hansel y Raul __ Letra - Andrea López.m4a"
  // where the 3rd segment equals song.artist (an arbitrary personal YouTube uploader name).
  const rawFilenameSegments = stripKnownAudioExtension(filename)
    .replace(TRAILING_YOUTUBE_ID_RE, "")
    .split(/\s+[-–—]\s+/)
    .map((s) =>
      s
        .replace(/\s*__\s*/g, " // ")
        .replace(TRAILING_SLASH_NOISE_RE, "")
        .trim()
    )
    .filter(Boolean);

  const thirdSegmentMatchesUploader = Boolean(
    rawSongArtist &&
      rawFilenameSegments.length >= 3 &&
      normalizeCompareKey(rawFilenameSegments[rawFilenameSegments.length - 1]!) ===
        normalizeCompareKey(rawSongArtist) &&
      normalizeCompareKey(rawFilenameSegments[0]!) !==
        normalizeCompareKey(rawSongArtist)
  );

  // Detect YouTube-downloader artist tags (e.g. "ABKCOVEVO", "Salsa Premium",
  // or the 3rd segment of "A - B - UploaderChannel") when the filename provides
  // the real artist and title.
  const songArtistIsUploader = Boolean(
    rawSongArtist &&
      (isLikelyUploaderChannel(rawSongArtist) ||
        thirdSegmentMatchesUploader ||
        (cleanedFile.uploaderChannel &&
          normalizeCompareKey(rawSongArtist) ===
            normalizeCompareKey(cleanedFile.uploaderChannel) &&
          cleanedFile.artist &&
          normalizeCompareKey(cleanedFile.artist) !==
            normalizeCompareKey(rawSongArtist)))
  );

  // Detect swapped embedded tags where artist starts with a zero-padded track number
  // (e.g. ms:75 -> artist: "072 Tiroteo", title: "The New Swing Sextet").
  const artistHasLeadingTrackNum = Boolean(
    rawSongArtist && LEADING_ZERO_PADDED_TRACK_RE.test(rawSongArtist)
  );

  let effectiveCleanedFile = cleanedFile;
  if (thirdSegmentMatchesUploader && rawFilenameSegments.length >= 3) {
    // Strip the trailing uploader segment and re-parse the remaining "A - B"
    const withoutUploader = rawFilenameSegments.slice(0, -1).join(" - ");
    effectiveCleanedFile = parseFilenameForLookup(withoutUploader);
  }

  const knownArtist = override?.artist?.trim()
    ? override.artist.trim()
    : artistHasLeadingTrackNum && songTitleTrimmed.length >= 2
      ? songTitleTrimmed
      : rawSongArtist && !songArtistIsUploader
        ? rawSongArtist
        : undefined;

  const songTitleLooksLikeFilename =
    songTitleTrimmed.length === 0 ||
    songTitleTrimmed.toLowerCase() === "unknown song" ||
    songTitleTrimmed.toLowerCase() === rawFilenameBase.toLowerCase() ||
    LEADING_DISC_TRACK_RE.test(songTitleTrimmed) ||
    hasNoiseBracket(songTitleTrimmed) ||
    songTitleTrimmed.includes("_") ||
    songTitleTrimmed.includes("...") ||
    /\s+[-–—]\s+/.test(songTitleTrimmed) ||
    songArtistIsUploader ||
    artistHasLeadingTrackNum;

  let title = "";
  let inferredArtist: string | undefined;
  let artistInferredFromDashSplit = false;

  if (allowTitleOverride && override?.title?.trim()) {
    title = override.title.trim();
  } else if (artistHasLeadingTrackNum && rawSongArtist) {
    title = rawSongArtist.replace(LEADING_ZERO_PADDED_TRACK_RE, "").trim();
    inferredArtist = knownArtist;
  } else if (!songTitleLooksLikeFilename) {
    title = songTitleTrimmed;
  } else {
    const cleanedFromTitle =
      !songArtistIsUploader &&
      songTitleTrimmed.length > 0 &&
      songTitleTrimmed.toLowerCase() !== "unknown song"
        ? parseFilenameForLookup(songTitleTrimmed)
        : effectiveCleanedFile;

    // If the filename/title had "Left - Right" and we already know the artist
    // from metadata or override, detect whether it is "Title - Artist" (VaultPlay's
    // own rename format) vs "Artist - Title" so we never use the artist as the title.
    if (cleanedFromTitle.artist && knownArtist) {
      const knownKey = normalizeCompareKey(knownArtist);
      const leftKey = normalizeCompareKey(cleanedFromTitle.artist);
      const rightKey = normalizeCompareKey(cleanedFromTitle.title);
      if (rightKey === knownKey && leftKey !== knownKey) {
        title = cleanedFromTitle.artist;
        inferredArtist = knownArtist;
      } else {
        title = cleanedFromTitle.title;
        inferredArtist = cleanedFromTitle.artist;
      }
    } else {
      title =
        cleanedFromTitle.title || effectiveCleanedFile.title || rawFilenameBase;
      inferredArtist = cleanedFromTitle.artist ?? effectiveCleanedFile.artist;
      artistInferredFromDashSplit = Boolean(
        !knownArtist &&
          (cleanedFromTitle.isDashPair || effectiveCleanedFile.isDashPair) &&
          inferredArtist &&
          title
      );
    }
  }

  let artist: string | undefined;
  if (knownArtist) {
    artist = knownArtist;
  } else if (inferredArtist && isNonDefaultArtist(inferredArtist)) {
    artist = inferredArtist;
  }

  let album: string | undefined;
  if (override?.album?.trim()) {
    album = override.album.trim();
  } else if (isNonDefaultAlbum(song.album, parentFolderName)) {
    // Only include album when it isn't just the folder fallback for an unknown-artist track
    if (
      song.album.trim().toLowerCase() !== parentFolderName.toLowerCase() ||
      isNonDefaultArtist(song.artist)
    ) {
      album = song.album.trim();
    }
  }

  const parts: string[] = [];
  if (title) {
    parts.push(`recording:"${escapeLucenePhrase(title)}"`);
  }
  if (artist) {
    parts.push(`artist:"${escapeLucenePhrase(artist)}"`);
  }
  if (album && parts.length < 3 && !artist) {
    parts.push(`release:"${escapeLucenePhrase(album)}"`);
  }

  const luceneQuery =
    parts.length > 0
      ? parts.join(" AND ")
      : `recording:"${escapeLucenePhrase(rawFilenameBase || song.title)}"`;

  const fallbackTitle = stripStopwordsForFallback(title);
  const fallbackArtist = artist ? stripStopwordsForFallback(artist) : undefined;

  let fallbackLuceneQuery: string | undefined;
  if (fallbackTitle && fallbackArtist) {
    fallbackLuceneQuery = `recording:(${escapeLucenePhrase(fallbackTitle)}) AND artist:(${escapeLucenePhrase(fallbackArtist)})`;
  } else if (fallbackTitle) {
    fallbackLuceneQuery = `recording:(${escapeLucenePhrase(fallbackTitle)})`;
  }

  // If artist was inferred from a "Left - Right" filename without existing artist
  // metadata, prepare a swapped fallback in case the file is named "Title - Artist".
  let swappedLuceneQuery: string | undefined;
  if (
    artistInferredFromDashSplit &&
    title &&
    artist &&
    normalizeCompareKey(title) !== normalizeCompareKey(artist)
  ) {
    swappedLuceneQuery = `recording:"${escapeLucenePhrase(artist)}" AND artist:"${escapeLucenePhrase(title)}"`;
  }

  return {
    title,
    artist,
    album,
    durationMs: song.durationMs > 0 ? song.durationMs : undefined,
    luceneQuery,
    fallbackLuceneQuery,
    swappedLuceneQuery,
  };
}

function formatArtistCredit(
  credits: MusicBrainzArtistCreditRaw[] | undefined
): string {
  if (!credits || credits.length === 0) {
    return "";
  }
  return credits
    .map((c) => `${c.name ?? c.artist?.name ?? ""}${c.joinphrase ?? ""}`)
    .join("")
    .trim();
}

function titleCaseGenre(raw: string): string {
  return raw
    .trim()
    .split(/\s+/)
    .map((word) =>
      word.length > 0 ? word[0]!.toUpperCase() + word.slice(1).toLowerCase() : ""
    )
    .join(" ");
}

export interface GenreTagAnalysis {
  bestGenre?: string;
  topCount: number;
  tiedTopNames: string[];
  countsByName: Map<string, number>;
}

export function analyzeGenreTags(
  genres?: MusicBrainzTagRaw[],
  tags?: MusicBrainzTagRaw[]
): GenreTagAnalysis {
  const countsByName = new Map<string, number>();
  const primaryPool =
    genres && genres.length > 0 ? genres : (tags ?? []);

  for (const t of [...(genres ?? []), ...(tags ?? [])]) {
    if (typeof t.name !== "string") continue;
    const key = t.name.trim().toLowerCase();
    if (!key) continue;
    const count = typeof t.count === "number" ? t.count : 0;
    const prev = countsByName.get(key);
    if (prev === undefined || count > prev) {
      countsByName.set(key, count);
    }
  }

  const deduped = new Map<string, number>();
  for (const t of primaryPool) {
    if (typeof t.name !== "string") continue;
    const key = t.name.trim().toLowerCase();
    if (!key) continue;
    const count = typeof t.count === "number" ? t.count : 0;
    const prev = deduped.get(key);
    if (prev === undefined || count > prev) {
      deduped.set(key, count);
    }
  }

  if (deduped.size === 0) {
    return { topCount: 0, tiedTopNames: [], countsByName };
  }

  const entries = Array.from(deduped.entries()).sort((a, b) => {
    if (b[1] !== a[1]) return b[1] - a[1];
    // Prefer specific genres over broad umbrella tags like "latin" or "pop" on a tie
    const aGeneric = GENERIC_UMBRELLA_GENRES.has(a[0]) ? 1 : 0;
    const bGeneric = GENERIC_UMBRELLA_GENRES.has(b[0]) ? 1 : 0;
    return aGeneric - bGeneric;
  });

  const topCount = entries[0]![1];
  const tiedTopNames = entries
    .filter(([, count]) => count === topCount)
    .map(([name]) => name);

  return {
    bestGenre: titleCaseGenre(entries[0]![0]),
    topCount,
    tiedTopNames,
    countsByName,
  };
}

/**
 * Breaks a tie among release-group top genres using the artist's genre counts
 * (e.g. choosing "Salsa" from a 1-vote tie of bolero/bomba/guaguancó/salsa).
 */
export function resolveGenreWithArtistTieBreaker(
  releaseGroup: GenreTagAnalysis | null,
  artist: GenreTagAnalysis | null
): string | undefined {
  if (!releaseGroup?.bestGenre) {
    return artist?.bestGenre;
  }
  if (releaseGroup.tiedTopNames.length <= 1 || !artist?.bestGenre) {
    return releaseGroup.bestGenre;
  }

  // Score each tied release-group genre by its artist vote count
  let bestTiedName: string | undefined;
  let bestArtistVotes = -1;
  let bestIsGeneric = true;

  for (const name of releaseGroup.tiedTopNames) {
    const artistVotes = artist.countsByName.get(name) ?? 0;
    const isGeneric = GENERIC_UMBRELLA_GENRES.has(name);
    if (
      artistVotes > bestArtistVotes ||
      (artistVotes === bestArtistVotes && bestIsGeneric && !isGeneric)
    ) {
      bestArtistVotes = artistVotes;
      bestTiedName = name;
      bestIsGeneric = isGeneric;
    }
  }

  // Never let a generic umbrella genre ("Latin", "Pop") beat a specific artist genre
  // when release-group only had a 1-vote tie (e.g. Dan Den: RG [jazz(1), latin(1)] vs Artist [latin(1), salsa(1)]).
  if (
    bestTiedName &&
    GENERIC_UMBRELLA_GENRES.has(bestTiedName) &&
    releaseGroup.topCount <= 1 &&
    artist.bestGenre &&
    !GENERIC_UMBRELLA_GENRES.has(artist.bestGenre.toLowerCase())
  ) {
    return artist.bestGenre;
  }

  // If the artist strongly favors a specific genre while release-group only had a 1-vote tie
  if (
    bestArtistVotes <= 1 &&
    releaseGroup.topCount <= 1 &&
    artist.topCount >= 3 &&
    artist.bestGenre
  ) {
    return artist.bestGenre;
  }

  return bestTiedName ? titleCaseGenre(bestTiedName) : releaseGroup.bestGenre;
}

export function pickBestGenreFromTags(
  genres?: MusicBrainzTagRaw[],
  tags?: MusicBrainzTagRaw[]
): string | undefined {
  return analyzeGenreTags(genres, tags).bestGenre;
}

function pickBestGenre(recording: MusicBrainzRecordingRaw): string | undefined {
  return pickBestGenreFromTags(recording.genres, recording.tags);
}

function pickBestRelease(
  releases: MusicBrainzReleaseRaw[] | undefined,
  preferredAlbum?: string
): MusicBrainzReleaseRaw | undefined {
  if (!releases || releases.length === 0) {
    return undefined;
  }
  const preferredLower = preferredAlbum?.trim().toLowerCase();

  let best: MusicBrainzReleaseRaw | undefined;
  let bestScore = -Infinity;

  for (const rel of releases) {
    let score = 0;
    if (rel.status?.toLowerCase() === "official") score += 20;
    const primaryType = rel["release-group"]?.["primary-type"]?.toLowerCase();
    if (primaryType === "album") score += 15;
    else if (primaryType === "ep") score += 10;
    else if (primaryType === "single") score += 8;

    const secondaryTypes = (rel["release-group"]?.["secondary-types"] ?? []).map(
      (s) => s.toLowerCase()
    );
    if (
      secondaryTypes.includes("compilation") ||
      (rel.title && COMPILATION_TITLE_RE.test(rel.title))
    ) {
      score -= 12;
    }
    if (
      secondaryTypes.includes("live") ||
      (rel.title && LIVE_TITLE_RE.test(rel.title))
    ) {
      score -= 6;
    }
    if (secondaryTypes.includes("bootleg")) score -= 15;

    if (
      preferredLower &&
      rel.title &&
      rel.title.trim().toLowerCase() === preferredLower
    ) {
      score += 25;
    }

    if (score > bestScore) {
      bestScore = score;
      best = rel;
    }
  }

  return best ?? releases[0];
}

function extractTrackNumber(
  release: MusicBrainzReleaseRaw | undefined
): number | undefined {
  const track = release?.media?.[0]?.track?.[0];
  if (!track) return undefined;
  if (typeof track.position === "number" && track.position >= 1) {
    return Math.floor(track.position);
  }
  if (typeof track.number === "string") {
    const parsed = parseInt(track.number, 10);
    if (Number.isFinite(parsed) && parsed >= 1) {
      return parsed;
    }
  }
  return undefined;
}

export const LIVE_TITLE_RE =
  /\b(?:live|en\s+vivo|in\s+concert|unplugged|gira|tour|concierto|directo)\b/i;

export const COMPILATION_TITLE_RE =
  /\b(?:greatest\s+hits|best\s+of|big\s+hits|lo\s+mejor|grandes\s+[eé]xitos|solo\s+[eé]xitos|hits\s+collection|singles\s+collection|collection|the\s+\w+\s+years|collector(?:'?s)?\s+treasures?|anthology|antolog[ií]a|essential|platinum|platino|de\s+oro|putumayo|compilation|recopilaci[oó]n|tribute|tributo|anniversary|aniversario|memorias\s+de|\d+\s+(?:favoritas|grandes|[eé]xitos|hits)|(?:salsa|latin|rock|metal)\s+legends|\d{4}\s*[-–—]\s*\d{4})\b/i;

export const KARAOKE_OR_TRIBUTE_RE =
  /\b(?:karaoke|tribute\s+to|en\s+el\s+estilo\s+de|in\s+the\s+style\s+of|originally\s+performed\s+by|cover\s+version)\b/i;

function computeReleaseQualityAdjustment(
  release: MusicBrainzReleaseRaw | undefined,
  queryTitle: string,
  preferredAlbum?: string
): number {
  if (!release) {
    return -8;
  }
  const status = release.status?.toLowerCase();
  const primaryType = release["release-group"]?.["primary-type"]?.toLowerCase();
  const secondaryTypes = (
    release["release-group"]?.["secondary-types"] ?? []
  ).map((s) => s.toLowerCase());

  if (status === "bootleg" || secondaryTypes.includes("bootleg")) {
    return -8;
  }

  const queryWantsLive = LIVE_TITLE_RE.test(queryTitle);
  const isLive =
    secondaryTypes.includes("live") ||
    (!queryWantsLive && Boolean(release.title && LIVE_TITLE_RE.test(release.title)));
  const preferredMatchesRel = Boolean(
    preferredAlbum &&
      release.title &&
      normalizeCompareKey(preferredAlbum) === normalizeCompareKey(release.title)
  );
  const isCompilation =
    secondaryTypes.includes("compilation") ||
    (!preferredMatchesRel &&
      Boolean(release.title && COMPILATION_TITLE_RE.test(release.title)));

  if (isLive || isCompilation) {
    return -6;
  }
  if (status === "official" && primaryType === "album") {
    return 8;
  }
  if (status === "official" && (primaryType === "ep" || primaryType === "single")) {
    return 4;
  }
  if (status === "official") {
    return 2;
  }
  return 0;
}

const MIN_CANDIDATE_CONFIDENCE = 65;

/**
 * Scores MusicBrainz search recordings using MusicBrainz score + durationMs
 * tolerance validation + release quality (preferring official studio albums
 * over live/compilation/bootleg releases and missing-duration entries),
 * returning the best MetadataCandidate or null if unmatched.
 */
export function scoreAndSelectCandidate(
  recordings: MusicBrainzRecordingRaw[],
  query: Pick<MetadataLookupQuery, "title" | "artist" | "album" | "durationMs">
): MetadataCandidate | null {
  if (!recordings || recordings.length === 0 || !isLookupQueryViable(query)) {
    return null;
  }

  let bestCandidate: MetadataCandidate | null = null;
  let bestEffectiveScore = -Infinity;

  for (const rec of recordings) {
    const title = rec.title?.trim();
    const artist = formatArtistCredit(rec["artist-credit"]);
    if (!rec.id || !title || !artist) {
      continue;
    }

    const baseScore = typeof rec.score === "number" ? rec.score : 0;
    let effectiveScore = baseScore;

    // Text-similarity guard: reject false matches from loose OR fallbacks
    // (e.g. matching only a stopword like "con", punctuation "-_", or a generic word)
    if (query.title) {
      const titleSim = computeTextTokenOverlap(query.title, title);
      if (titleSim.queryCoverage < 0.5 && titleSim.candidateCoverage < 0.5) {
        continue;
      }
      if (titleSim.queryCoverage < 0.8) {
        effectiveScore -= Math.round((1 - titleSim.queryCoverage) * 20);
      }
    }

    if (query.artist) {
      const artistSim = computeTextTokenOverlap(query.artist, artist);
      if (artistSim.queryCoverage < 0.4 && artistSim.candidateCoverage < 0.5) {
        continue;
      }
      if (artistSim.queryCoverage < 0.8 && artistSim.candidateCoverage < 0.8) {
        effectiveScore -= Math.round(
          (1 - Math.max(artistSim.queryCoverage, artistSim.candidateCoverage)) *
            18
        );
      }
    } else if (query.title) {
      // When artist was not split out (no "-" in filename, e.g. "Angel Canales Lejos De Ti ..."),
      // reward candidates whose artist name actually appears in the filename.
      const artistInTitleSim = computeTextTokenOverlap(artist, query.title);
      if (artistInTitleSim.queryCoverage >= 0.5) {
        effectiveScore += Math.round(artistInTitleSim.queryCoverage * 24);
      }
    }

    if (
      KARAOKE_OR_TRIBUTE_RE.test(artist) &&
      !KARAOKE_OR_TRIBUTE_RE.test(query.artist ?? query.title)
    ) {
      effectiveScore -= 35;
    }

    if (query.durationMs && query.durationMs > 0) {
      if (typeof rec.length === "number" && rec.length > 0) {
        const diffMs = Math.abs(query.durationMs - rec.length);
        const ratio = diffMs / Math.max(query.durationMs, rec.length);
        if (diffMs <= 5_000) {
          effectiveScore += 10;
        } else if (diffMs <= 15_000) {
          effectiveScore += 3;
        } else if (diffMs > 30_000 && ratio > 0.15) {
          effectiveScore -= 30;
        } else if (diffMs > 20_000) {
          effectiveScore -= 12;
        }
      } else {
        // Missing duration metadata should not outrank verified duration matches
        effectiveScore -= 6;
      }
    }

    const release = pickBestRelease(rec.releases, query.album);
    const releaseQuality = computeReleaseQualityAdjustment(
      release,
      query.title,
      query.album
    );
    effectiveScore += releaseQuality;

    // Canonical studio recordings appear on many releases (improving both album
    // accuracy and Cover Art Archive hit rate vs obscure 1-release video/promo entries).
    const releaseCount = rec.releases?.length ?? 0;
    if (releaseQuality > 0 && releaseCount > 1) {
      effectiveScore += Math.min(6, Math.floor(Math.log2(releaseCount) * 2));
    }
    const releaseMbid = release?.id;
    const releaseGroupMbid = release?.["release-group"]?.id;
    const artistMbid = rec["artist-credit"]?.find((c) => c.artist?.id)?.artist?.id;
    const coverArtUrl = releaseMbid
      ? `https://coverartarchive.org/release/${releaseMbid}/front-500`
      : releaseGroupMbid
        ? `https://coverartarchive.org/release-group/${releaseGroupMbid}/front-500`
        : undefined;

    // Collect up to 6 fallback Cover Art Archive URLs across other releases of the same recording
    // in case the primary release has no uploaded cover art on Cover Art Archive.
    const fallbackUrls: string[] = [];
    const seenUrls = new Set<string>();
    if (coverArtUrl) seenUrls.add(coverArtUrl);
    if (releaseGroupMbid) {
      const primaryRgUrl = `https://coverartarchive.org/release-group/${releaseGroupMbid}/front-500`;
      if (!seenUrls.has(primaryRgUrl)) {
        seenUrls.add(primaryRgUrl);
        fallbackUrls.push(primaryRgUrl);
      }
    }
    for (const rel of rec.releases ?? []) {
      if (fallbackUrls.length >= 6) break;
      if (rel.id) {
        const u = `https://coverartarchive.org/release/${rel.id}/front-500`;
        if (!seenUrls.has(u)) {
          seenUrls.add(u);
          fallbackUrls.push(u);
        }
      }
      const rgId = rel["release-group"]?.id;
      if (rgId && fallbackUrls.length < 6) {
        const u = `https://coverartarchive.org/release-group/${rgId}/front-500`;
        if (!seenUrls.has(u)) {
          seenUrls.add(u);
          fallbackUrls.push(u);
        }
      }
    }

    if (effectiveScore > bestEffectiveScore) {
      bestEffectiveScore = effectiveScore;
      bestCandidate = {
        recordingMbid: rec.id,
        artistMbid,
        releaseMbid,
        releaseGroupMbid,
        title,
        artist,
        album: release?.title?.trim() || undefined,
        genre: pickBestGenre(rec),
        trackNumber: extractTrackNumber(release),
        coverArtUrl,
        fallbackCoverArtUrls: fallbackUrls.length > 0 ? fallbackUrls : undefined,
        confidence: Math.max(0, Math.min(100, Math.round(effectiveScore))),
      };
    }
  }

  if (!bestCandidate || bestEffectiveScore < MIN_CANDIDATE_CONFIDENCE) {
    return null;
  }

  return bestCandidate;
}
