import { getDatabase } from "../storage/database";
import { AudioBrowserPlaybackAdapter } from "./AudioBrowserPlaybackAdapter";
import type { PlaybackService } from "./PlaybackService";

let singletonService: PlaybackService | null = null;
let bootstrapPromise: Promise<PlaybackService> | null = null;

export function getPlaybackService(): PlaybackService {
  if (!singletonService) {
    singletonService = new AudioBrowserPlaybackAdapter(getDatabase());
  }
  return singletonService;
}

/**
 * Idempotent startup shared by both the foreground React app and
 * react-native-audio-browser's headless Android Auto cold-start task.
 */
export function bootstrapPlayback(): Promise<PlaybackService> {
  if (!bootstrapPromise) {
    bootstrapPromise = (async () => {
      const service = getPlaybackService();
      await service.setup();
      await service.restorePersistedState();
      return service;
    })().catch((err) => {
      bootstrapPromise = null;
      throw err;
    });
  }
  return bootstrapPromise;
}
