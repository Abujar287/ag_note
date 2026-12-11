// Update Manager for AG Notepad / Notedpad
// Handles checking GitHub releases and downloading real APK files

export const CURRENT_APP_VERSION =
  (import.meta.env.VITE_APP_VERSION as string | undefined)?.trim() || '1.2.0';
export const GITHUB_REPO = 'Abujar287/ag_note';

const RELEASE_CACHE_KEY = 'ag_notepad_cached_release_v1';
const CACHE_FRESH_MS = 10 * 60 * 1000; // 10 minutes

interface CachedReleaseData {
  tagName: string;
  apkUrl: string;
  apkSize: number;
  etag?: string;
  fetchedAt: number;
}

function readCachedRelease(): CachedReleaseData | null {
  try {
    const raw = localStorage.getItem(RELEASE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.tagName === 'string') {
      return parsed as CachedReleaseData;
    }
  } catch {
    // ignore
  }
  return null;
}

function writeCachedRelease(data: CachedReleaseData) {
  try {
    localStorage.setItem(RELEASE_CACHE_KEY, JSON.stringify(data));
  } catch {
    // ignore
  }
}

export function getInstalledAppVersion(): string {
  try {
    const androidVer = (window as any).Android?.getAppVersion?.();
    if (typeof androidVer === 'string' && androidVer.trim()) {
      return androidVer.trim();
    }
  } catch {
    // ignore
  }
  return CURRENT_APP_VERSION;
}

export interface UpdateInfo {
  updateAvailable: boolean;
  apkMissing?: boolean;
  releaseMissing?: boolean;
  repoUnavailable?: boolean;
  rateLimited?: boolean;
  currentVersion: string;
  newVersion: string;
  apkUrl: string;
  apkSize: number; // in bytes
}

function compareSemver(a: string, b: string): number {
  const cleanA = a.replace(/^v/, '').trim();
  const cleanB = b.replace(/^v/, '').trim();

  const aParts = cleanA.split('.').map((n) => parseInt(n, 10) || 0);
  const bParts = cleanB.split('.').map((n) => parseInt(n, 10) || 0);

  for (let i = 0; i < Math.max(aParts.length, bParts.length); i++) {
    const av = aParts[i] || 0;
    const bv = bParts[i] || 0;
    if (av > bv) return 1;
    if (av < bv) return -1;
  }
  return 0;
}

// Compare semantic versions (e.g. "1.3.1" > "1.2.0")
export function isNewerVersion(remoteVer: string, currentVer: string): boolean {
  return compareSemver(remoteVer, currentVer) > 0;
}

function buildUpdateInfoFromRelease(
  tagName: string,
  apkUrl: string,
  apkSize: number,
  currentVersion: string,
  forceCheckNewer: boolean
): UpdateInfo {
  const remoteVersion = tagName.replace(/^v/, '').trim();
  const hasNewerVersion = remoteVersion
    ? isNewerVersion(remoteVersion, currentVersion)
    : false;

  if ((hasNewerVersion || forceCheckNewer) && !apkUrl) {
    return {
      updateAvailable: false,
      apkMissing: true,
      currentVersion,
      newVersion: remoteVersion || currentVersion,
      apkUrl: '',
      apkSize: 0,
    };
  }

  if ((hasNewerVersion || forceCheckNewer) && apkUrl) {
    return {
      updateAvailable: true,
      currentVersion,
      newVersion: remoteVersion || currentVersion,
      apkUrl,
      apkSize,
    };
  }

  return {
    updateAvailable: false,
    currentVersion,
    newVersion: remoteVersion || currentVersion,
    apkUrl,
    apkSize,
  };
}

interface NativeReleaseResult {
  ok?: boolean;
  tagName?: string;
  apkUrl?: string;
  apkSize?: number;
  apkMissing?: boolean;
  releaseMissing?: boolean;
  repoUnavailable?: boolean;
  error?: string;
}

