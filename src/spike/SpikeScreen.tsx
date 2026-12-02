import React, { useCallback, useEffect, useState } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { bootstrapPlayback, getPlaybackService } from "../playback/bootstrap";
import type { PlaybackSnapshot } from "../playback/PlaybackService";
import { getDatabase } from "../storage/database";
import { clearLibrary, getAllSongs } from "../storage/spikeLibraryRepo";
import type { RepeatMode, Song } from "../types/domain";
import {
  pickSafFolderForSpike,
  requestAudioReadPermission,
  scanMediaStoreAudioForSpike,
} from "./localFiles";

function formatTime(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = String(totalSec % 60).padStart(2, "0");
  return `${m}:${s}`;
}

function nextRepeatMode(current: RepeatMode): RepeatMode {
  if (current === "off") return "all";
  if (current === "all") return "one";
  return "off";
}

export function SpikeScreen(): React.JSX.Element {
  const [songs, setSongs] = useState<Song[]>([]);
  const [snapshot, setSnapshot] = useState<PlaybackSnapshot>(() =>
    getPlaybackService().getSnapshot()
  );
  const [logs, setLogs] = useState<string[]>([]);

  const addLog = useCallback((message: string) => {
    const stamp = new Date().toLocaleTimeString();
    setLogs((prev) => [`[${stamp}] ${message}`, ...prev].slice(0, 40));
  }, []);

  const reloadSongsFromDb = useCallback(() => {
    const all = getAllSongs(getDatabase());
    setSongs(all);
    return all;
  }, []);

  useEffect(() => {
    let unsub: (() => void) | null = null;
    void (async () => {
      try {
        const service = await bootstrapPlayback();
        unsub = service.subscribe((next) => {
          setSnapshot(next);
        });
        const loaded = reloadSongsFromDb();
        addLog(
          `Bootstrapped playback. SQLite songs: ${loaded.length}. Restored: ${service.getSnapshot().currentSong?.title ?? "none"}`
        );
      } catch (err) {
        addLog(`Bootstrap ERROR: ${String(err)}`);
      }
    })();

    return () => {
      unsub?.();
    };
  }, [addLog, reloadSongsFromDb]);

  useEffect(() => {
    if (snapshot.lastError) {
      addLog(`PLAYBACK ERROR: ${snapshot.lastError}`);
    }
  }, [snapshot.lastError, addLog]);

  const handlePermission = async () => {
    try {
      const ok = await requestAudioReadPermission();
      addLog(`Audio permission: ${ok ? "GRANTED" : "DENIED"}`);
    } catch (err) {
      addLog(`Permission ERROR: ${String(err)}`);
    }
  };

  const handleScanSpikeOnly = async () => {
    try {
      const db = getDatabase();
      clearLibrary(db);
      const res = await scanMediaStoreAudioForSpike(db, { spikeOnly: true });
      const loaded = reloadSongsFromDb();
      getPlaybackService().refreshBrowseTree();
      addLog(
        `Spike MediaStore scan: imported ${res.imported} spike files (deviceAudioTotal=${res.totalFound}, db=${loaded.length})`
      );
    } catch (err) {
      addLog(`Spike MediaStore ERROR: ${String(err)}`);
    }
  };

  const handleScanMediaStore = async () => {
    try {
      const res = await scanMediaStoreAudioForSpike(getDatabase());
      const loaded = reloadSongsFromDb();
      getPlaybackService().refreshBrowseTree();
      addLog(
        `MediaStore scan: imported ${res.imported} supported files (totalFound=${res.totalFound}, db=${loaded.length})`
      );
    } catch (err) {
      addLog(`MediaStore ERROR: ${String(err)}`);
    }
  };

  const handleClearDb = () => {
    clearLibrary(getDatabase());
    reloadSongsFromDb();
    getPlaybackService().refreshBrowseTree();
    addLog("Cleared SQLite spike library");
  };

  const handlePickSaf = async () => {
    try {
      const res = await pickSafFolderForSpike(getDatabase());
      const loaded = reloadSongsFromDb();
      getPlaybackService().refreshBrowseTree();
      addLog(
        `SAF pick (${res.folderName}): imported ${res.imported} files (db=${loaded.length})`
      );
    } catch (err) {
      addLog(`SAF ERROR: ${String(err)}`);
    }
  };

  const songsById = new Map(songs.map((s) => [s.id, s]));
  const service = getPlaybackService();

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.title}>VaultPlay — Milestone 1 Spike</Text>
        <Text style={styles.subtitle}>
          Car connected: {snapshot.carConnected ? "YES (Android Auto)" : "NO"} · DB songs:{" "}
          {songs.length}
        </Text>

        {/* Section A: Permissions & Local Sources */}
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>1. Local Sources (MediaStore & SAF)</Text>
          <View style={styles.rowWrap}>
            <ActionButton label="Grant Permission" onPress={handlePermission} />
            <ActionButton
              label="Scan Spike (6)"
              primary
              onPress={handleScanSpikeOnly}
            />
            <ActionButton label="Scan All MediaStore" onPress={handleScanMediaStore} />
            <ActionButton label="Pick SAF Folder" onPress={handlePickSaf} />
            <ActionButton label="Clear DB" danger onPress={handleClearDb} />
            <ActionButton
              label="Refresh Auto Tree"
              onPress={() => {
                service.refreshBrowseTree();
                addLog("Refreshed Android Auto browse tree");
              }}
            />
          </View>
        </View>

        {/* Section B: Now Playing & Transport */}
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>2. Playback & Transport</Text>
          <Text style={styles.nowPlayingTitle}>
            {snapshot.currentSong
              ? `${snapshot.currentSong.title} [${snapshot.currentSong.codec} · ${snapshot.currentSong.sourceType}]`
              : "Nothing loaded"}
          </Text>
          <Text style={styles.meta}>
            {snapshot.currentSong
              ? `${snapshot.currentSong.artist} · ${snapshot.currentSong.album}`
              : "Tap Play on any song below"}
          </Text>
          <Text style={styles.mono}>
            {formatTime(snapshot.positionMs)} / {formatTime(snapshot.durationMs)} ·{" "}
            {snapshot.isPlaying ? "PLAYING" : "PAUSED"}
            {snapshot.isBuffering ? " (BUFFERING)" : ""} · Shuffle:{" "}
            {snapshot.shuffleEnabled ? "ON" : "OFF"} · Repeat:{" "}
            {snapshot.repeatMode.toUpperCase()}
          </Text>
          {snapshot.lastError ? (
            <Text style={styles.errorText}>Error: {snapshot.lastError}</Text>
          ) : null}
          <View style={styles.rowWrap}>
            <ActionButton
              label="Prev"
              onPress={() => void service.skipToPrevious()}
            />
            <ActionButton
              label={snapshot.isPlaying ? "Pause" : "Play"}
              primary
              onPress={() => void service.togglePlayback()}
            />
            <ActionButton
              label="Next"
              onPress={() => void service.skipToNext()}
            />
            <ActionButton
              label="+5s"
              onPress={() => void service.seekToMs(snapshot.positionMs + 5000)}
            />
            <ActionButton
              label={`Shuffle: ${snapshot.shuffleEnabled ? "On" : "Off"}`}
              onPress={() => void service.setShuffle(!snapshot.shuffleEnabled)}
            />
            <ActionButton
              label={`Repeat: ${snapshot.repeatMode}`}
              onPress={() =>
                void service.setRepeatMode(nextRepeatMode(snapshot.repeatMode))
              }
            />
            <ActionButton
              label="Restore SQLite"
              onPress={async () => {
                const ok = await service.restorePersistedState({ force: true });
                addLog(`Manual SQLite restore: ${ok ? "RESTORED" : "EMPTY"}`);
              }}
            />
          </View>
        </View>

        {/* Section C: Songs (6 Format Verification) */}
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>
            3. Local Songs ({songs.length})
          </Text>
          {songs.length === 0 ? (
            <Text style={styles.meta}>
              No songs loaded yet. Push test files with scripts/generate-spike-audio.sh,
              then tap Scan MediaStore or Pick SAF Folder.
            </Text>
          ) : (
            songs.map((song, idx) => (
              <View key={song.id} style={styles.songRow}>
                <View style={styles.flex1}>
                  <Text style={styles.songTitle} numberOfLines={1}>
                    {song.title}
                  </Text>
                  <Text style={styles.meta} numberOfLines={1}>
                    {song.codec} · {song.sourceType} · {song.artist}
                  </Text>
                  <Text style={styles.uriText} numberOfLines={1}>
                    {song.uri}
                  </Text>
                </View>
                <ActionButton
                  label="Play 1"
                  primary
                  onPress={async () => {
                    try {
                      await service.playContext([song], 0, {
                        type: "library",
                        label: "Single Song",
                      });
                      addLog(`Playing 1 [${song.codec}/${song.sourceType}] ${song.title}`);
                    } catch (err) {
                      addLog(`Play 1 ERROR (${song.codec}): ${String(err)}`);
                    }
                  }}
                />
                <ActionButton
                  label="Play All"
                  onPress={async () => {
                    try {
                      await service.playContext(songs, idx, {
                        type: "library",
                        label: "Spike Songs",
                      });
                      addLog(`Playing All from ${idx + 1} [${song.codec}] ${song.title}`);
                    } catch (err) {
                      addLog(`Play All ERROR (${song.codec}): ${String(err)}`);
                    }
                  }}
                />
                <ActionButton
                  label="+ Queue"
                  onPress={async () => {
                    try {
                      const item = await service.appendToQueue(song);
                      addLog(`Added to Up next: ${song.title} (${item.queueItemId})`);
                    } catch (err) {
                      addLog(`Queue add ERROR: ${String(err)}`);
                    }
                  }}
                />
              </View>
            ))
          )}
        </View>

        {/* Section D: Queue Mutations */}
        <View style={styles.card}>
          <View style={styles.headerRow}>
            <Text style={styles.sectionTitle}>
              4. Up next ({snapshot.upNext.length} songs)
            </Text>
            <ActionButton
              label="Clear Up Next"
              danger
              onPress={async () => {
                await service.clearUpNext();
                addLog("Cleared Up next (Now playing preserved)");
              }}
            />
          </View>
          {snapshot.upNext.length === 0 ? (
            <Text style={styles.meta}>
              Up next is empty. Tap + Queue on any song above (try adding a duplicate too).
            </Text>
          ) : (
            snapshot.upNext.map((item, idx) => {
              const song = songsById.get(item.songId);
              return (
                <View key={item.queueItemId} style={styles.songRow}>
                  <View style={styles.flex1}>
                    <Text style={styles.songTitle} numberOfLines={1}>
                      {idx + 1}. {song?.title ?? item.songId}
                    </Text>
                    <Text style={styles.uriText} numberOfLines={1}>
                      id={item.queueItemId}
                    </Text>
                  </View>
                  <ActionButton
                    label="↑"
                    onPress={() => void service.moveUpNextItem(idx, Math.max(0, idx - 1))}
                  />
                  <ActionButton
                    label="↓"
                    onPress={() =>
                      void service.moveUpNextItem(
                        idx,
                        Math.min(snapshot.upNext.length - 1, idx + 1)
                      )
                    }
                  />
                  <ActionButton
                    label="✕"
                    danger
                    onPress={() => void service.removeUpNextItem(item.queueItemId)}
                  />
                </View>
              );
            })
          )}
        </View>

        {/* Section E: Diagnostic Event Log */}
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>5. Event & Error Log</Text>
          {logs.map((entry, idx) => (
            <Text key={`${idx}-${entry}`} style={styles.logLine}>
              {entry}
            </Text>
          ))}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

