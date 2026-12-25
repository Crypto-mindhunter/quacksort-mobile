import { DownloadTask, File, Paths } from 'expo-file-system';
import { getContentUriAsync } from 'expo-file-system/legacy';
import * as IntentLauncher from 'expo-intent-launcher';
import { Linking, Platform } from 'react-native';
import { sha256File } from 'quacksort-file-hash';

const RELEASES_ENDPOINT =
  'https://api.github.com/repos/Crypto-mindhunter/quacksort-mobile/releases/latest';

type GitHubRelease = {
  tag_name: string;
  html_url: string;
  body?: string | null;
  published_at?: string | null;
  assets: Array<{
    name: string;
    browser_download_url: string;
    size: number;
    digest?: string | null;
  }>;
};

export type AppUpdate = {
  available: boolean;
  currentVersion: string;
  latestVersion: string;
  releaseUrl: string;
  downloadUrl: string;
  releaseNotes: string;
  apkSize: number;
  digest: string | null;
};

function versionParts(version: string): number[] {
  return version
    .replace(/^v/, '')
    .split('.')
    .map((part) => Number.parseInt(part, 10) || 0);
}

export function isNewerVersion(currentVersion: string, latestVersion: string): boolean {
  const current = versionParts(currentVersion);
  const latest = versionParts(latestVersion);
  const length = Math.max(current.length, latest.length);

  for (let index = 0; index < length; index += 1) {
    const currentPart = current[index] || 0;
    const latestPart = latest[index] || 0;
    if (latestPart !== currentPart) return latestPart > currentPart;
  }
  return false;
}

export async function checkForAppUpdate(currentVersion: string): Promise<AppUpdate> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12_000);

  try {
    const response = await fetch(RELEASES_ENDPOINT, {
      headers: {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`GitHub update check failed (${response.status})`);
    }

    const release = (await response.json()) as GitHubRelease;
    const latestVersion = release.tag_name.replace(/^v/, '');
    const apkAsset = release.assets.find((asset) => asset.name.endsWith('.apk'));

    return {
      available: isNewerVersion(currentVersion, latestVersion),
      currentVersion,
      latestVersion,
      releaseUrl: release.html_url,
      downloadUrl: apkAsset?.browser_download_url || release.html_url,
      releaseNotes: release.body || 'Performance and reliability improvements.',
      apkSize: apkAsset?.size || 0,
      digest: apkAsset?.digest?.replace(/^sha256:/, '') || null,
    };
  } finally {
    clearTimeout(timeout);
  }
}

export async function downloadAndInstallAppUpdate(
  update: AppUpdate,
  onProgress: (percent: number) => void,
): Promise<void> {
  if (Platform.OS !== 'android') {
    await Linking.openURL(update.downloadUrl);
    return;
  }

  const destination = new File(Paths.cache, `QuackSort-v${update.latestVersion}.apk`);
  let downloaded: File | null = null;
  let lastError: unknown;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    if (destination.exists) destination.delete();
    onProgress(0);
    try {
      const task = new DownloadTask(update.downloadUrl, destination, {
        onProgress: ({ bytesWritten, totalBytes }) => {
          if (totalBytes > 0) {
            onProgress(Math.min(100, Math.round((bytesWritten / totalBytes) * 100)));
          }
        },
      });
      const nextDownload = await task.downloadAsync();
      if (!nextDownload) {
        throw new Error('The APK download was paused. Please try again.');
      }
      downloaded = nextDownload;
      break;
    } catch (error) {
      lastError = error;
      if (attempt === 2) throw new Error(
        `GitHub could not provide the APK after two attempts. ${
          error instanceof Error ? error.message : 'Please check your connection and try again.'
        }`,
      );
      if (destination.exists) destination.delete();
      await new Promise((resolve) => setTimeout(resolve, 750));
    }
  }
  if (!downloaded) {
    throw new Error(
      lastError instanceof Error
        ? lastError.message
        : 'The APK download could not be started.',
    );
  }
  if (!update.digest) throw new Error('This release does not provide an APK checksum.');
  const actualDigest = await sha256File(downloaded.uri);
  if (actualDigest.toLowerCase() !== update.digest.toLowerCase()) {
    downloaded.delete();
    throw new Error('The APK failed SHA-256 verification and was deleted.');
  }

  const contentUri = await getContentUriAsync(downloaded.uri);
  await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
    data: contentUri,
    type: 'application/vnd.android.package-archive',
    flags: 1,
  });
}
