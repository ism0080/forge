const CONTENT_TYPES = new Map<string, string>([
  ["html", "text/html; charset=utf-8"],
  ["htm", "text/html; charset=utf-8"],
  ["js", "application/javascript; charset=utf-8"],
  ["mjs", "application/javascript; charset=utf-8"],
  ["css", "text/css; charset=utf-8"],
  ["json", "application/json; charset=utf-8"],
  ["map", "application/json; charset=utf-8"],
  ["svg", "image/svg+xml"],
  ["png", "image/png"],
  ["jpg", "image/jpeg"],
  ["jpeg", "image/jpeg"],
  ["gif", "image/gif"],
  ["webp", "image/webp"],
  ["avif", "image/avif"],
  ["ico", "image/x-icon"],
  ["woff", "font/woff"],
  ["woff2", "font/woff2"],
  ["ttf", "font/ttf"],
  ["otf", "font/otf"],
  ["wasm", "application/wasm"],
  ["txt", "text/plain; charset=utf-8"],
  ["xml", "application/xml; charset=utf-8"],
  ["webmanifest", "application/manifest+json"],
]);

const UTF8_ENCODER = new TextEncoder();
const UTF8_DECODER = new TextDecoder("utf-8");

const hexDigitValue = (char: string | undefined): number | undefined => {
  if (char === undefined) {
    return undefined;
  }
  const code = char.charCodeAt(0);
  if (code >= 48 && code <= 57) {
    return code - 48;
  }
  if (code >= 65 && code <= 70) {
    return code - 55;
  }
  if (code >= 97 && code <= 102) {
    return code - 87;
  }
  return undefined;
};

const percentDecodeToBytes = (segment: string): Uint8Array | undefined => {
  const bytes: Array<number> = [];
  let index = 0;
  while (index < segment.length) {
    const char = segment[index];
    if (char === undefined) {
      return undefined;
    }
    if (char === "%") {
      const high = hexDigitValue(segment[index + 1]);
      const low = hexDigitValue(segment[index + 2]);
      if (high === undefined || low === undefined) {
        return undefined;
      }
      bytes.push((high << 4) | low);
      index += 3;
      continue;
    }
    const codePoint = segment.codePointAt(index);
    if (codePoint === undefined) {
      return undefined;
    }
    const literal = String.fromCodePoint(codePoint);
    for (const byte of UTF8_ENCODER.encode(literal)) {
      bytes.push(byte);
    }
    index += literal.length;
  }
  return new Uint8Array(bytes);
};

export const contentTypeFor = (assetPath: string): string => {
  const lastSegment = assetPath.slice(assetPath.lastIndexOf("/") + 1);
  const dot = lastSegment.lastIndexOf(".");
  if (dot === -1) {
    return "application/octet-stream";
  }
  const extension = lastSegment.slice(dot + 1).toLowerCase();
  return CONTENT_TYPES.get(extension) ?? "application/octet-stream";
};

export const decodeAssetSegments = (pathname: string): ReadonlyArray<string> | undefined => {
  const segments: Array<string> = [];
  for (const raw of pathname.split("/")) {
    if (raw.length === 0) {
      continue;
    }
    const bytes = percentDecodeToBytes(raw);
    if (bytes === undefined) {
      return undefined;
    }
    const decoded = UTF8_DECODER.decode(bytes);
    if (
      decoded.includes("\uFFFD") ||
      decoded === "." ||
      decoded === ".." ||
      decoded.includes("/") ||
      decoded.includes("\\") ||
      decoded.includes("\0")
    ) {
      return undefined;
    }
    segments.push(decoded);
  }
  return segments;
};

export const isApiPath = (pathname: string): boolean =>
  pathname === "/api" ||
  pathname.startsWith("/api/") ||
  pathname === "/mcp" ||
  pathname.startsWith("/mcp/") ||
  pathname === "/health" ||
  pathname === "/openapi.json";
