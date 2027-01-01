/// <reference types="vite/client" />
import { guides, market, retail } from "./discovery.ts";
import image from "./og.png?inline";

export function preview(path: string) {
  const guide = guides.get(path);
  if (!guide || guide.path === retail.path)
    return {
      image: "/og.png",
      alt: "CapShock Live, January 2027 Ofgem cap. GB average for a typical gas and electricity bill, up 26% to £2,166 a year.",
    };
  const url = "/og" + guide.path + ".png";
  if ("dnoId" in guide)
    return {
      image: url,
      alt: `${guide.name}, Q1 2027 Direct Debit electricity. ${guide.electricityUnitPence.toFixed(2)} p/kWh plus ${guide.electricityStandingPence.toFixed(2)} p/day. Typical gas and electricity bill £${guide.annualPounds.toLocaleString("en-GB")} a year.`,
    };
  return {
    image: url,
    alt:
      guide.path === market.path
        ? "GB wholesale electricity prices by half-hour, fuel mix and carbon intensity."
        : "GB wind curtailment. Estimated wind power held back in the last 30 minutes.",
  };
}

let cached: Uint8Array | undefined;
export function ogPng(): Uint8Array {
  cached ??= Uint8Array.from(atob(image.slice("data:image/png;base64,".length)), (c) => c.charCodeAt(0));
  return cached;
}
