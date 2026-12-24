import type {
  ManualMetadataOverride,
  MetadataCandidate,
  Song,
} from "../types/domain";
import {
  analyzeGenreTags,
  buildMetadataLookupQuery,
  isLookupQueryViable,
  resolveGenreWithArtistTieBreaker,
  scoreAndSelectCandidate,
  type GenreTagAnalysis,
  type MusicBrainzRecordingRaw,
  type MusicBrainzTagRaw,
} from "./queryNormalizer";

export const MUSICBRAINZ_API_BASE = "https://musicbrainz.org/ws/2";
export const COVER_ART_ARCHIVE_BASE = "https://coverartarchive.org";
export const VAULTPLAY_USER_AGENT =
  "VaultPlay/0.1.0 (https://github.com/dfbq91/vault-play)";
export const MIN_MUSICBRAINZ_INTERVAL_MS = 1400;
export const MAX_BACKOFF_RETRIES = 5;
export const INITIAL_BACKOFF_MS = 1500;
export const MAX_BACKOFF_DELAY_MS = 8000;
export const MUSICBRAINZ_SEARCH_LIMIT = 15;

export interface FetchedCoverArt {
  base64: string;
  mimeType: string;
}

export interface MetadataLookupClient {
  lookupRecording(
    song: Song,
    override?: ManualMetadataOverride,
    options?: { allowTitleOverride?: boolean; signal?: AbortSignal }
  ): Promise<MetadataCandidate | null>;
  fetchCoverArt(
    candidate: MetadataCandidate,
    options?: { signal?: AbortSignal }
  ): Promise<FetchedCoverArt | null>;
}

export interface MusicBrainzClientDeps {
  fetchImpl?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  userAgent?: string;
  minIntervalMs?: number;
  initialBackoffMs?: number;
  maxRetries?: number;
  enableLogs?: boolean;
}

export function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve();
  }
  if (signal?.aborted) {
    return Promise.reject(createAbortError());
  }
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);

    const onAbort = () => {
      clearTimeout(timer);
      reject(createAbortError());
    };

    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function createAbortError(): Error {
  const err = new Error("Aborted");
  err.name = "AbortError";
  return err;
}

export function isAbortError(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === "AbortError" || err.message === "Aborted")
  );
}

const BASE64_CHARS =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/**
 * Pure-JS ArrayBuffer -> Base64 encoder (works identically in Hermes and Node/Jest).
 */
export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const len = bytes.length;
  let out = "";

  for (let i = 0; i < len; i += 3) {
    const b0 = bytes[i]!;
    const b1 = i + 1 < len ? bytes[i + 1]! : 0;
    const b2 = i + 2 < len ? bytes[i + 2]! : 0;

    out += BASE64_CHARS[b0 >> 2];
    out += BASE64_CHARS[((b0 & 0x03) << 4) | (b1 >> 4)];
    out += i + 1 < len ? BASE64_CHARS[((b1 & 0x0f) << 2) | (b2 >> 6)] : "=";
    out += i + 2 < len ? BASE64_CHARS[b2 & 0x3f] : "=";
  }

  return out;
}

function parseRetryAfterMs(header: string | null): number | null {
  if (!header) return null;
  const seconds = Number(header.trim());
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.ceil(seconds * 1000);
  }
  const dateMs = Date.parse(header);
  if (Number.isFinite(dateMs)) {
    return Math.max(0, dateMs - Date.now());
  }
  return null;
}

interface MusicBrainzSearchResponse {
  recordings?: MusicBrainzRecordingRaw[];
}

interface MusicBrainzArtistResponse {
  id?: string;
  name?: string;
  genres?: MusicBrainzTagRaw[];
  tags?: MusicBrainzTagRaw[];
}

interface MusicBrainzReleaseGroupResponse {
  id?: string;
  title?: string;
  genres?: MusicBrainzTagRaw[];
  tags?: MusicBrainzTagRaw[];
}

function defaultLoggingEnabled(): boolean {
  return (
    typeof process === "undefined" ||
    process.env?.NODE_ENV !== "test"
  );
}

