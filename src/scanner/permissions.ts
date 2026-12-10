import { PermissionsAndroid, Platform } from "react-native";
import { Directory } from "expo-file-system";
import type { SqlExecutor } from "../storage/schema";
import { upsertSafTree, type SafTreeRecord } from "../storage/safTreeRepo";
import { deriveSafTreeDisplayInfo } from "./normalizer";

function getAndroidAudioPermission() {
  const apiLevel = typeof Platform.Version === "number" ? Platform.Version : 30;
  return apiLevel >= 33
    ? PermissionsAndroid.PERMISSIONS.READ_MEDIA_AUDIO
    : PermissionsAndroid.PERMISSIONS.READ_EXTERNAL_STORAGE;
}

export async function checkAudioReadPermission(): Promise<boolean> {
  if (Platform.OS !== "android") {
    return true;
  }
  const permission = getAndroidAudioPermission();
  if (!permission) {
    return false;
  }
  return PermissionsAndroid.check(permission);
}

export async function requestAudioReadPermission(): Promise<boolean> {
  if (Platform.OS !== "android") {
    return true;
  }
  const permission = getAndroidAudioPermission();
  if (!permission) {
    return false;
  }
  const alreadyGranted = await PermissionsAndroid.check(permission);
  if (alreadyGranted) {
    return true;
  }
  const result = await PermissionsAndroid.request(permission);
  return result === PermissionsAndroid.RESULTS.GRANTED;
}

export async function pickAndRegisterSafFolder(
  db: SqlExecutor
): Promise<SafTreeRecord> {
  const dir = await Directory.pickDirectoryAsync();
  const decodedName = dir.name ? decodeURIComponent(dir.name) : undefined;
  const info = deriveSafTreeDisplayInfo(dir.uri, decodedName);
  const record: SafTreeRecord = {
    treeUri: dir.uri,
    name: info.name,
    displayPath: info.displayPath,
    addedAt: Date.now(),
  };
  upsertSafTree(db, record);
  return record;
}
