export const isImageAssetPath = (path: string): boolean => path === '/images' ||
  /^\/profiles\/(?!\.{1,2}\/)[a-z0-9._]{1,30}\/avatar$/.test(path) ||
  /^\/instagram-official\/(avatar|media|story-media)$/.test(path);