/**
 * Frontend-only MusicBrainz + Cover Art Archive client:
 * - Identifiable User-Agent header (`VaultPlay/{version} ({contact})`)
 * - Strict sequential pacing <= 1 request per 1.1 seconds
 * - Exponential backoff on HTTP 429 / 503
 * - Artist genre fallback when recording search lacks tags/genres
 * - Multi-release Cover Art Archive fallback without failing the song
 */
export class MusicBrainzClient implements MetadataLookupClient {
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  private readonly userAgent: string;
  private readonly minIntervalMs: number;
  private readonly initialBackoffMs: number;
  private readonly maxRetries: number;
  private readonly enableLogs: boolean;
  private readonly releaseGroupGenreCache = new Map<
    string,
    GenreTagAnalysis | null
  >();
  private readonly artistGenreCache = new Map<
    string,
    GenreTagAnalysis | null
  >();
  private lastMbRequestAt = -Infinity;

  constructor(deps: MusicBrainzClientDeps = {}) {
    this.fetchImpl = deps.fetchImpl ?? fetch;
    this.now = deps.now ?? (() => Date.now());
    this.sleep = deps.sleep ?? abortableSleep;
    this.userAgent = deps.userAgent ?? VAULTPLAY_USER_AGENT;
    this.minIntervalMs = deps.minIntervalMs ?? MIN_MUSICBRAINZ_INTERVAL_MS;
    this.initialBackoffMs = deps.initialBackoffMs ?? INITIAL_BACKOFF_MS;
    this.maxRetries = deps.maxRetries ?? MAX_BACKOFF_RETRIES;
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

  private async paceMusicBrainzRequest(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) {
      throw createAbortError();
    }
    const elapsed = this.now() - this.lastMbRequestAt;
    if (elapsed < this.minIntervalMs) {
      await this.sleep(this.minIntervalMs - elapsed, signal);
    }
    this.lastMbRequestAt = this.now();
  }

