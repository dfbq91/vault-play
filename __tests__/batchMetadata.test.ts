import {
  buildMetadataLookupQuery,
  cleanFilenameForLookup,
  cleanReturnedSongTitle,
  CompositeMetadataLookupClient,
  formatBatchMetadataToast,
  formatRenamedFilename,
  hasMalformedAccents,
  hasManualOverrides,
  isLookupQueryViable,
  ITunesMetadataClient,
  MusicBrainzClient,
  normalizeAllCapsMetadata,
  resolveCollisionFreeFilename,
  runBatchMetadataUpdate,
  sanitizeFilenameSegment,
  scoreAndSelectCandidate,
  scoreAndSelectITunesCandidate,
  VAULTPLAY_USER_AGENT,
  type ITunesTrackRaw,
  type MetadataLookupClient,
  type MusicBrainzRecordingRaw,
} from "../src/metadata";
import type { VaultPlayMediaBridge } from "../src/native/vaultPlayMedia";
import { computeIncrementalDiff } from "../src/scanner/incrementalDiff";
import {
  getAlbums,
  getArtists,
  getGenres,
  getIndexedSongSnapshots,
  getSongById,
  upsertFolders,
  upsertSongs,
} from "../src/storage/libraryRepo";
import { searchLibrary } from "../src/storage/searchRepo";
import type { MetadataCandidate, Song } from "../src/types/domain";
import { createRealSqliteDb } from "./helpers/nodeSqliteExecutor";

function makeSong(overrides: Partial<Song> = {}): Song {
  return {
    id: "ms:101",
    title: "01_pedro_navaja_[320kbps]",
    artist: "Unknown Artist",
    album: "Salsa",
    albumId: "album:salsa::unknown artist",
    artistId: "artist:unknown artist",
    genre: "Unknown Genre",
    durationMs: 441_000,
    codec: "MP3",
    fileSizeBytes: 5_200_000,
    dateAdded: 1_700_000_000_000,
    filePath: "/Music/Salsa/01_pedro_navaja_[320kbps].mp3",
    uri: "content://media/external/audio/media/101",
    sourceType: "mediastore",
    folderId: "folder:/music/salsa",
    ...overrides,
  };
}

describe("FR-8 filename sanitization & collision safety", () => {
  it("sanitizes Android-illegal characters, collapses spaces, trims trailing dots, and preserves extension", () => {
    expect(sanitizeFilenameSegment('AC/DC: Back*In?Black..."Live"<>|...', "Unknown")).toBe(
      "AC DC Back In Black... Live"
    );
    expect(
      formatRenamedFilename("Pedro Navaja?", "Willie Colón / Rubén Blades.", "track_01.FLAC")
    ).toBe("Pedro Navaja - Willie Colón Rubén Blades.FLAC");
    expect(formatRenamedFilename("   ", "///", "raw.mp3")).toBe(
      "Unknown Song - Unknown Artist.mp3"
    );
  });

  it("prevents collisions case-insensitively with numeric suffixes while allowing self-rename", () => {
    const existing = new Set([
      "Pedro Navaja - Rubén Blades.mp3",
      "pedro navaja - rubén blades (2).mp3",
      "Other.mp3",
    ]);

    // Different file colliding with existing + (2) -> gets (3)
    expect(
      resolveCollisionFreeFilename(
        "Pedro Navaja - Rubén Blades.mp3",
        existing,
        "track_04.mp3"
      )
    ).toBe("Pedro Navaja - Rubén Blades (3).mp3");

    // Same file keeping its own name -> no suffix appended
    expect(
      resolveCollisionFreeFilename(
        "Pedro Navaja - Rubén Blades.mp3",
        existing,
        "pedro navaja - rubén blades.mp3"
      )
    ).toBe("Pedro Navaja - Rubén Blades.mp3");
  });
});

