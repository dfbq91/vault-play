#!/usr/bin/env bash
set -euo pipefail

# Generates 6 tiny (~12s) local audio files covering all FR-1 formats:
# MP3, FLAC, AAC (M4A), WAV, OGG/Opus, and ALAC (M4A)
# and optionally pushes them to /sdcard/Music/VaultPlaySpike via adb.

OUT_DIR="${1:-./tmp-spike-audio}"
PUSH_TO_DEVICE="${2:-}"

if ! command -v ffmpeg >/dev/null 2>&1; then
  echo "ERROR: ffmpeg is required on PATH." >&2
  exit 1
fi

mkdir -p "$OUT_DIR"

echo "Generating 6 test audio files in $OUT_DIR..."

# 1. MP3 (ID3v2 tags)
ffmpeg -y -hide_banner -loglevel error \
  -f lavfi -i "sine=frequency=440:duration=12" \
  -c:a libmp3lame -b:a 192k \
  -metadata title="Spike MP3 Tone" \
  -metadata artist="Willie Colon" \
  -metadata album="Spike Salsa" \
  -metadata genre="Salsa" \
  -metadata track="1" \
  "$OUT_DIR/01_spike_mp3.mp3"

# 2. FLAC (Vorbis comments)
ffmpeg -y -hide_banner -loglevel error \
  -f lavfi -i "sine=frequency=494:duration=12" \
  -c:a flac \
  -metadata title="Spike FLAC Tone" \
  -metadata artist="Willie Colon" \
  -metadata album="Spike Salsa" \
  -metadata genre="Salsa" \
  -metadata track="2" \
  "$OUT_DIR/02_spike_flac.flac"

# 3. AAC in M4A container (MP4 atoms)
ffmpeg -y -hide_banner -loglevel error \
  -f lavfi -i "sine=frequency=523:duration=12" \
  -c:a aac -b:a 192k \
  -metadata title="Spike AAC Tone" \
  -metadata artist="Miles Davis" \
  -metadata album="Spike Jazz" \
  -metadata genre="Jazz" \
  -metadata track="1" \
  "$OUT_DIR/03_spike_aac.m4a"

# 4. WAV (RIFF INFO tags)
ffmpeg -y -hide_banner -loglevel error \
  -f lavfi -i "sine=frequency=587:duration=12" \
  -c:a pcm_s16le \
  -metadata title="Spike WAV Tone" \
  -metadata artist="Miles Davis" \
  -metadata album="Spike Jazz" \
  -metadata genre="Jazz" \
  -metadata track="2" \
  "$OUT_DIR/04_spike_wav.wav"

# 5. OGG / Opus (Vorbis/Opus tags)
ffmpeg -y -hide_banner -loglevel error \
  -f lavfi -i "sine=frequency=659:duration=12" \
  -c:a libopus -b:a 128k \
  -metadata title="Spike Opus Tone" \
  -metadata artist="Clara Solis" \
  -metadata album="Spike Acoustic" \
  -metadata genre="Acoustic" \
  -metadata track="1" \
  "$OUT_DIR/05_spike_opus.opus"

# 6. ALAC in M4A container (Apple Lossless — explicitly tested per FR-1)
ffmpeg -y -hide_banner -loglevel error \
  -f lavfi -i "sine=frequency=784:duration=12" \
  -c:a alac \
  -metadata title="Spike ALAC Tone" \
  -metadata artist="Clara Solis" \
  -metadata album="Spike Acoustic" \
  -metadata genre="Acoustic" \
  -metadata track="2" \
  "$OUT_DIR/06_spike_alac.m4a"

ls -lh "$OUT_DIR"

if [ "$PUSH_TO_DEVICE" = "--push" ]; then
  ADB="${ANDROID_HOME:-$HOME/Library/Android/sdk}/platform-tools/adb"
  if [ ! -x "$ADB" ]; then
    ADB="$(command -v adb || true)"
  fi
  if [ -z "$ADB" ]; then
    echo "ERROR: adb not found." >&2
    exit 1
  fi
  REMOTE_DIR="/sdcard/Music/VaultPlaySpike"
  echo "Pushing test files to $REMOTE_DIR..."
  "$ADB" shell "mkdir -p '$REMOTE_DIR'"
  "$ADB" push "$OUT_DIR"/. "$REMOTE_DIR/"
  for f in "$OUT_DIR"/*; do
    base="$(basename "$f")"
    "$ADB" shell "am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d 'file://$REMOTE_DIR/$base'" >/dev/null || true
  done
  echo "Done pushing 6 audio files to $REMOTE_DIR."
fi
