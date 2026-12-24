import type {
  ManualMetadataOverride,
  MetadataCandidate,
  Song,
} from "../types/domain";
import {
  abortableSleep,
  arrayBufferToBase64,
  isAbortError,
  MusicBrainzClient,
  VAULTPLAY_USER_AGENT,
  type FetchedCoverArt,
  type MetadataLookupClient,
  type MusicBrainzClientDeps,
} from "./musicBrainzClient";
import {
  buildMetadataLookupQuery,
  COMPILATION_TITLE_RE,
  computeTextTokenOverlap,
  isLookupQueryViable,
  KARAOKE_OR_TRIBUTE_RE,
  LIVE_TITLE_RE,
  stripParentheticals,
  type MetadataLookupQuery,
} from "./queryNormalizer";

export const ITUNES_SEARCH_API_BASE = "https://itunes.apple.com/search";
export const ITUNES_SEARCH_LIMIT = 15;
export const MIN_ITUNES_INTERVAL_MS = 350;
export const ITUNES_MAX_RETRIES = 2;
export const ITUNES_INITIAL_BACKOFF_MS = 1200;

export interface ITunesTrackRaw {
  wrapperType?: string;
  kind?: string;
  trackId?: number;
  artistId?: number;
  collectionId?: number;
  trackName?: string;
  artistName?: string;
  collectionName?: string;
  primaryGenreName?: string;
  trackNumber?: number;
  trackTimeMillis?: number;
  artworkUrl100?: string;
  artworkUrl60?: string;
  releaseDate?: string;
}

interface ITunesSearchResponse {
  resultCount?: number;
  results?: ITunesTrackRaw[];
}

export interface ITunesClientDeps {
  fetchImpl?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  userAgent?: string;
  minIntervalMs?: number;
  initialBackoffMs?: number;
  maxRetries?: number;
  enableLogs?: boolean;
}

function defaultLoggingEnabled(): boolean {
  return (
    typeof process === "undefined" ||
    process.env?.NODE_ENV !== "test"
  );
}

const MINOR_TITLE_CASE_WORDS = new Set([
  "y",
  "e",
  "o",
  "de",
  "del",
  "la",
  "las",
  "el",
  "los",
  "en",
  "con",
  "por",
  "para",
  "al",
  "su",
  "sus",
  "a",
  "the",
  "of",
  "and",
  "in",
  "on",
  "to",
  "for",
  "with",
  "by",
]);

const RETURNED_TITLE_EDITION_RE =
  /\s*[\(\[]\s*(?:(?:\d{4}\s+)?remaster(?:ed|izado)?(?:\s+\d{4})?|remixed\s*(?:&|and)\s*remastered|versi[oó]n\s+original|original\s+version|album\s+version|single\s+version)\s*[\)\]]\s*$/i;

