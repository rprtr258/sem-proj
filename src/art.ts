// Defined only by the self-contained HTML build.
declare const OPUS_ART: Record<string,string>;
export function artwork(name: string) {
  return typeof OPUS_ART === "undefined" ? `img/${name}.webp` : OPUS_ART[name];
}