describe("FR-8 query normalization & duration-aware candidate scoring", () => {
  it("strips leading track numbers, underscores, extensions, and noise tokens from filenames", () => {
    expect(
      cleanFilenameForLookup("01 - Willie Colon - Pedro Navaja (Official Audio) [320kbps].mp3")
    ).toEqual({
      artist: "Willie Colon",
      title: "Pedro Navaja",
    });

    expect(cleanFilenameForLookup("1_so_what_[FLAC]_(Remastered 2020).flac")).toEqual({
      title: "so what",
    });

    // Bilingual & compound noise brackets (e.g. YouTube/Spanish downloads)
    expect(
      cleanFilenameForLookup("Celia Cruz - Quimbara (Lyrics-Letras).m4a")
    ).toEqual({
      artist: "Celia Cruz",
      title: "Quimbara",
    });
    expect(
      cleanFilenameForLookup("Willie Colon - Idilio (Video Oficial | 4K) (Con Letra).mp3")
    ).toEqual({
      artist: "Willie Colon",
      title: "Idilio",
    });
    expect(
      cleanFilenameForLookup("Artist - Song (Sub Español) [Official Audio - 320kbps].m4a")
    ).toEqual({
      artist: "Artist",
      title: "Song",
    });
    // Preserves legitimate subtitles like (Remix)
    expect(
      cleanFilenameForLookup("Daft Punk - One More Time (Remix).mp3")
    ).toEqual({
      artist: "Daft Punk",
      title: "One More Time (Remix)",
    });
  });

  it("handles Title - Artist filenames when artist metadata exists and prepares swapped fallback when untagged", () => {
    // Already-renamed VaultPlay file "Title - Artist.m4a" with artist tag present
    const renamedSong = makeSong({
      title: "Quimbara - Celia Cruz",
      artist: "Celia Cruz",
      filePath: "/Music/Quimbara - Celia Cruz.m4a",
    });
    const qRenamed = buildMetadataLookupQuery(renamedSong);
    expect(qRenamed.title).toBe("Quimbara");
    expect(qRenamed.artist).toBe("Celia Cruz");
    expect(qRenamed.luceneQuery).toBe(
      'recording:"Quimbara" AND artist:"Celia Cruz"'
    );

    // Untagged file "Quimbara - Celia Cruz.m4a" prepares swapped fallback query
    const untaggedReversed = makeSong({
      title: "Quimbara - Celia Cruz",
      artist: "Unknown Artist",
      filePath: "/Music/Quimbara - Celia Cruz.m4a",
    });
    const qUntagged = buildMetadataLookupQuery(untaggedReversed);
    expect(qUntagged.swappedLuceneQuery).toBe(
      'recording:"Quimbara" AND artist:"Celia Cruz"'
    );
  });

  it("extracts real artist & title from YouTube 3-part filenames, VEVO/channel tags, and Spanish 'por' patterns", () => {
    // ms:42: YouTube uploader "ABKCOVEVO" in artist tag + 3-part filename
    const stonesSong = makeSong({
      title: "Paint It, Black",
      artist: "ABKCOVEVO",
      filePath:
        "/Music/The Rolling Stones - Paint It, Black (Official Lyric Video) - ABKCOVEVO.m4a",
    });
    const qStones = buildMetadataLookupQuery(stonesSong);
    expect(qStones.title).toBe("Paint It, Black");
    expect(qStones.artist).toBe("The Rolling Stones");
    expect(qStones.luceneQuery).toBe(
      'recording:"Paint It, Black" AND artist:"The Rolling Stones"'
    );

    // ms:40: Duplicate trailing artist/channel in 3-part filename
    const maidenSong = makeSong({
      title: "Iron Maiden - 2 Minutes To Midnight (Official Video) - Iron Maiden",
      artist: "Iron Maiden",
      filePath:
        "/Music/Iron Maiden - 2 Minutes To Midnight (Official Video) - Iron Maiden.m4a",
    });
    const qMaiden = buildMetadataLookupQuery(maidenSong);
    expect(qMaiden.title).toBe("2 Minutes To Midnight");
    expect(qMaiden.artist).toBe("Iron Maiden");

    // ms:38: Spanish "Title por Artist con Featured - UploaderChannel"
    const salsaSong = makeSong({
      title: "IGUALITA QUE TU por MONTE ADENTRO con MIGUEL QUINTANA - Salsa Premium",
      artist: "Salsa Premium",
      filePath:
        "/Music/IGUALITA QUE TU por MONTE ADENTRO con MIGUEL QUINTANA - Salsa Premium.m4a",
    });
    const qSalsa = buildMetadataLookupQuery(salsaSong);
    expect(qSalsa.title).toBe("IGUALITA QUE TU");
    expect(qSalsa.artist).toBe("MONTE ADENTRO");
    expect(qSalsa.fallbackLuceneQuery).not.toContain(" por ");
    expect(qSalsa.fallbackLuceneQuery).not.toContain(" con ");
  });

  it("handles punctuation-only filenames, dots in titles, '+' separators, YouTube IDs, @handles, Spanish defaults, and swapped track-numbered tags", () => {
    // ms:95: punctuation-only filename must be non-viable
    const qJunk = buildMetadataLookupQuery(
      makeSong({ title: "-_", artist: "Unknown Artist", filePath: "/Music/-_.m4a" })
    );
    expect(isLookupQueryViable(qJunk)).toBe(false);

    // ms:83: dot inside title must NOT truncate "VAMONOS PAL MONTE"
    const qPalmieri = cleanFilenameForLookup(
      "Charlie Palmieri _ Eddie _ . VAMONOS PAL MONTE (Son Montuno).m4a"
    );
    expect(qPalmieri.title).toContain("VAMONOS PAL MONTE");

    // ms:87: "+" word separators
    const qPlus = cleanFilenameForLookup(
      "PREPARA+TU+PALO+-+CLAUDIA+SALOMONE+_+LOS+MATAMOROS.m4a"
    );
    expect(qPlus.artist).toBe("PREPARA TU PALO");
    expect(qPlus.title).toBe("CLAUDIA SALOMONE LOS MATAMOROS");

    // ms:106: trailing 11-char YouTube video ID stripped
    const qYtId = cleanFilenameForLookup(
      "Grupo Socavon - Quitate De Mi Escalera (Letra)-BOKacydVgYo.m4a"
    );
    expect(qYtId.artist).toBe("Grupo Socavon");
    expect(qYtId.title).toBe("Quitate De Mi Escalera");

    // ms:99: @handle collaboration filename
    const qHandles = cleanFilenameForLookup(
      "El Embustero Remix - @yeisonmajeofficial - @CiroQuiñonezOficial - @YeisonJimenez - @LuisAlfonso.m4a"
    );
    expect(qHandles.title).toBe("El Embustero Remix");
    expect(qHandles.artist).toBe("Ciro Quiñonez");

    // ms:78: Spanish "Desconocido" ignored as default artist
    const qDesconocido = buildMetadataLookupQuery(
      makeSong({
        title: "EL HOMBRE INCREIBLE - MARVIN SANTIAGO",
        artist: "Desconocido",
        filePath: "/Music/292-EL HOMBRE INCREIBLE - MARVIN SANTIAGO.m4a",
      })
    );
    expect(qDesconocido.artist).not.toBe("Desconocido");
    expect(qDesconocido.luceneQuery).not.toContain("Desconocido");

    // ms:79: Spanish "Álbum desconocido (...)" ignored + repeated dots split
    const qVida = buildMetadataLookupQuery(
      makeSong({
        title: "vida vencida........gran combo",
        artist: "Unknown Artist",
        album: "Álbum desconocido (21/07/2012 05:49:50 p.m.)",
        filePath: "/Music/416-VIDA VENCIDA-GRAN COMBO.m4a",
      })
    );
    expect(qVida.album).toBeUndefined();
    expect(qVida.luceneQuery).not.toContain("Álbum desconocido");

    // ms:77: numeric artist tag "007" ignored
    const qNumericArtist = buildMetadataLookupQuery(
      makeSong({
        title: "Orq. Zodiac - Panteon de Amor",
        artist: "007",
        filePath: "/Music/217-PANTEON DE AMOR-ORQ ZODIAC.m4a",
      })
    );
    expect(qNumericArtist.artist).toBe("Orq. Zodiac");
    expect(qNumericArtist.title).toBe("Panteon de Amor");

    // ms:75: swapped track-numbered artist tag ("072 Tiroteo")
    const qSwappedTags = buildMetadataLookupQuery(
      makeSong({
        title: "The New Swing Sextet",
        artist: "072 Tiroteo",
        filePath: "/Music/022-TIROTEO-THE NEW SWING SEXTET.m4a",
      })
    );
    expect(qSwappedTags.title).toBe("Tiroteo");
    expect(qSwappedTags.artist).toBe("The New Swing Sextet");

    // ms:89: personal YouTube uploader channel in 3rd segment + "__ Letra"
    const qSoy = buildMetadataLookupQuery(
      makeSong({
        title: "Soy - Hansel y Raul // Letra",
        artist: "Andrea López",
        filePath: "/Music/Soy - Hansel y Raul __ Letra - Andrea López.m4a",
      })
    );
    expect(qSoy.luceneQuery).not.toContain("Andrea López");
    expect(qSoy.luceneQuery).not.toContain("Letra");

    // ms:40: bare song-title number ("2 Minutes to Midnight") must NOT be stripped as track number
    const qTwoMinutes = buildMetadataLookupQuery(
      makeSong({
        title: "2 Minutes to Midnight",
        artist: "Iron Maiden",
        filePath: "/Music/2 Minutes to Midnight - Iron Maiden.m4a",
      })
    );
    expect(qTwoMinutes.title).toBe("2 Minutes to Midnight");
    expect(qTwoMinutes.artist).toBe("Iron Maiden");
  });

  it("builds MusicBrainz Lucene queries from non-default tags or cleaned filenames", () => {
    const rawSong = makeSong({
      title: "04_Willie_Colon_-_Plastico_(Official_Audio)",
      artist: "Unknown Artist",
      filePath: "/Music/Salsa/04_Willie_Colon_-_Plastico_(Official_Audio).mp3",
    });
    const q1 = buildMetadataLookupQuery(rawSong);
    expect(q1.title).toBe("Plastico");
    expect(q1.artist).toBe("Willie Colon");
    expect(q1.luceneQuery).toContain('recording:"Plastico"');
    expect(q1.luceneQuery).toContain('artist:"Willie Colon"');

    const taggedSong = makeSong({
      title: "So What",
      artist: "Miles Davis",
      album: "Kind of Blue",
    });
    const q2 = buildMetadataLookupQuery(taggedSong);
    expect(q2.title).toBe("So What");
    expect(q2.artist).toBe("Miles Davis");
    expect(q2.album).toBe("Kind of Blue");
  });

  it("validates MusicBrainz candidates against durationMs tolerance and picks best official album", () => {
    const recordings: MusicBrainzRecordingRaw[] = [
      {
        id: "rec-wrong-live",
        score: 92,
        title: "So What",
        length: 900_000, // 15 min live version vs 9:22 local file
        "artist-credit": [{ name: "Miles Davis" }],
        releases: [
          {
            id: "rel-bootleg",
            title: "Live Bootleg",
            status: "Bootleg",
            "release-group": { id: "rg-1", "primary-type": "Album", "secondary-types": ["Live"] },
          },
        ],
      },
      {
        id: "rec-studio",
        score: 88,
        title: "So What",
        length: 562_000, // within 2s of 560_000
        "artist-credit": [{ name: "Miles Davis" }],
        tags: [{ name: "modal jazz", count: 5 }, { name: "jazz", count: 14 }],
        releases: [
          {
            id: "rel-comp",
            title: "Best of Jazz",
            status: "Official",
            "release-group": {
              id: "rg-comp",
              "primary-type": "Album",
              "secondary-types": ["Compilation"],
            },
          },
          {
            id: "rel-kob",
            title: "Kind of Blue",
            status: "Official",
            "release-group": { id: "rg-kob", "primary-type": "Album" },
            media: [{ track: [{ position: 1 }] }],
          },
        ],
      },
    ];

    const best = scoreAndSelectCandidate(recordings, {
      title: "So What",
      artist: "Miles Davis",
      durationMs: 560_000,
    });

    expect(best).not.toBeNull();
    expect(best?.recordingMbid).toBe("rec-studio");
    expect(best?.album).toBe("Kind of Blue");
    expect(best?.genre).toBe("Jazz");
    expect(best?.trackNumber).toBe(1);
    expect(best?.coverArtUrl).toBe(
      "https://coverartarchive.org/release/rel-kob/front-500"
    );

    // Low-confidence noisy match returns null (unmatched)
    const unmatched = scoreAndSelectCandidate(
      [
        {
          id: "rec-low",
          score: 40,
          title: "Random Song",
          length: 120_000,
          "artist-credit": [{ name: "Someone" }],
        },
      ],
      { title: "Totally Different", durationMs: 400_000 }
    );
    expect(unmatched).toBeNull();
  });

  it("prefers official studio album with duration over missing-duration live album", () => {
    const recordings: MusicBrainzRecordingRaw[] = [
      {
        id: "rec-live-no-len",
        score: 100,
        title: "Quimbara",
        "artist-credit": [{ name: "Celia Cruz" }],
        releases: [
          {
            id: "rel-live",
            title: "Su música por el mundo en vivo",
            status: "Official",
            "release-group": { id: "rg-live", "primary-type": "Album" },
          },
        ],
      },
      {
        id: "rec-studio",
        score: 100,
        title: "Quimbara",
        length: 292_000,
        "artist-credit": [{ name: "Celia Cruz" }],
        releases: [
          {
            id: "rel-studio",
            title: "Celia & Johnny",
            status: "Official",
            "release-group": { id: "rg-studio", "primary-type": "Album" },
          },
        ],
      },
    ];

    const best = scoreAndSelectCandidate(recordings, {
      title: "Quimbara",
      artist: "Celia Cruz",
      durationMs: 319_670,
    });

    expect(best?.recordingMbid).toBe("rec-studio");
    expect(best?.album).toBe("Celia & Johnny");
  });

  it("rejects false matches with unrelated title/artist even when MusicBrainz score and duration look high", () => {
    // Exact ms:38 failure case: stopword "con" + generic word "Salsa" returned "Anarco Salsa - Niños Con Bombas"
    const bogus = scoreAndSelectCandidate(
      [
        {
          id: "rec-bogus",
          score: 85,
          title: "Anarco Salsa",
          length: 250_000,
          "artist-credit": [{ name: "Niños Con Bombas" }],
          releases: [
            {
              id: "rel-bogus",
              title: "De tiempo en el momento de la explosión",
              status: "Official",
              "release-group": { id: "rg-bogus", "primary-type": "Album" },
            },
          ],
        },
      ],
      {
        title: "Salsa Premium",
        artist: "IGUALITA QUE TU por MONTE ADENTRO con MIGUEL QUINTANA",
        durationMs: 256_000,
      }
    );

    expect(bogus).toBeNull();
  });

  it("prefers canonical multi-release studio albums over obscure 1-release or tour ('Gira') releases", () => {
    // ms:40: Powerslave (10 releases) beats Behind the Iron Curtain (1 release)
    const maidenBest = scoreAndSelectCandidate(
      [
        {
          id: "rec-obscure",
          score: 100,
          title: "2 Minutes to Midnight",
          length: 370_000,
          "artist-credit": [{ name: "Iron Maiden" }],
          releases: [
            {
              id: "rel-vhs",
              title: "Behind the Iron Curtain",
              status: "Official",
              "release-group": { id: "rg-vhs", "primary-type": "Album" },
            },
          ],
        },
        {
          id: "rec-powerslave",
          score: 100,
          title: "2 Minutes to Midnight",
          length: 369_500,
          "artist-credit": [{ name: "Iron Maiden" }],
          releases: Array.from({ length: 10 }, (_, idx) => ({
            id: `rel-ps-${idx}`,
            title: "Powerslave",
            status: "Official",
            "release-group": { id: "rg-ps", "primary-type": "Album" },
          })),
        },
      ],
      {
        title: "2 Minutes To Midnight",
        artist: "Iron Maiden",
        durationMs: 369_920,
      }
    );
    expect(maidenBest?.recordingMbid).toBe("rec-powerslave");
    expect(maidenBest?.album).toBe("Powerslave");

    // ms:37: Canción Animal (studio, 10 releases) beats Gira me verás volver (tour, 2 releases)
    const sodaBest = scoreAndSelectCandidate(
      [
        {
          id: "rec-gira",
          score: 100,
          title: "De música ligera",
          length: 221_826,
          "artist-credit": [{ name: "Soda Stereo" }],
          releases: [
            {
              id: "rel-gira-1",
              title: "Gira me verás volver",
              status: "Official",
              "release-group": { id: "rg-gira", "primary-type": "Album" },
            },
            {
              id: "rel-gira-2",
              title: "Gira me verás volver",
              status: "Official",
              "release-group": { id: "rg-gira", "primary-type": "Album" },
            },
          ],
        },
        {
          id: "rec-cancion",
          score: 100,
          title: "De música ligera",
          length: 212_000,
          "artist-credit": [{ name: "Soda Stereo" }],
          releases: Array.from({ length: 10 }, (_, idx) => ({
            id: `rel-ca-${idx}`,
            title: "Canción Animal",
            status: "Official",
            "release-group": { id: "rg-ca", "primary-type": "Album" },
          })),
        },
      ],
      {
        title: "De Musica Ligera",
        artist: "Soda Stereo",
        durationMs: 241_372,
      }
    );
    expect(sodaBest?.recordingMbid).toBe("rec-cancion");
    expect(sodaBest?.album).toBe("Canción Animal");

    // ms:81: artist appearing in untagged filename ("Angel Canales") beats unrelated "Refugio Siete"
    const canalesBest = scoreAndSelectCandidate(
      [
        {
          id: "rec-canales",
          score: 100,
          title: "Lejos de ti (Puerto Rico)",
          length: 501_933,
          "artist-credit": [{ name: "Ángel Canales" }],
          releases: [
            {
              id: "rel-sabor-1",
              title: "Sabor",
              status: "Official",
              "release-group": { id: "rg-sabor", "primary-type": "Album" },
            },
            {
              id: "rel-sabor-2",
              title: "Sabor",
              status: "Official",
              "release-group": { id: "rg-sabor", "primary-type": "Album" },
            },
            {
              id: "rel-sabor-3",
              title: "Sabor",
              status: "Official",
              "release-group": { id: "rg-sabor", "primary-type": "Album" },
            },
          ],
        },
        {
          id: "rec-refugio",
          score: 79,
          title: "No dejaré de amarte",
          length: 264_626,
          "artist-credit": [{ name: "Refugio Siete" }],
          releases: [
            {
              id: "rel-refugio",
              title: "Refugio Siete",
              status: "Official",
              "release-group": { id: "rg-refugio", "primary-type": "Album" },
            },
          ],
        },
      ],
      {
        title: "Angel Canales Lejos De Ti (Puerto Rico No Dejare de Amarte",
        durationMs: 251_798,
      }
    );
    expect(canalesBest?.recordingMbid).toBe("rec-canales");
    expect(canalesBest?.artist).toBe("Ángel Canales");
  });
});