function checkViaAndroidBridge(): Promise<NativeReleaseResult | null> {
  const androidBridge = (window as any).Android;
  if (!androidBridge || typeof androidBridge.checkLatestReleaseAsync !== 'function') {
    return Promise.resolve(null);
  }

  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        delete (window as any).__onGitHubReleaseCheck;
        resolve(null);
      }
    }, 15000);

    (window as any).__onGitHubReleaseCheck = (jsonStr: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      delete (window as any).__onGitHubReleaseCheck;
      try {
        resolve(JSON.parse(jsonStr) as NativeReleaseResult);
      } catch {
        resolve(null);
      }
    };

    try {
      androidBridge.checkLatestReleaseAsync(GITHUB_REPO);
    } catch {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        delete (window as any).__onGitHubReleaseCheck;
        resolve(null);
      }
    }
  });
}

// Check GitHub for latest release with an actual .apk asset attached
export async function checkForGitHubUpdate(forceCheckNewer = false): Promise<UpdateInfo> {
  const currentVersion = getInstalledAppVersion();
  const cached = readCachedRelease();

  // 1. Inside Android APK: check github.com/releases/latest directly in native Kotlin
  //    (completely bypasses api.github.com 60 req/hr IP rate limit!)
  const nativeRes = await checkViaAndroidBridge();
  if (nativeRes) {
    if (nativeRes.repoUnavailable) {
      return {
        updateAvailable: false,
        repoUnavailable: true,
        currentVersion,
        newVersion: currentVersion,
        apkUrl: '',
        apkSize: 0,
      };
    }
    if (nativeRes.releaseMissing) {
      return {
        updateAvailable: false,
        releaseMissing: true,
        currentVersion,
        newVersion: currentVersion,
        apkUrl: '',
        apkSize: 0,
      };
    }
    if (nativeRes.ok && nativeRes.tagName) {
      const apkUrl = nativeRes.apkMissing ? '' : nativeRes.apkUrl || '';
      const apkSize = nativeRes.apkSize || 0;
      if (apkUrl) {
        writeCachedRelease({
          tagName: nativeRes.tagName,
          apkUrl,
          apkSize,
          fetchedAt: Date.now(),
        });
      }
      return buildUpdateInfoFromRelease(
        nativeRes.tagName,
        apkUrl,
        apkSize,
        currentVersion,
        forceCheckNewer
      );
    }
  }

  // 2. Web / PWA (or native fallback): use fresh cache if recently fetched
  if (!forceCheckNewer && cached && Date.now() - cached.fetchedAt < CACHE_FRESH_MS) {
    return buildUpdateInfoFromRelease(
      cached.tagName,
      cached.apkUrl,
      cached.apkSize,
      currentVersion,
      forceCheckNewer
    );
  }

  // 3. Query GitHub API with conditional ETag (304 Not Modified does NOT count against rate limit!)
  try {
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github.v3+json',
    };
    if (cached?.etag) {
      headers['If-None-Match'] = cached.etag;
    }

    const listRes = await fetch(
      `https://api.github.com/repos/${GITHUB_REPO}/releases?per_page=5`,
      { headers }
    );

    if (listRes.status === 304 && cached) {
      writeCachedRelease({ ...cached, fetchedAt: Date.now() });
      return buildUpdateInfoFromRelease(
        cached.tagName,
        cached.apkUrl,
        cached.apkSize,
        currentVersion,
        forceCheckNewer
      );
    }

    if (listRes.status === 403 || listRes.status === 429) {
      // Try local dev proxy (bypasses api.github.com IP rate limit in web preview)
      try {
        const proxyRes = await fetch(
          `/api/github-release?repo=${encodeURIComponent(GITHUB_REPO)}`,
          { cache: 'no-store' }
        );
        const contentType = proxyRes.headers.get('content-type') || '';
        if (proxyRes.ok && contentType.includes('application/json')) {
          const data = (await proxyRes.json()) as NativeReleaseResult;
          if (data.ok && data.tagName) {
            const apkUrl = data.apkMissing ? '' : data.apkUrl || '';
            const apkSize = data.apkSize || 0;
            if (apkUrl) {
              writeCachedRelease({
                tagName: data.tagName,
                apkUrl,
                apkSize,
                fetchedAt: Date.now(),
              });
            }
            return buildUpdateInfoFromRelease(
              data.tagName,
              apkUrl,
              apkSize,
              currentVersion,
              forceCheckNewer
            );
          }
        }
      } catch {
        // ignore proxy fallback error
      }

      // Fall back to cached release info if available instead of failing
      if (cached) {
        return buildUpdateInfoFromRelease(
          cached.tagName,
          cached.apkUrl,
          cached.apkSize,
          currentVersion,
          forceCheckNewer
        );
      }
      return {
        updateAvailable: false,
        rateLimited: true,
        currentVersion,
        newVersion: currentVersion,
        apkUrl: '',
        apkSize: 0,
      };
    }

    if (listRes.status === 404) {
      return {
        updateAvailable: false,
        releaseMissing: true,
        currentVersion,
        newVersion: currentVersion,
        apkUrl: '',
        apkSize: 0,
      };
    }

    if (listRes.ok) {
      const etag = listRes.headers.get('ETag') || undefined;
      const parsed = await listRes.json();
      const releases: any[] = Array.isArray(parsed) ? parsed.filter((r) => !r.draft) : [];

      if (releases.length === 0) {
        return {
          updateAvailable: false,
          releaseMissing: true,
          currentVersion,
          newVersion: currentVersion,
          apkUrl: '',
          apkSize: 0,
        };
      }

      releases.sort((a, b) => {
        const verA = String(a.tag_name || '').replace(/^v/, '').trim();
        const verB = String(b.tag_name || '').replace(/^v/, '').trim();
        const cmp = compareSemver(verB, verA);
        if (cmp !== 0) return cmp;
        return new Date(b.published_at || b.created_at || 0).getTime() -
          new Date(a.published_at || a.created_at || 0).getTime();
      });

      const bestWithApk = releases.find((r) =>
        r.assets?.some(
          (a: any) => a.name && a.name.toLowerCase().endsWith('.apk') && a.browser_download_url
        )
      );
      const data = bestWithApk || releases[0];
      const tagName = String(data.tag_name || '');
      const apkAsset = data.assets?.find(
        (a: any) => a.name && a.name.toLowerCase().endsWith('.apk') && a.browser_download_url
      );

      const apkUrl = apkAsset?.browser_download_url || '';
      const apkSize = apkAsset?.size || 0;

      if (tagName) {
        writeCachedRelease({
          tagName,
          apkUrl,
          apkSize,
          etag,
          fetchedAt: Date.now(),
        });
      }

      return buildUpdateInfoFromRelease(
        tagName,
        apkUrl,
        apkSize,
        currentVersion,
        forceCheckNewer
      );
    }
  } catch (err) {
    console.warn('[UpdateManager] Could not reach GitHub releases:', err);
    if (cached) {
      return buildUpdateInfoFromRelease(
        cached.tagName,
        cached.apkUrl,
        cached.apkSize,
        currentVersion,
        forceCheckNewer
      );
    }
  }

  return {
    updateAvailable: false,
    currentVersion,
    newVersion: currentVersion,
    apkUrl: '',
    apkSize: 0,
  };
}

// Trigger installation of APK
export function triggerApkInstall(apkBlobOrUrl: Blob | string, filename = 'Notedpad.apk') {
  try {
    // 1. Inside Android WebView native wrapper with JavascriptInterface
    if ((window as any).Android && typeof (window as any).Android.installApk === 'function') {
      (window as any).Android.installApk(filename);
      return;
    }

    // 2. Browser / PWA environment: trigger direct APK download cleanly even inside iframe
    if (!apkBlobOrUrl) return;
    const isStringUrl = typeof apkBlobOrUrl === 'string';
    const url = isStringUrl ? apkBlobOrUrl : URL.createObjectURL(apkBlobOrUrl);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    if (isStringUrl && url.startsWith('http')) {
      anchor.target = '_blank';
    }
    anchor.setAttribute('rel', 'noopener noreferrer');
    document.body.appendChild(anchor);
    anchor.click();
    setTimeout(() => {
      anchor.remove();
    }, 1000);
  } catch (err) {
    console.error('[UpdateManager] Install trigger error:', err);
  }
}
