/** Transport policy only; callers must still enforce exact registered URI equality. */
export function isAllowedOAuthCallback(value: unknown): value is string {
  if (typeof value !== "string") return false;
  for (const character of value) {
    if (
      character.charCodeAt(0) <= 32 ||
      character.charCodeAt(0) === 127 ||
      character === "\\" ||
      character === "#"
    )
      return false;
  }
  const match = /^(https?):\/\/([^/?#]+)/i.exec(value);
  if (!match || match[2].includes("@")) return false;
  try {
    const url = new globalThis.URL(value);
    if (url.username || url.password || url.hash) return false;
    if (url.protocol === "https:") return true;
    // Inspect the raw authority: URL normalizes 127.1, integers and hex to loopback.
    return (
      url.protocol === "http:" &&
      /^(?:127\.0\.0\.1|\[::1\])(?::[0-9]+)?$/.test(match[2])
    );
  } catch {
    return false;
  }
}
