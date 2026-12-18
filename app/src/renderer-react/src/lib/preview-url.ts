const FRAMEABLE_HOSTS = new Set(["localhost", "127.0.0.1"]);

export function previewUrlFor(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== "http:") return null;
    if (url.hostname === "0.0.0.0") url.hostname = "127.0.0.1";
    return FRAMEABLE_HOSTS.has(url.hostname.toLowerCase()) ? url.toString() : null;
  } catch {
    return null;
  }
}