function ActionButton({
  label,
  onPress,
  primary,
  danger,
}: {
  label: string;
  onPress: () => void | Promise<void>;
  primary?: boolean;
  danger?: boolean;
}): React.JSX.Element {
  return (
    <Pressable
      onPress={onPress}
      style={[
        styles.button,
        primary && styles.buttonPrimary,
        danger && styles.buttonDanger,
      ]}
    >
      <Text
        style={[
          styles.buttonText,
          (primary || danger) && styles.buttonTextInverse,
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#F8F9FF" },
  content: { padding: 16, gap: 16, paddingBottom: 48 },
  title: { fontSize: 22, fontWeight: "700", color: "#0B1C30" },
  subtitle: { fontSize: 13, color: "#3D4947" },
  card: {
    backgroundColor: "#FFFFFF",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#BCC9C6",
    padding: 12,
    gap: 10,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  sectionTitle: { fontSize: 15, fontWeight: "700", color: "#0B1C30" },
  nowPlayingTitle: { fontSize: 16, fontWeight: "600", color: "#00685F" },
  meta: { fontSize: 13, color: "#3D4947" },
  mono: { fontSize: 12, color: "#0B1C30", fontVariant: ["tabular-nums"] },
  uriText: { fontSize: 11, color: "#6D7A77" },
  errorText: { fontSize: 13, fontWeight: "600", color: "#BA1A1A" },
  rowWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  songRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 6,
    borderTopWidth: 1,
    borderTopColor: "#E5EEFF",
  },
  songTitle: { fontSize: 14, fontWeight: "600", color: "#0B1C30" },
  flex1: { flex: 1 },
  button: {
    minHeight: 48,
    minWidth: 48,
    paddingHorizontal: 14,
    borderRadius: 999,
    backgroundColor: "#DCE9FF",
    alignItems: "center",
    justifyContent: "center",
  },
  buttonPrimary: { backgroundColor: "#00685F" },
  buttonDanger: { backgroundColor: "#BA1A1A" },
  buttonText: { fontSize: 13, fontWeight: "600", color: "#0B1C30" },
  buttonTextInverse: { color: "#FFFFFF" },
  logLine: { fontSize: 11, color: "#3D4947" },
});
