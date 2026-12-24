const RELEASES_ENDPOINT =
  'https://api.github.com/repos/Crypto-mindhunter/quacksort-mobile/releases/latest';

type GitHubRelease = {
  tag_name: string;
  html_url: string;
  assets: Array<{
    name: string;
    browser_download_url: string;
  }>;
};

export type AppUpdate = {
  available: boolean;
  currentVersion: string;
  latestVersion: string;
  releaseUrl: string;
  downloadUrl: string;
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
    };
  } finally {
    clearTimeout(timeout);
  }
}
