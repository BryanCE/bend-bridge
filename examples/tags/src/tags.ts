/** @bend-ts */
export function normalize(tag: string): string {
  const trimmed = tag.trim();
  return trimmed.startsWith("#") ? trimmed.slice(1) : trimmed;
}

/** @bend-ts */
export function stem(file: string): string {
  if (!file.endsWith(".ts")) return file;
  return file.slice(0, -3);
}

/** @bend-ts */
export function withoutScheme(url: string): string {
  if (url.startsWith("https://")) return url.slice(8);
  if (url.startsWith("http://")) return url.slice("http://".length);
  return url;
}
