// Apart from scene.ts and fetch-bytes.ts so that both can read it: scene.ts
// already imports fetch-bytes.ts.
export const IMAGE_LIMIT = Object.freeze({
  // An ImageSource holds 2 MiB decoded at most, and so do a tree's Images
  // together: past it the engine refuses the whole tree, the reply with it.
  maxBytes: 2 * 1024 ** 2,
});
