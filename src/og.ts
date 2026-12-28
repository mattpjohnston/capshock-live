/// <reference types="vite/client" />
import image from "./og.png?inline";

export const ogAlt =
  "CapShock Live, January 2027 Ofgem cap. Typical gas and electricity bill up 26% to £2,166. Live GB market prices. Wholesale only.";
let cached: Uint8Array | undefined;
export function ogPng(): Uint8Array {
  cached ??= Uint8Array.from(atob(image.slice("data:image/png;base64,".length)), (c) => c.charCodeAt(0));
  return cached;
}