function titleCaseAllCapsSegment(segment: string): string {
  const lettersOnly = segment.replace(/[^A-Za-z\u00C0-\u024F]/g, "");
  // Keep short acronyms (e.g. "AC/DC", "BTS", "KISS") and already mixed-case strings intact
  if (
    lettersOnly.length < 6 ||
    /[a-z\u00DF-\u00FF]/.test(segment) ||
    !/[A-Z\u00C0-\u00DE]/.test(segment)
  ) {
    return segment;
  }
  const words = segment.trim().split(/\s+/);
  return words
    .map((word, idx) => {
      const lower = word.toLowerCase();
      if (idx > 0 && MINOR_TITLE_CASE_WORDS.has(lower)) {
        return lower;
      }
      return lower.replace(
        /(^|['"(\[-])([a-z\u00E0-\u00FF])/,
        (_m, prefix: string, ch: string) => `${prefix}${ch.toUpperCase()}`
      );
    })
    .join(" ");
}

/**
 * Normalizes ALL-CAPS distributor metadata (e.g. "JUAN CARLOS ALFONSO Y LA DAN DEN DE CUBA"
 * or "YEISON MAJE" inside a multi-artist credit) into clean Title Case while preserving
 * mixed-case names and short acronyms.
 */
export function normalizeAllCapsMetadata(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return trimmed;
  // Normalize comma / ampersand separated segments individually so "YEISON MAJE, Ciro Quiñonez"
  // cleans the ALL-CAPS portion without disturbing properly cased collaborators.
  return trimmed
    .split(/(\s*,\s*|\s+&\s+)/)
    .map((part, idx) => (idx % 2 === 1 ? part : titleCaseAllCapsSegment(part)))
    .join("");
}

/**
 * Strips distributor edition clutter like "(2015 Remaster)" or "(Versión Original)"
 * from a returned song title unless the user's query explicitly asked for it.
 */
export function cleanReturnedSongTitle(
  rawTitle: string,
  queryTitle: string
): string {
  const trimmed = rawTitle.trim();
  if (RETURNED_TITLE_EDITION_RE.test(queryTitle)) {
    return trimmed;
  }
  let cleaned = trimmed;
  while (RETURNED_TITLE_EDITION_RE.test(cleaned)) {
    const next = cleaned.replace(RETURNED_TITLE_EDITION_RE, "").trim();
    if (!next || next === cleaned) break;
    cleaned = next;
  }
  return cleaned || trimmed;
}

/**
 * Detects malformed multi-accent typos in Spanish/English iTunes entries
 * (e.g. "Vívír Sin Ti" having two acute accents in a single word).
 */
export function hasMalformedAccents(text: string): boolean {
  const words = text.split(/\s+/);
  for (const word of words) {
    const accentCount = (word.match(/[áéíóúÁÉÍÓÚ]/g) ?? []).length;
    if (accentCount >= 2) {
      return true;
    }
  }
  return false;
}

function cleanITunesAlbumName(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw
    .trim()
    .replace(/\s*[-–—]\s*(?:Single|EP)$/i, "")
    .trim();
  const base = cleaned || raw.trim();
  return base ? normalizeAllCapsMetadata(base) : undefined;
}

function upgradeITunesArtworkUrls(track: ITunesTrackRaw): {
  primary?: string;
  fallbacks?: string[];
} {
  const base = track.artworkUrl100?.trim() || track.artworkUrl60?.trim();
  if (!base) {
    return {};
  }
  const hiRes600 = base.replace(/\/\d+x\d+bb\./i, "/600x600bb.");
  const hiRes500 = base.replace(/\/\d+x\d+bb\./i, "/500x500bb.");
  const urls: string[] = [];
  const seen = new Set<string>();
  for (const u of [hiRes600, hiRes500, base]) {
    if (u && !seen.has(u)) {
      seen.add(u);
      urls.push(u);
    }
  }
  return {
    primary: urls[0],
    fallbacks: urls.length > 1 ? urls.slice(1) : undefined,
  };
}

function parseReleaseYear(releaseDate?: string): number | undefined {
  if (!releaseDate) return undefined;
  const match = releaseDate.match(/^(\d{4})/);
  if (!match) return undefined;
  const year = parseInt(match[1]!, 10);
  return year >= 1900 && year <= 2100 ? year : undefined;
}

const MIN_ITUNES_CONFIDENCE = 65;

/**
 * Scores iTunes Search API track results using strict title/artist token overlap,
 * duration tolerance, live/compilation/karaoke filtering, and original-release
 * preference (preferring earlier official studio albums over later compilations).
 */
export function scoreAndSelectITunesCandidate(
  tracks: ITunesTrackRaw[],
  query: Pick<MetadataLookupQuery, "title" | "artist" | "album" | "durationMs">
): MetadataCandidate | null {
  if (!tracks || tracks.length === 0 || !isLookupQueryViable(query)) {
    return null;
  }

  const queryWantsLive = LIVE_TITLE_RE.test(query.title);
  const queryWantsKaraoke = KARAOKE_OR_TRIBUTE_RE.test(
    `${query.title} ${query.artist ?? ""}`
  );

  // Track earliest studio release year among qualifying matches so original
  // studio albums (e.g. 1966 Aftermath, 1989 El Cóndor Herido) beat later reissues/compilations.
  interface ScoredEntry {
    track: ITunesTrackRaw;
    title: string;
    artist: string;
    album?: string;
    score: number;
    year?: number;
    isStudio: boolean;
  }

  const scored: ScoredEntry[] = [];

  for (const track of tracks) {
    if (track.wrapperType && track.wrapperType !== "track") continue;
    if (track.kind && track.kind !== "song") continue;

    const title = track.trackName?.trim();
    const artist = track.artistName?.trim();
    if (!track.trackId || !title || !artist) continue;

    const album = cleanITunesAlbumName(track.collectionName);

    // Reject karaoke / tribute / cover versions unless explicitly queried
    if (
      !queryWantsKaraoke &&
      (KARAOKE_OR_TRIBUTE_RE.test(artist) ||
        KARAOKE_OR_TRIBUTE_RE.test(title) ||
        (album && KARAOKE_OR_TRIBUTE_RE.test(album)))
    ) {
      continue;
    }

    // Strict title similarity check (ignoring stopwords & parenthetical noise)
    const titleSimFull = computeTextTokenOverlap(query.title, title);
    const titleSimClean = computeTextTokenOverlap(
      stripParentheticals(query.title) || query.title,
      stripParentheticals(title) || title
    );
    const titleQueryCov = Math.max(
      titleSimFull.queryCoverage,
      titleSimClean.queryCoverage
    );
    const titleCandCov = Math.max(
      titleSimFull.candidateCoverage,
      titleSimClean.candidateCoverage
    );

    if (titleQueryCov < 0.5 && titleCandCov < 0.5) {
      continue;
    }

    let score = 55 + Math.round(titleQueryCov * 25) + Math.round(titleCandCov * 10);

    if (query.artist) {
      const artistSim = computeTextTokenOverlap(query.artist, artist);
      if (artistSim.queryCoverage < 0.4 && artistSim.candidateCoverage < 0.5) {
        continue;
      }
      const bestArtistCov = Math.max(
        artistSim.queryCoverage,
        artistSim.candidateCoverage
      );
      score += Math.round(bestArtistCov * 15);
      if (bestArtistCov < 0.8) {
        score -= Math.round((1 - bestArtistCov) * 18);
      }
    } else {
      // No artist split from filename — reward candidates whose artist appears in query.title
      const artistInTitle = computeTextTokenOverlap(artist, query.title);
      if (artistInTitle.queryCoverage >= 0.5) {
        score += Math.round(artistInTitle.queryCoverage * 22);
      } else {
        // Without artist verification, require strong query coverage so short titles don't hijack long filenames
        if (titleQueryCov < 0.6) {
          score -= 18;
        }
      }
    }

    // Duration tolerance validation
    if (query.durationMs && query.durationMs > 0) {
      const len = track.trackTimeMillis;
      if (typeof len === "number" && len > 0) {
        const diffMs = Math.abs(query.durationMs - len);
        const ratio = diffMs / Math.max(query.durationMs, len);
        if (diffMs <= 5_000) {
          score += 12;
        } else if (diffMs <= 15_000) {
          score += 5;
        } else if (diffMs > 30_000 && ratio > 0.15) {
          score -= 28;
        } else if (diffMs > 20_000) {
          score -= 10;
        }
      } else {
        score -= 5;
      }
    }

    // Album quality: prefer studio albums over live/compilations/singles
    const isLive =
      !queryWantsLive &&
      (LIVE_TITLE_RE.test(title) || Boolean(album && LIVE_TITLE_RE.test(album)));
    const isCompilation = Boolean(album && COMPILATION_TITLE_RE.test(album));
    const isSingleCollection = Boolean(
      track.collectionName && /\s*[-–—]\s*Single$/i.test(track.collectionName)
    );

    if (isLive) score -= 10;
    if (isCompilation) score -= 10;
    if (!isLive && !isCompilation && !isSingleCollection && album) {
      score += 8;
    } else if (isSingleCollection) {
      score += 2;
    }

    if (
      query.album &&
      album &&
      computeTextTokenOverlap(query.album, album).queryCoverage >= 0.8
    ) {
      score += 10;
    }

    // Prefer clean spelling over malformed multi-accent entries (e.g. "Vivir" over "Vívír")
    if (hasMalformedAccents(title)) {
      score -= 5;
    }

    scored.push({
      track,
      title: cleanReturnedSongTitle(title, query.title),
      artist: normalizeAllCapsMetadata(artist),
      album,
      score,
      year: parseReleaseYear(track.releaseDate),
      isStudio: !isLive && !isCompilation,
    });
  }

  if (scored.length === 0) {
    return null;
  }

  // Among studio matches, slightly favor the earliest original release year
  // (e.g. 1989 studio album over a 2015 reissue) when scores are close.
  const studioYears = scored
    .filter((e) => e.isStudio && e.year !== undefined)
    .map((e) => e.year!);
  const earliestYear =
    studioYears.length > 0 ? Math.min(...studioYears) : undefined;

  let best: ScoredEntry | null = null;
  let bestScore = -Infinity;

  for (const entry of scored) {
    let adjusted = entry.score;
    if (entry.isStudio && earliestYear !== undefined && entry.year !== undefined) {
      if (entry.year <= earliestYear + 1) {
        adjusted += 4;
      } else if (entry.year >= earliestYear + 10) {
        adjusted -= 2;
      }
    }
    if (adjusted > bestScore) {
      bestScore = adjusted;
      best = entry;
    }
  }

  if (!best || bestScore < MIN_ITUNES_CONFIDENCE) {
    return null;
  }

  const art = upgradeITunesArtworkUrls(best.track);
  const genre = best.track.primaryGenreName?.trim() || undefined;
  const trackNumber =
    typeof best.track.trackNumber === "number" && best.track.trackNumber >= 1
      ? Math.floor(best.track.trackNumber)
      : undefined;

  return {
    recordingMbid: `itunes:${best.track.trackId}`,
    artistMbid: best.track.artistId ? `itunes-artist:${best.track.artistId}` : undefined,
    releaseMbid: best.track.collectionId
      ? `itunes-album:${best.track.collectionId}`
      : undefined,
    title: best.title,
    artist: best.artist,
    album: best.album,
    genre,
    trackNumber,
    coverArtUrl: art.primary,
    fallbackCoverArtUrls: art.fallbacks,
    confidence: Math.max(0, Math.min(100, Math.round(bestScore))),
  };
}

/**
 * Fast, zero-key iTunes Search API metadata client:
 * - Single HTTP request returns title, artist, album, genre, track number, and 600x600 cover art
 * - Re-scores the same result set when a `Title - Artist` filename may be swapped (0 extra requests)
 * - Strips parenthetical subtitles on retry if the initial query returns no match
 */
export class ITunesMetadataClient implements MetadataLookupClient {
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  private readonly userAgent: string;
  private readonly minIntervalMs: number;
  private readonly initialBackoffMs: number;
  private readonly maxRetries: number;
  private readonly enableLogs: boolean;
  private lastRequestAt = -Infinity;

  constructor(deps: ITunesClientDeps = {}) {
    this.fetchImpl = deps.fetchImpl ?? fetch;
    this.now = deps.now ?? (() => Date.now());
    this.sleep = deps.sleep ?? abortableSleep;
    this.userAgent = deps.userAgent ?? VAULTPLAY_USER_AGENT;
    this.minIntervalMs = deps.minIntervalMs ?? MIN_ITUNES_INTERVAL_MS;
    this.initialBackoffMs = deps.initialBackoffMs ?? ITUNES_INITIAL_BACKOFF_MS;
    this.maxRetries = deps.maxRetries ?? ITUNES_MAX_RETRIES;
    this.enableLogs = deps.enableLogs ?? defaultLoggingEnabled();
  }

  private log(tag: string, message: string, payload?: unknown): void {
    if (!this.enableLogs) return;
    if (payload !== undefined) {
      console.log(`[VaultPlay][${tag}] ${message}`, JSON.stringify(payload));
    } else {
      console.log(`[VaultPlay][${tag}] ${message}`);
    }
  }

  private async paceRequest(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) {
      const err = new Error("Aborted");
      err.name = "AbortError";
      throw err;
    }
    const elapsed = this.now() - this.lastRequestAt;
    if (elapsed < this.minIntervalMs) {
      await this.sleep(this.minIntervalMs - elapsed, signal);
    }
  }

  private async searchITunes(
    term: string,
    signal?: AbortSignal
  ): Promise<ITunesTrackRaw[]> {
    const url = `${ITUNES_SEARCH_API_BASE}?term=${encodeURIComponent(
      term
    )}&media=music&entity=song&limit=${ITUNES_SEARCH_LIMIT}`;

    let attempt = 0;
    while (true) {
      await this.paceRequest(signal);
      this.log("iTunes", `GET ${url}`);

      let response: Response;
      try {
        response = await this.fetchImpl(url, {
          method: "GET",
          headers: {
            Accept: "application/json",
            "User-Agent": this.userAgent,
          },
          signal,
        });
      } finally {
        this.lastRequestAt = this.now();
      }

      this.log("iTunes", `HTTP ${response.status} <- ${url}`);

      if (response.status === 429 || response.status === 403 || response.status === 503) {
        if (attempt >= this.maxRetries) {
          throw new Error(`iTunes HTTP ${response.status}`);
        }
        const delayMs = this.initialBackoffMs * Math.pow(2, attempt);
        this.log(
          "iTunes",
          `Backing off ${delayMs}ms (attempt ${attempt + 1}/${this.maxRetries})`
        );
        attempt += 1;
        await this.sleep(delayMs, signal);
        continue;
      }

      if (!response.ok) {
        throw new Error(`iTunes HTTP ${response.status}`);
      }

      const payload = (await response.json()) as ITunesSearchResponse;
      const results = Array.isArray(payload.results) ? payload.results : [];
      this.log("iTunes", `Search returned ${results.length} track(s)`, {
        term,
        top: results.slice(0, 3).map((r) => ({
          id: r.trackId,
          title: r.trackName,
          artist: r.artistName,
          album: r.collectionName,
          genre: r.primaryGenreName,
          lengthMs: r.trackTimeMillis,
        })),
      });
      return results;
    }
  }

  async lookupRecording(
    song: Song,
    override?: ManualMetadataOverride,
    options?: { allowTitleOverride?: boolean; signal?: AbortSignal }
  ): Promise<MetadataCandidate | null> {
    const query = buildMetadataLookupQuery(
      song,
      override,
      options?.allowTitleOverride ?? false
    );

    if (!isLookupQueryViable(query)) {
      this.log("iTunes", "Skipping non-viable lookup query", {
        songId: song.id,
        filePath: song.filePath,
        title: query.title,
      });
      return null;
    }

    const primaryTerm = query.artist
      ? `${query.title} ${query.artist}`
      : query.title;

    this.log("iTunes", "Built lookup query", {
      songId: song.id,
      filePath: song.filePath,
      durationMs: query.durationMs,
      title: query.title,
      artist: query.artist ?? null,
      term: primaryTerm,
    });

    const tracks = await this.searchITunes(primaryTerm, options?.signal);
    let match = scoreAndSelectITunesCandidate(tracks, query);

    // Zero-extra-request swapped scoring if filename may be "Title - Artist"
    if (!match && query.swappedLuceneQuery && query.artist) {
      match = scoreAndSelectITunesCandidate(tracks, {
        ...query,
        title: query.artist,
        artist: query.title,
      });
    }

    // Retry once without parentheticals (e.g. "(Son Montuno)", "(que le pongan salsa)")
    if (!match) {
      const strippedTitle = stripParentheticals(query.title);
      const strippedArtist = query.artist
        ? stripParentheticals(query.artist)
        : undefined;
      const retryTerm = strippedArtist
        ? `${strippedTitle} ${strippedArtist}`
        : strippedTitle;

      if (
        retryTerm.length >= 2 &&
        retryTerm.toLowerCase() !== primaryTerm.toLowerCase()
      ) {
        const retryTracks = await this.searchITunes(retryTerm, options?.signal);
        const retryQuery = {
          ...query,
          title: strippedTitle || query.title,
          artist: strippedArtist || query.artist,
        };
        match = scoreAndSelectITunesCandidate(retryTracks, retryQuery);
        if (!match && query.swappedLuceneQuery && retryQuery.artist) {
          match = scoreAndSelectITunesCandidate(retryTracks, {
            ...retryQuery,
            title: retryQuery.artist,
            artist: retryQuery.title,
          });
        }
      }
    }

    this.log("iTunes", "Selected candidate", match);
    return match;
  }

  async fetchCoverArt(
    candidate: MetadataCandidate,
    options?: { signal?: AbortSignal }
  ): Promise<FetchedCoverArt | null> {
    const urls: string[] = [];
    const seen = new Set<string>();
    const addUrl = (url?: string) => {
      if (url && !seen.has(url)) {
        seen.add(url);
        urls.push(url);
      }
    };
    addUrl(candidate.coverArtUrl);
    for (const fallback of candidate.fallbackCoverArtUrls ?? []) {
      addUrl(fallback);
    }

    for (const url of urls) {
      if (options?.signal?.aborted) {
        const err = new Error("Aborted");
        err.name = "AbortError";
        throw err;
      }
      try {
        this.log("CoverArt", `GET ${url}`);
        const response = await this.fetchImpl(url, {
          method: "GET",
          headers: { "User-Agent": this.userAgent },
          signal: options?.signal,
        });
        const mimeType =
          response.headers?.get?.("Content-Type")?.split(";")[0]?.trim() ||
          "image/jpeg";
        this.log("CoverArt", `HTTP ${response.status} (${mimeType}) <- ${url}`);
        if (!response.ok || !mimeType.startsWith("image/")) {
          continue;
        }
        const buffer = await response.arrayBuffer();
        if (buffer.byteLength === 0) continue;
        this.log(
          "CoverArt",
          `Fetched cover art (${buffer.byteLength} bytes) <- ${url}`
        );
        return {
          base64: arrayBufferToBase64(buffer),
          mimeType,
        };
      } catch (err) {
        if (isAbortError(err)) throw err;
      }
    }
    return null;
  }
}

export interface CompositeLookupDeps {
  primary?: MetadataLookupClient;
  fallback?: MetadataLookupClient;
  itunesDeps?: ITunesClientDeps;
  musicBrainzDeps?: MusicBrainzClientDeps;
  enableLogs?: boolean;
}

/**
 * Fast primary (iTunes Search API) + fallback (MusicBrainz) lookup client:
 * - Resolves most songs in a single ~200ms request with album, genre, and 600x600 cover art
 * - Falls back to MusicBrainz (with capped retry budget) only when iTunes returns no match or errors
 */
export class CompositeMetadataLookupClient implements MetadataLookupClient {
  private readonly primary: MetadataLookupClient;
  private readonly fallback: MetadataLookupClient;
  private readonly enableLogs: boolean;

  constructor(deps: CompositeLookupDeps = {}) {
    this.enableLogs = deps.enableLogs ?? defaultLoggingEnabled();
    this.primary =
      deps.primary ??
      new ITunesMetadataClient({
        enableLogs: this.enableLogs,
        ...deps.itunesDeps,
      });
    this.fallback =
      deps.fallback ??
      new MusicBrainzClient({
        maxRetries: 2,
        enableLogs: this.enableLogs,
        ...deps.musicBrainzDeps,
      });
  }

  async lookupRecording(
    song: Song,
    override?: ManualMetadataOverride,
    options?: { allowTitleOverride?: boolean; signal?: AbortSignal }
  ): Promise<MetadataCandidate | null> {
    const query = buildMetadataLookupQuery(
      song,
      override,
      options?.allowTitleOverride ?? false
    );
    if (!isLookupQueryViable(query)) {
      if (this.enableLogs) {
        console.log(
          "[VaultPlay][Metadata] Skipping non-viable lookup query",
          JSON.stringify({
            songId: song.id,
            filePath: song.filePath,
            title: query.title,
          })
        );
      }
      return null;
    }

    try {
      const primaryMatch = await this.primary.lookupRecording(
        song,
        override,
        options
      );
      if (primaryMatch) {
        return primaryMatch;
      }
    } catch (err) {
      if (isAbortError(err)) throw err;
      if (this.enableLogs) {
        console.log(
          "[VaultPlay][Metadata] Primary lookup failed, falling back to MusicBrainz",
          JSON.stringify({
            songId: song.id,
            error: err instanceof Error ? err.message : String(err),
          })
        );
      }
    }

    if (options?.signal?.aborted) {
      const err = new Error("Aborted");
      err.name = "AbortError";
      throw err;
    }

    try {
      return await this.fallback.lookupRecording(song, override, options);
    } catch (err) {
      if (isAbortError(err)) throw err;
      if (this.enableLogs) {
        console.log(
          "[VaultPlay][Metadata] Fallback MusicBrainz lookup failed",
          JSON.stringify({
            songId: song.id,
            error: err instanceof Error ? err.message : String(err),
          })
        );
      }
      return null;
    }
  }

  async fetchCoverArt(
    candidate: MetadataCandidate,
    options?: { signal?: AbortSignal }
  ): Promise<FetchedCoverArt | null> {
    if (candidate.recordingMbid.startsWith("itunes:")) {
      return this.primary.fetchCoverArt(candidate, options);
    }
    return this.fallback.fetchCoverArt(candidate, options);
  }
}
