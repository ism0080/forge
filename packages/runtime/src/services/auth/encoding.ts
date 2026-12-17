const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder();

export const base64UrlEncodeBytes = (bytes: Uint8Array): string => {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
};

export const base64UrlEncodeText = (text: string): string =>
  base64UrlEncodeBytes(TEXT_ENCODER.encode(text));

export const base64UrlToBytes = (value: string): Uint8Array<ArrayBuffer> => {
  const normalized = value.replaceAll("-", "+").replaceAll("_", "/");
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
};

export const base64UrlToText = (value: string): string =>
  TEXT_DECODER.decode(base64UrlToBytes(value));

export const textToBytes = (value: string): Uint8Array<ArrayBuffer> => TEXT_ENCODER.encode(value);