describe("FR-8 MusicBrainzClient pacing, backoff, User-Agent, and Cover Art Archive fallback", () => {
  it("enforces <= 1 req per 1.1s pacing, User-Agent header, and exponential backoff on 429/503", async () => {
    let clock = 10_000;
    const sleeps: number[] = [];
    const seenUserAgents: string[] = [];
    let callCount = 0;

    const fakeFetch = (async (_url: string, init?: RequestInit) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      seenUserAgents.push(headers["User-Agent"] ?? "");
      callCount += 1;

      // First call returns 429, second returns 503, third succeeds
      if (callCount === 1) {
        return { status: 429, ok: false, headers: { get: () => null } } as unknown as Response;
      }
      if (callCount === 2) {
        return { status: 503, ok: false, headers: { get: () => null } } as unknown as Response;
      }
      return {
        status: 200,
        ok: true,
        headers: { get: () => "application/json" },
        json: async () => ({
          recordings: [
            {
              id: "rec-1",
              score: 96,
              title: "Pedro Navaja",
              length: 441_000,
              "artist-credit": [{ name: "Rubén Blades" }],
              releases: [{ id: "rel-siembra", title: "Siembra", status: "Official" }],
              tags: [{ name: "salsa", count: 10 }],
            },
          ],
        }),
      } as unknown as Response;
    }) as typeof fetch;

    const client = new MusicBrainzClient({
      fetchImpl: fakeFetch,
      now: () => clock,
      sleep: async (ms) => {
        sleeps.push(ms);
        clock += ms;
      },
      minIntervalMs: 1100,
      initialBackoffMs: 1500,
      maxRetries: 3,
    });

    const song = makeSong();
    const match1 = await client.lookupRecording(song);
    expect(match1?.title).toBe("Pedro Navaja");
    // Backoffs: 1500ms after 429, 3000ms after 503 (since backoff > 1100ms, pacing sees elapsed >= 1100)
    expect(sleeps).toEqual([1500, 3000]);

    // Immediate second request with zero clock advance must sleep 1100ms for rate-limit compliance
    sleeps.length = 0;
    const match2 = await client.lookupRecording(song);
    expect(match2?.title).toBe("Pedro Navaja");
    expect(sleeps).toEqual([1100]);

    expect(seenUserAgents.every((ua) => ua === VAULTPLAY_USER_AGENT)).toBe(true);
  });

  it("fetches Cover Art Archive front-500 with release-group fallback and graceful null on 404", async () => {
    const requestedUrls: string[] = [];
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]).buffer;

    const fakeFetch = (async (url: string) => {
      requestedUrls.push(url);
      if (url.includes("/release/rel-missing/")) {
        return { status: 404, ok: false, headers: { get: () => null } } as unknown as Response;
      }
      if (url.includes("/release-group/rg-ok/")) {
        return {
          status: 200,
          ok: true,
          headers: { get: () => "image/png" },
          arrayBuffer: async () => pngBytes,
        } as unknown as Response;
      }
      return { status: 404, ok: false, headers: { get: () => null } } as unknown as Response;
    }) as typeof fetch;

    const client = new MusicBrainzClient({ fetchImpl: fakeFetch });

    const fallbackArt = await client.fetchCoverArt({
      recordingMbid: "r1",
      releaseMbid: "rel-missing",
      releaseGroupMbid: "rg-ok",
      title: "Song",
      artist: "Artist",
      confidence: 95,
    });
    expect(fallbackArt).not.toBeNull();
    expect(fallbackArt?.mimeType).toBe("image/png");
    expect(fallbackArt?.base64.length).toBeGreaterThan(0);
    expect(requestedUrls).toEqual([
      "https://coverartarchive.org/release/rel-missing/front-500",
      "https://coverartarchive.org/release-group/rg-ok/front-500",
    ]);

    // Total miss returns null gracefully (never throws)
    const noArt = await client.fetchCoverArt({
      recordingMbid: "r2",
      releaseMbid: "rel-404",
      title: "Song",
      artist: "Artist",
      confidence: 90,
    });
    expect(noArt).toBeNull();
  });

  it("falls back to artist genre lookup when recording lacks tags and tries secondary release covers", async () => {
    let clock = 50_000;
    const jpgBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]).buffer;

    const fakeFetch = (async (url: string) => {
      if (url.includes("/ws/2/recording")) {
        return {
          status: 200,
          ok: true,
          headers: { get: () => "application/json" },
          json: async () => ({
            recordings: [
              {
                id: "rec-canto",
                score: 100,
                title: "Canto al amor",
                length: 397_080,
                "artist-credit": [
                  {
                    name: "Sonora Ponceña",
                    artist: { id: "art-sonora", name: "Sonora Ponceña" },
                  },
                ],
                releases: [
                  {
                    id: "rel-no-cover",
                    title: "Energized",
                    status: "Official",
                    "release-group": { id: "rg-no-cover", "primary-type": "Album" },
                  },
                  {
                    id: "rel-has-cover",
                    title: "30th Anniversary, Volume 1",
                    status: "Official",
                    "release-group": { id: "rg-has-cover", "primary-type": "Album" },
                  },
                ],
              },
            ],
          }),
        } as unknown as Response;
      }
      if (url.includes("/ws/2/artist/art-sonora")) {
        return {
          status: 200,
          ok: true,
          headers: { get: () => "application/json" },
          json: async () => ({
            id: "art-sonora",
            name: "Sonora Ponceña",
            genres: [{ name: "salsa", count: 5 }],
          }),
        } as unknown as Response;
      }
      if (url.includes("/release/rel-has-cover/front-500")) {
        return {
          status: 200,
          ok: true,
          headers: { get: () => "image/jpeg" },
          arrayBuffer: async () => jpgBytes,
        } as unknown as Response;
      }
      return { status: 404, ok: false, headers: { get: () => null } } as unknown as Response;
    }) as typeof fetch;

    const client = new MusicBrainzClient({
      fetchImpl: fakeFetch,
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
      enableLogs: false,
    });

    const candidate = await client.lookupRecording(
      makeSong({ title: "Canto Al Amor", durationMs: 397_000 })
    );
    expect(candidate?.genre).toBe("Salsa");
    expect(candidate?.artistMbid).toBe("art-sonora");

    const cover = await client.fetchCoverArt(candidate!);
    expect(cover).not.toBeNull();
    expect(cover?.mimeType).toBe("image/jpeg");
  });

  it("prefers release-group genre over artist fallback, enforces exponential backoff floor over short Retry-After, and supports swapped Title - Artist lookup", async () => {
    let clock = 80_000;
    const sleeps: number[] = [];
    const requestedUrls: string[] = [];
    let searchCalls = 0;

    const fakeFetch = (async (url: string) => {
      requestedUrls.push(url);
      if (url.includes("/ws/2/recording")) {
        searchCalls += 1;
        // Simulate short Retry-After: 1 on first call
        if (searchCalls === 1) {
          return {
            status: 503,
            ok: false,
            headers: { get: (h: string) => (h === "Retry-After" ? "1" : null) },
          } as unknown as Response;
        }
        // Only match the swapped query where recording:"Quimbara" AND artist:"Celia Cruz"
        if (url.includes(encodeURIComponent('recording:"Quimbara" AND artist:"Celia Cruz"'))) {
          return {
            status: 200,
            ok: true,
            headers: { get: () => "application/json" },
            json: async () => ({
              recordings: [
                {
                  id: "rec-quimbara",
                  score: 100,
                  title: "Quimbara",
                  length: 292_000,
                  "artist-credit": [
                    {
                      name: "Celia Cruz",
                      artist: { id: "art-celia", name: "Celia Cruz" },
                    },
                  ],
                  releases: [
                    {
                      id: "rel-cj",
                      title: "Celia & Johnny",
                      status: "Official",
                      "release-group": { id: "rg-cj", "primary-type": "Album" },
                    },
                  ],
                },
              ],
            }),
          } as unknown as Response;
        }
        return {
          status: 200,
          ok: true,
          headers: { get: () => "application/json" },
          json: async () => ({ recordings: [] }),
        } as unknown as Response;
      }
      if (url.includes("/ws/2/release-group/rg-cj")) {
        return {
          status: 200,
          ok: true,
          headers: { get: () => "application/json" },
          json: async () => ({
            id: "rg-cj",
            title: "Celia & Johnny",
            genres: [{ name: "salsa", count: 6 }],
          }),
        } as unknown as Response;
      }
      return { status: 404, ok: false, headers: { get: () => null } } as unknown as Response;
    }) as typeof fetch;

    const client = new MusicBrainzClient({
      fetchImpl: fakeFetch,
      now: () => clock,
      sleep: async (ms) => {
        sleeps.push(ms);
        clock += ms;
      },
      minIntervalMs: 1100,
      initialBackoffMs: 1500,
      enableLogs: false,
    });

    const candidate = await client.lookupRecording(
      makeSong({
        title: "Quimbara - Celia Cruz",
        artist: "Unknown Artist",
        filePath: "/Music/Quimbara - Celia Cruz.m4a",
        durationMs: 295_000,
      })
    );

    expect(candidate?.title).toBe("Quimbara");
    expect(candidate?.artist).toBe("Celia Cruz");
    expect(candidate?.album).toBe("Celia & Johnny");
    expect(candidate?.genre).toBe("Salsa");
    // First backoff must respect exponential floor (1500ms) instead of Retry-After: 1 (1000ms)
    expect(sleeps[0]).toBe(1500);
    // Search uses limit=15
    expect(requestedUrls[0]).toContain("&limit=15");
    // Release-group resolved genre so artist endpoint was not even needed
    expect(requestedUrls.some((u) => u.includes("/ws/2/artist/"))).toBe(false);
  });

  it("breaks tied count-1 release-group genres using artist genre counts and recovers from 4 consecutive 503s", async () => {
    let clock = 90_000;
    const sleeps: number[] = [];
    let recordingAttempts = 0;

    const fakeFetch = (async (url: string) => {
      if (url.includes("/ws/2/recording")) {
        recordingAttempts += 1;
        if (recordingAttempts <= 4) {
          return {
            status: 503,
            ok: false,
            headers: { get: () => null },
          } as unknown as Response;
        }
        return {
          status: 200,
          ok: true,
          headers: { get: () => "application/json" },
          json: async () => ({
            recordings: [
              {
                id: "rec-mi-desengano",
                score: 95,
                title: "Mi desengaño",
                length: 360_000,
                "artist-credit": [
                  {
                    name: "Roberto Roena y su Apollo Sound",
                    artist: { id: "art-roena", name: "Roberto Roena" },
                  },
                ],
                releases: [
                  {
                    id: "rel-lucky7",
                    title: "Lucky 7",
                    status: "Official",
                    "release-group": { id: "rg-lucky7", "primary-type": "Album" },
                  },
                ],
              },
            ],
          }),
        } as unknown as Response;
      }
      if (url.includes("/ws/2/release-group/rg-lucky7")) {
        return {
          status: 200,
          ok: true,
          headers: { get: () => "application/json" },
          json: async () => ({
            id: "rg-lucky7",
            title: "Lucky 7",
            genres: [
              { name: "bolero", count: 1 },
              { name: "bomba", count: 1 },
              { name: "guaguancó", count: 1 },
              { name: "latin", count: 1 },
              { name: "merengue", count: 1 },
              { name: "salsa", count: 1 },
            ],
          }),
        } as unknown as Response;
      }
      if (url.includes("/ws/2/artist/art-roena")) {
        return {
          status: 200,
          ok: true,
          headers: { get: () => "application/json" },
          json: async () => ({
            id: "art-roena",
            name: "Roberto Roena y su Apollo Sound",
            genres: [
              { name: "latin", count: 2 },
              { name: "salsa", count: 5 },
            ],
          }),
        } as unknown as Response;
      }
      return { status: 404, ok: false, headers: { get: () => null } } as unknown as Response;
    }) as typeof fetch;

    const client = new MusicBrainzClient({
      fetchImpl: fakeFetch,
      now: () => clock,
      sleep: async (ms) => {
        sleeps.push(ms);
        clock += ms;
      },
      enableLogs: false,
    });

    const candidate = await client.lookupRecording(
      makeSong({
        title: "Mi Desengaño",
        artist: "Roberto Roena",
        filePath: "/Music/Roberto Roena - Mi Desengaño (Letra Oficial).mp3",
        durationMs: 363_024,
      })
    );

    expect(candidate?.album).toBe("Lucky 7");
    // Artist tie-breaker picks Salsa instead of alphabetical Bolero
    expect(candidate?.genre).toBe("Salsa");
    // Recovered across 4 consecutive 503s with capped backoff (1500, 3000, 6000, 8000)
    expect(sleeps.slice(0, 4)).toEqual([1500, 3000, 6000, 8000]);
  });

  it("resolves songs via iTunes Search API with 600x600 cover, studio album preference, swapped Title - Artist scoring, and MusicBrainz fallback", async () => {
    const itunesTracks: ITunesTrackRaw[] = [
      {
        wrapperType: "track",
        kind: "song",
        trackId: 111,
        artistId: 10,
        collectionId: 200,
        trackName: "El Menú (Karaoke Version)",
        artistName: "Karaoke Band",
        collectionName: "Karaoke Hits",
        primaryGenreName: "Salsa",
        trackNumber: 1,
        trackTimeMillis: 254_000,
        artworkUrl100: "https://example.com/karaoke/100x100bb.jpg",
        releaseDate: "2020-01-01T00:00:00Z",
      },
      {
        wrapperType: "track",
        kind: "song",
        trackId: 222,
        artistId: 20,
        collectionId: 201,
        trackName: "El Menú",
        artistName: "El Gran Combo de Puerto Rico",
        collectionName: "Grandes Éxitos de Oro",
        primaryGenreName: "Salsa y tropical",
        trackNumber: 8,
        trackTimeMillis: 254_600,
        artworkUrl100: "https://example.com/comp/100x100bb.jpg",
        releaseDate: "2010-01-01T00:00:00Z",
      },
      {
        wrapperType: "track",
        kind: "song",
        trackId: 333,
        artistId: 20,
        collectionId: 202,
        trackName: "El Menú",
        artistName: "El Gran Combo de Puerto Rico",
        collectionName: "Happy Days",
        primaryGenreName: "Salsa y tropical",
        trackNumber: 2,
        trackTimeMillis: 254_500,
        artworkUrl100: "https://example.com/happy/100x100bb.jpg",
        releaseDate: "1981-01-01T00:00:00Z",
      },
    ];

    // Direct scorer test: picks original studio album "Happy Days" over compilation & karaoke
    const direct = scoreAndSelectITunesCandidate(itunesTracks, {
      title: "el menu",
      artist: "el gran combo",
      durationMs: 254_677,
    });
    expect(direct?.album).toBe("Happy Days");
    expect(direct?.genre).toBe("Salsa y tropical");
    expect(direct?.coverArtUrl).toBe("https://example.com/happy/600x600bb.jpg");

    // End-to-end CompositeMetadataLookupClient test:
    // 1. Swapped "Title - Artist" filename resolves in 1 iTunes call (0 MusicBrainz calls)
    // 2. Non-viable "-_.m4a" skips with 0 network calls
    // 3. When iTunes returns 0 results, falls back to MusicBrainz
    let itunesCalls = 0;
    let mbCalls = 0;

    const itunesClient = new ITunesMetadataClient({
      minIntervalMs: 0,
      enableLogs: false,
      fetchImpl: (async (url: string) => {
        itunesCalls += 1;
        if (url.toLowerCase().includes("menu")) {
          return {
            status: 200,
            ok: true,
            headers: { get: () => "application/json" },
            json: async () => ({ resultCount: itunesTracks.length, results: itunesTracks }),
          } as unknown as Response;
        }
        return {
          status: 200,
          ok: true,
          headers: { get: () => "application/json" },
          json: async () => ({ resultCount: 0, results: [] }),
        } as unknown as Response;
      }) as typeof fetch,
    });

    const fallbackMock: MetadataLookupClient = {
      lookupRecording: jest.fn(async () => {
        mbCalls += 1;
        return {
          recordingMbid: "mb-fallback-1",
          title: "Rare Song",
          artist: "Rare Artist",
          album: "Rare Album",
          genre: "Salsa",
          confidence: 90,
        };
      }),
      fetchCoverArt: jest.fn(async () => null),
    };

    const composite = new CompositeMetadataLookupClient({
      primary: itunesClient,
      fallback: fallbackMock,
      enableLogs: false,
    });

    // 1. Punctuation-only filename -> 0 calls
    const junkRes = await composite.lookupRecording(
      makeSong({ title: "-_", artist: "Unknown Artist", filePath: "/Music/-_.m4a" })
    );
    expect(junkRes).toBeNull();
    expect(itunesCalls).toBe(0);
    expect(mbCalls).toBe(0);

    // 2. Swapped "el menu - el gran combo.m4a" -> matched by iTunes without calling MusicBrainz
    const menuRes = await composite.lookupRecording(
      makeSong({
        title: "el menu - el gran combo",
        artist: "Unknown Artist",
        filePath: "/Music/el menu - el gran combo.m4a",
        durationMs: 254_677,
      })
    );
    expect(menuRes?.title).toBe("El Menú");
    expect(menuRes?.album).toBe("Happy Days");
    expect(itunesCalls).toBe(1);
    expect(mbCalls).toBe(0);

    // 3. Unmatched in iTunes -> falls back to MusicBrainz
    const rareRes = await composite.lookupRecording(
      makeSong({
        title: "Rare Song",
        artist: "Rare Artist",
        filePath: "/Music/Rare Song - Rare Artist.m4a",
      })
    );
    expect(rareRes?.recordingMbid).toBe("mb-fallback-1");
    expect(mbCalls).toBe(1);
  });

  it("polishes iTunes candidates: prefers Aftermath over Singles Collection, avoids malformed accents, normalizes ALL-CAPS artists, and strips remaster suffixes", () => {
    // 1. ALL-CAPS normalization & acronym safety
    expect(
      normalizeAllCapsMetadata("JUAN CARLOS ALFONSO Y LA DAN DEN DE CUBA")
    ).toBe("Juan Carlos Alfonso y la Dan Den de Cuba");
    expect(
      normalizeAllCapsMetadata("YEISON MAJE, Ciro Quiñonez, Luis Alfonso & Yeison Jimenez")
    ).toBe("Yeison Maje, Ciro Quiñonez, Luis Alfonso & Yeison Jimenez");
    expect(normalizeAllCapsMetadata("AC/DC")).toBe("AC/DC");
    expect(normalizeAllCapsMetadata("KISS")).toBe("KISS");

    // 2. Edition suffix cleanup on returned title
    expect(
      cleanReturnedSongTitle("2 Minutes to Midnight (2015 Remaster)", "2 Minutes to Midnight")
    ).toBe("2 Minutes to Midnight");
    expect(
      cleanReturnedSongTitle("Quítate de mi Escalera (Versión Original)", "Quitate De Mi Escalera")
    ).toBe("Quítate de mi Escalera");
    expect(
      cleanReturnedSongTitle("El Embustero (Remix)", "El Embustero Remix")
    ).toBe("El Embustero (Remix)");

    // 3. Malformed accents ("Vívír" vs "Vivir")
    expect(hasMalformedAccents("Vívír Sin Ti")).toBe(true);
    expect(hasMalformedAccents("Vivir Sin Ti")).toBe(false);
    expect(hasMalformedAccents("Canción de Corazón")).toBe(false);

    const gilbertoBest = scoreAndSelectITunesCandidate(
      [
        {
          wrapperType: "track",
          kind: "song",
          trackId: 1,
          trackName: "Vívír Sin Ti",
          artistName: "Gilberto Santa Rosa",
          collectionName: "Irrepetible",
          primaryGenreName: "Música tropical",
          trackTimeMillis: 252_420,
          releaseDate: "2010-01-01T00:00:00Z",
        },
        {
          wrapperType: "track",
          kind: "song",
          trackId: 2,
          trackName: "Vivir Sin Ti",
          artistName: "Gilberto Santa Rosa",
          collectionName: "Irrepetible",
          primaryGenreName: "Música tropical",
          trackTimeMillis: 252_480,
          releaseDate: "2010-01-01T00:00:00Z",
        },
      ],
      { title: "vivir sin ti", artist: "gilberto", durationMs: 252_500 }
    );
    expect(gilbertoBest?.title).toBe("Vivir Sin Ti");

    // 4. ms:42: Aftermath (US Version) beats Singles Collection: The London Years
    const stonesBest = scoreAndSelectITunesCandidate(
      [
        {
          wrapperType: "track",
          kind: "song",
          trackId: 10,
          trackName: "Paint It Black",
          artistName: "The Rolling Stones",
          collectionName: "The Rolling Stones Singles Collection: The London Years",
          primaryGenreName: "Rock",
          trackTimeMillis: 204_000,
          releaseDate: "1989-01-01T00:00:00Z",
        },
        {
          wrapperType: "track",
          kind: "song",
          trackId: 11,
          trackName: "Paint It, Black",
          artistName: "The Rolling Stones",
          collectionName: "Aftermath (US Version)",
          primaryGenreName: "Rock",
          trackTimeMillis: 202_453,
          releaseDate: "1966-01-01T00:00:00Z",
        },
      ],
      { title: "Paint It Black", artist: "The Rolling Stones", durationMs: 226_302 }
    );
    expect(stonesBest?.album).toBe("Aftermath (US Version)");
  });
});