  private async fetchMusicBrainzJson<T>(
    url: string,
    signal?: AbortSignal
  ): Promise<T> {
    let attempt = 0;
    while (true) {
      await this.paceMusicBrainzRequest(signal);
      this.log("MusicBrainz", `GET ${url}`);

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
        this.lastMbRequestAt = this.now();
      }

      this.log("MusicBrainz", `HTTP ${response.status} <- ${url}`);

      if (response.status === 429 || response.status === 503) {
        let bodySnippet = "";
        try {
          if (typeof response.text === "function") {
            bodySnippet = (await response.text()).replace(/\s+/g, " ").trim().slice(0, 140);
          }
        } catch {
          // Ignore body read error on throttled response
        }
        if (attempt >= this.maxRetries) {
          throw new Error(
            `MusicBrainz rate-limited (HTTP ${response.status}) after ${this.maxRetries} retries`
          );
        }
        const retryAfterRaw = response.headers?.get?.("Retry-After") ?? null;
        const retryAfter = parseRetryAfterMs(retryAfterRaw);
        const exponentialDelayMs = Math.min(
          MAX_BACKOFF_DELAY_MS,
          this.initialBackoffMs * Math.pow(2, attempt)
        );
        const delayMs = Math.max(retryAfter ?? 0, exponentialDelayMs);
        this.log(
          "MusicBrainz",
          `Backing off ${delayMs}ms (attempt ${attempt + 1}/${this.maxRetries}${retryAfterRaw ? `, Retry-After=${retryAfterRaw}` : ""}${bodySnippet ? `, body=${bodySnippet}` : ""})`
        );
        attempt += 1;
        await this.sleep(delayMs, signal);
        continue;
      }

      if (!response.ok) {
        throw new Error(`MusicBrainz HTTP ${response.status}`);
      }

      return (await response.json()) as T;
    }
  }

  private async fetchMusicBrainzSearch(
    luceneQuery: string,
    signal?: AbortSignal
  ): Promise<MusicBrainzRecordingRaw[]> {
    const url = `${MUSICBRAINZ_API_BASE}/recording?query=${encodeURIComponent(
      luceneQuery
    )}&fmt=json&limit=${MUSICBRAINZ_SEARCH_LIMIT}`;

    const payload = await this.fetchMusicBrainzJson<MusicBrainzSearchResponse>(
      url,
      signal
    );
    const recordings = Array.isArray(payload.recordings)
      ? payload.recordings
      : [];

    this.log("MusicBrainz", `Search returned ${recordings.length} recording(s)`, {
      query: luceneQuery,
      top: recordings.slice(0, 3).map((r) => ({
        id: r.id,
        score: r.score,
        title: r.title,
        artist: r["artist-credit"]?.map((c) => c.name ?? c.artist?.name).join(""),
        lengthMs: r.length,
        releases: r.releases?.length ?? 0,
        tags: r.tags?.map((t) => `${t.name}(${t.count ?? 0})`) ?? [],
      })),
    });

    return recordings;
  }

  private async lookupReleaseGroupGenre(
    releaseGroupMbid: string,
    signal?: AbortSignal
  ): Promise<GenreTagAnalysis | null> {
    if (this.releaseGroupGenreCache.has(releaseGroupMbid)) {
      return this.releaseGroupGenreCache.get(releaseGroupMbid) ?? null;
    }

    try {
      const url = `${MUSICBRAINZ_API_BASE}/release-group/${encodeURIComponent(
        releaseGroupMbid
      )}?inc=genres+tags&fmt=json`;
      const rgData =
        await this.fetchMusicBrainzJson<MusicBrainzReleaseGroupResponse>(
          url,
          signal
        );
      const analysis = analyzeGenreTags(rgData.genres, rgData.tags);
      this.log("MusicBrainz", "Release-group genre lookup result", {
        releaseGroupMbid,
        title: rgData.title,
        genres: rgData.genres?.map((g) => `${g.name}(${g.count ?? 0})`) ?? [],
        tags: rgData.tags?.map((t) => `${t.name}(${t.count ?? 0})`) ?? [],
        selectedGenre: analysis.bestGenre ?? null,
        tiedTopCount: analysis.tiedTopNames.length,
      });
      const cached = analysis.bestGenre ? analysis : null;
      this.releaseGroupGenreCache.set(releaseGroupMbid, cached);
      return cached;
    } catch (err) {
      if (isAbortError(err)) {
        throw err;
      }
      this.log(
        "MusicBrainz",
        `Release-group genre lookup skipped (${releaseGroupMbid})`,
        {
          error: err instanceof Error ? err.message : String(err),
        }
      );
      return null;
    }
  }

  private async lookupArtistGenre(
    artistMbid: string,
    signal?: AbortSignal
  ): Promise<GenreTagAnalysis | null> {
    if (this.artistGenreCache.has(artistMbid)) {
      return this.artistGenreCache.get(artistMbid) ?? null;
    }

    try {
      const url = `${MUSICBRAINZ_API_BASE}/artist/${encodeURIComponent(
        artistMbid
      )}?inc=genres+tags&fmt=json`;
      const artistData =
        await this.fetchMusicBrainzJson<MusicBrainzArtistResponse>(url, signal);
      const analysis = analyzeGenreTags(artistData.genres, artistData.tags);
      this.log("MusicBrainz", "Artist genre lookup result", {
        artistMbid,
        artistName: artistData.name,
        genres: artistData.genres?.map((g) => `${g.name}(${g.count ?? 0})`) ?? [],
        tags: artistData.tags?.map((t) => `${t.name}(${t.count ?? 0})`) ?? [],
        selectedGenre: analysis.bestGenre ?? null,
      });
      const cached = analysis.bestGenre ? analysis : null;
      this.artistGenreCache.set(artistMbid, cached);
      return cached;
    } catch (err) {
      if (isAbortError(err)) {
        throw err;
      }
      this.log("MusicBrainz", `Artist genre lookup skipped (${artistMbid})`, {
        error: err instanceof Error ? err.message : String(err),
      });
      return null;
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
      this.log("MusicBrainz", "Skipping non-viable lookup query", {
        songId: song.id,
        filePath: song.filePath,
        title: query.title,
      });
      return null;
    }

    this.log("MusicBrainz", "Built lookup query", {
      songId: song.id,
      filePath: song.filePath,
      durationMs: query.durationMs,
      luceneQuery: query.luceneQuery,
    });

    const primaryRecordings = await this.fetchMusicBrainzSearch(
      query.luceneQuery,
      options?.signal
    );
    let match = scoreAndSelectCandidate(primaryRecordings, query);

    if (
      !match &&
      query.fallbackLuceneQuery &&
      query.fallbackLuceneQuery !== query.luceneQuery
    ) {
      const fallbackRecordings = await this.fetchMusicBrainzSearch(
        query.fallbackLuceneQuery,
        options?.signal
      );
      match = scoreAndSelectCandidate(fallbackRecordings, query);
    }

    if (
      !match &&
      query.swappedLuceneQuery &&
      query.swappedLuceneQuery !== query.luceneQuery &&
      query.swappedLuceneQuery !== query.fallbackLuceneQuery
    ) {
      const swappedRecordings = await this.fetchMusicBrainzSearch(
        query.swappedLuceneQuery,
        options?.signal
      );
      match = scoreAndSelectCandidate(swappedRecordings, {
        ...query,
        title: query.artist ?? query.title,
        artist: query.title,
      });
    }

    if (match && !match.genre && !override?.genre?.trim()) {
      const rgAnalysis = match.releaseGroupMbid
        ? await this.lookupReleaseGroupGenre(
            match.releaseGroupMbid,
            options?.signal
          )
        : null;

      // Only query artist genres when release-group had no genre OR had a multi-way tie
      const needsArtistTieBreak =
        !rgAnalysis?.bestGenre || rgAnalysis.tiedTopNames.length > 1;

      const artistAnalysis =
        needsArtistTieBreak && match.artistMbid
          ? await this.lookupArtistGenre(match.artistMbid, options?.signal)
          : null;

      const resolvedGenre = resolveGenreWithArtistTieBreaker(
        rgAnalysis,
        artistAnalysis
      );
      if (resolvedGenre) {
        match = { ...match, genre: resolvedGenre };
      }
    }

    this.log("MusicBrainz", "Selected candidate", match);
    return match;
  }

  private async tryFetchImage(
    url: string,
    signal?: AbortSignal
  ): Promise<FetchedCoverArt | null> {
    try {
      this.log("CoverArt", `GET ${url}`);
      const response = await this.fetchImpl(url, {
        method: "GET",
        headers: {
          Accept: "image/jpeg,image/png,image/*;q=0.8",
          "User-Agent": this.userAgent,
        },
        signal,
      });
      const contentType =
        response.headers?.get?.("Content-Type")?.split(";")[0]?.trim() ||
        "image/jpeg";
      this.log("CoverArt", `HTTP ${response.status} (${contentType}) <- ${url}`);
      if (!response.ok) {
        return null;
      }
      if (!contentType.toLowerCase().startsWith("image/")) {
        return null;
      }
      const buffer = await response.arrayBuffer();
      if (!buffer || buffer.byteLength === 0) {
        this.log("CoverArt", `Empty image buffer <- ${url}`);
        return null;
      }
      this.log("CoverArt", `Fetched cover art (${buffer.byteLength} bytes) <- ${url}`);
      return {
        base64: arrayBufferToBase64(buffer),
        mimeType: contentType,
      };
    } catch (err) {
      if (isAbortError(err)) {
        throw err;
      }
      this.log("CoverArt", `Failed to fetch ${url}`, {
        error: err instanceof Error ? err.message : String(err),
      });
      return null;
    }
  }

  async fetchCoverArt(
    candidate: MetadataCandidate,
    options?: { signal?: AbortSignal }
  ): Promise<FetchedCoverArt | null> {
    const urls: string[] = [];
    const addUrl = (url: string | undefined) => {
      if (url && !urls.includes(url)) {
        urls.push(url);
      }
    };

    if (candidate.releaseMbid) {
      addUrl(`${COVER_ART_ARCHIVE_BASE}/release/${candidate.releaseMbid}/front-500`);
    }
    if (candidate.releaseGroupMbid) {
      addUrl(
        `${COVER_ART_ARCHIVE_BASE}/release-group/${candidate.releaseGroupMbid}/front-500`
      );
    }
    addUrl(candidate.coverArtUrl);
    for (const fallback of candidate.fallbackCoverArtUrls ?? []) {
      addUrl(fallback);
    }

    for (const url of urls) {
      if (options?.signal?.aborted) {
        throw createAbortError();
      }
      const art = await this.tryFetchImage(url, options?.signal);
      if (art) {
        return art;
      }
    }

    this.log("CoverArt", "No cover art available across candidate releases", {
      recordingMbid: candidate.recordingMbid,
      triedUrls: urls.length,
    });
    return null;
  }
}
