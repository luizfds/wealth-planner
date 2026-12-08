export function randomIdSuffix(){
  const words = globalThis.crypto.getRandomValues(new Uint32Array(2));
  return Array.from(words, word => word.toString(36).padStart(7, "0")).join("");
}
export function genId(prefix){ return prefix + Date.now().toString(36) + randomIdSuffix(); }