describe("FR-8 batch metadata execution, SQLite/FTS5 sync, offline guard, manual mode & cancellation", () => {
  function seedDb() {
    const db = createRealSqliteDb();
    upsertFolders(db, [
      {
        id: "folder:/music/salsa",
        name: "Salsa",
        displayPath: "/Music/Salsa",
      },
    ]);
    const s1 = makeSong({
      id: "ms:1",
      title: "01_pedro_navaja",
      artist: "Unknown Artist",
      album: "Salsa",
      genre: "Unknown Genre",
      filePath: "/Music/Salsa/01_pedro_navaja.mp3",
      uri: "content://media/external/audio/media/1",
    });
    const s2 = makeSong({
      id: "ms:2",
      title: "02_pedro_navaja_copy",
      artist: "Unknown Artist",
      album: "Salsa",
      genre: "Unknown Genre",
      filePath: "/Music/Salsa/02_pedro_navaja_copy.mp3",
      uri: "content://media/external/audio/media/2",
    });
    const s3 = makeSong({
      id: "saf:content://tree/doc/3",
      title: "unmatched_demo_recording",
      artist: "Unknown Artist",
      album: "Salsa",
      genre: "Unknown Genre",
      filePath: "/Music/Salsa/unmatched_demo_recording.flac",
      uri: "content://tree/doc/3",
      sourceType: "saf",
      codec: "FLAC",
    });
    upsertSongs(db, [s1, s2, s3]);
    return { db, songs: [s1, s2, s3] };
  }

  function makeMockBridge(
    overrides: Partial<
      Pick<
        VaultPlayMediaBridge,
        | "isNetworkConnected"
        | "requestMediaStoreWriteAccess"
        | "writeAudioMetadataAndRename"
        | "pruneArtworkCache"
      >
    > = {}
  ) {
    return {
      isNetworkConnected: jest.fn(async () => true),
      requestMediaStoreWriteAccess: jest.fn(async () => ({
        granted: true,
        cancelled: false,
        error: null,
      })),
      writeAudioMetadataAndRename: jest.fn(async (req) => ({
        ok: true,
        error: null,
        uri:
          req.sourceType === "saf"
            ? `content://tree/doc/renamed-${req.targetFileName}`
            : req.uri,
        displayName: req.targetFileName,
        fileSizeBytes: 5_300_000,
        modifiedAtMs: 1_750_000_000_000,
        artworkUri:
          req.coverArtBase64 || req.coverArtLocalUri
            ? "file:///cache/vaultplay-artwork/newcover.jpg"
            : null,
      })),
      pruneArtworkCache: jest.fn(async () => 0),
      ...overrides,
    };
  }

  it("aborts cleanly with offline error toast before requesting permissions or touching files", async () => {
    const { db, songs } = seedDb();
    const bridge = makeMockBridge({
      isNetworkConnected: jest.fn(async () => false),
    });
    const lookupClient: MetadataLookupClient = {
      lookupRecording: jest.fn(),
      fetchCoverArt: jest.fn(),
    };

    const res = await runBatchMetadataUpdate(db, {
      songs,
      mode: "fetch",
      bridge,
      lookupClient,
    });

    expect(res.offline).toBe(true);
    expect(res.updatedSongIds).toEqual([]);
    expect(bridge.requestMediaStoreWriteAccess).not.toHaveBeenCalled();
    expect(bridge.writeAudioMetadataAndRename).not.toHaveBeenCalled();
    expect(lookupClient.lookupRecording).not.toHaveBeenCalled();
    expect(formatBatchMetadataToast(res, songs.length)).toBe(
      "No internet connection. Connect to fetch metadata."
    );
    db.close();
  });

  it("updates matched songs, skips unmatched unchanged, prevents batch filename collisions, and syncs SQLite/FTS5/Playback", async () => {
    const { db, songs } = seedDb();
    const bridge = makeMockBridge();
    const playbackService = {
      handleSongsMetadataUpdated: jest.fn(async () => {}),
      refreshBrowseTree: jest.fn(),
    };

    const lookupClient: MetadataLookupClient = {
      lookupRecording: jest.fn(async (song): Promise<MetadataCandidate | null> => {
        if (song.id === "ms:1" || song.id === "ms:2") {
          return {
            recordingMbid: "mbid-pedro",
            releaseMbid: "rel-siembra",
            title: "Pedro Navaja",
            artist: "Rubén Blades",
            album: "Siembra",
            genre: "Salsa",
            trackNumber: 2,
            coverArtUrl: "https://coverartarchive.org/release/rel-siembra/front-500",
            confidence: 98,
          };
        }
        return null; // s3 is unmatched
      }),
      fetchCoverArt: jest.fn(async () => ({
        base64: "AAAA",
        mimeType: "image/jpeg",
      })),
    };

    const res = await runBatchMetadataUpdate(db, {
      songs,
      mode: "fetch",
      bridge,
      lookupClient,
      playbackService,
    });

    expect(res.updatedSongIds).toEqual(["ms:1", "ms:2"]);
    expect(res.unmatchedSongIds).toEqual(["saf:content://tree/doc/3"]);
    expect(res.failedItems).toEqual([]);
    expect(formatBatchMetadataToast(res, 3)).toBe(
      "Updated 2 of 3 songs · 1 unmatched"
    );

    // Single OS write permission prompt for all MediaStore URIs (excluding SAF)
    expect(bridge.requestMediaStoreWriteAccess).toHaveBeenCalledTimes(1);
    expect(bridge.requestMediaStoreWriteAccess).toHaveBeenCalledWith([
      "content://media/external/audio/media/1",
      "content://media/external/audio/media/2",
    ]);

    // Collision safety within the same batch & folder: (2) suffix for second identical rename
    expect(bridge.writeAudioMetadataAndRename).toHaveBeenCalledTimes(2);
    const updated1 = getSongById(db, "ms:1")!;
    const updated2 = getSongById(db, "ms:2")!;
    const untouched3 = getSongById(db, "saf:content://tree/doc/3")!;

    expect(updated1.filePath).toBe("/Music/Salsa/Pedro Navaja - Rubén Blades.mp3");
    expect(updated2.filePath).toBe("/Music/Salsa/Pedro Navaja - Rubén Blades (2).mp3");
    expect(updated1.title).toBe("Pedro Navaja");
    expect(updated1.artist).toBe("Rubén Blades");
    expect(updated1.album).toBe("Siembra");
    expect(updated1.genre).toBe("Salsa");
    expect(updated1.artworkUri).toBe("file:///cache/vaultplay-artwork/newcover.jpg");

    // Unmatched song stayed completely untouched
    expect(untouched3.title).toBe("unmatched_demo_recording");
    expect(untouched3.filePath).toBe("/Music/Salsa/unmatched_demo_recording.flac");

    // SQLite FTS5 & derived entities updated immediately
    const ftsMatch = searchLibrary(db, "Ruben Blades");
    expect(ftsMatch.songs.map((s) => s.id).sort()).toEqual(["ms:1", "ms:2"]);
    expect(getAlbums(db).some((a) => a.title === "Siembra")).toBe(true);
    expect(getArtists(db).some((a) => a.name === "Rubén Blades")).toBe(true);
    expect(getGenres(db).some((g) => g.name === "Salsa")).toBe(true);

    // Playback metadata & Android Auto browse tree refreshed
    expect(playbackService.handleSongsMetadataUpdated).toHaveBeenCalledTimes(1);
    expect(playbackService.refreshBrowseTree).toHaveBeenCalledTimes(1);
    db.close();
  });

  it("supports offline manual-only editing, ignores title override when N > 1, and preserves SAF Song.id across rename + next scan", async () => {
    const { db, songs } = seedDb();
    const bridge = makeMockBridge({
      isNetworkConnected: jest.fn(async () => false),
    });
    const lookupClient: MetadataLookupClient = {
      lookupRecording: jest.fn(),
      fetchCoverArt: jest.fn(),
    };

    expect(hasManualOverrides({ title: "Ignored" }, false)).toBe(false);
    expect(hasManualOverrides({ title: "Allowed" }, true)).toBe(true);
    expect(hasManualOverrides({ artist: "Willie Colón" }, false)).toBe(true);

    // Multi-song manual edit offline: title override MUST be ignored
    const multiRes = await runBatchMetadataUpdate(db, {
      songs: [songs[0]!, songs[2]!],
      mode: "manual",
      manualOverride: {
        title: "SHOULD_NOT_APPLY_IN_BATCH",
        artist: "Willie Colón",
        album: "El Juicio",
        genre: "Salsa",
        coverArtLocalUri: "file:///cache/picked/custom.jpg",
      },
      bridge,
      lookupClient,
    });

    expect(multiRes.updatedSongIds).toEqual(["ms:1", "saf:content://tree/doc/3"]);
    expect(lookupClient.lookupRecording).not.toHaveBeenCalled();
    expect(formatBatchMetadataToast(multiRes, 2)).toBe("Updated 2 songs");

    const updatedMs = getSongById(db, "ms:1")!;
    const updatedSaf = getSongById(db, "saf:content://tree/doc/3")!;
    expect(updatedMs.title).toBe("01_pedro_navaja");
    expect(updatedMs.artist).toBe("Willie Colón");
    expect(updatedSaf.title).toBe("unmatched_demo_recording");
    expect(updatedSaf.artist).toBe("Willie Colón");
    expect(updatedSaf.filePath).toBe(
      "/Music/Salsa/unmatched_demo_recording - Willie Colón.flac"
    );

    // Subsequent incremental scan matches the renamed SAF file by URI and preserves Song.id!
    const snapshots = getIndexedSongSnapshots(db);
    const diff = computeIncrementalDiff(
      [
        {
          id: `saf:${updatedSaf.uri}`,
          uri: updatedSaf.uri,
          sourceType: "saf",
          fileName: "unmatched_demo_recording - Willie Colón.flac",
          displayDir: "/Music/Salsa",
          displayPath: updatedSaf.filePath,
          canonicalPath: updatedSaf.filePath.toLowerCase(),
          fileSizeBytes: updatedSaf.fileSizeBytes,
          modifiedAt: 1_750_000_000_000,
          dateAdded: updatedSaf.dateAdded,
          durationMs: updatedSaf.durationMs,
          mimeType: "audio/flac",
        },
      ],
      snapshots,
      {
        mediaStoreScanned: false,
        accessibleSafTreeUris: new Set(["content://tree/"]),
      }
    );
    expect(diff.toParse).toEqual([]);
    expect(diff.removedSongIds).toEqual([]);
    expect(diff.unchanged.map((s) => s.id)).toEqual(["saf:content://tree/doc/3"]);

    db.close();
  });

  it("stops remaining songs cleanly when cancelled mid-batch without corrupting completed items", async () => {
    const { db, songs } = seedDb();
    const controller = new AbortController();
    const bridge = makeMockBridge();

    const lookupClient: MetadataLookupClient = {
      lookupRecording: jest.fn(async (song): Promise<MetadataCandidate | null> => {
        if (song.id === "ms:1") {
          return {
            recordingMbid: "r1",
            title: "Pedro Navaja",
            artist: "Rubén Blades",
            confidence: 95,
          };
        }
        // Cancel before processing remaining songs
        controller.abort();
        return null;
      }),
      fetchCoverArt: jest.fn(async () => null),
    };

    const res = await runBatchMetadataUpdate(db, {
      songs,
      mode: "fetch",
      signal: controller.signal,
      bridge,
      lookupClient,
    });

    expect(res.cancelled).toBe(true);
    expect(res.updatedSongIds).toEqual(["ms:1"]);
    expect(bridge.writeAudioMetadataAndRename).toHaveBeenCalledTimes(1);
    expect(formatBatchMetadataToast(res, 3)).toBe("Cancelled · Updated 1 of 3 songs");
    db.close();
  });
});
