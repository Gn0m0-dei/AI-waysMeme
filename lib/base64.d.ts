// The hook runtime has the ES2026 base64 methods on Uint8Array; TypeScript
// 5.9's libraries do not declare them yet.
interface Uint8ArrayConstructor {
  fromBase64(base64: string): Uint8Array<ArrayBuffer>;
}

interface Uint8Array<TArrayBuffer extends ArrayBufferLike = ArrayBufferLike> {
  toBase64(): string;
}
