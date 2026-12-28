// Send only the outward district to NESO. Keep the capture in the HTML pattern
// so pasted, autofilled and direct API queries use the same split.
export const postcodePattern = /^ *([A-Za-z]{1,2}\d[\dA-Za-z]?)(?: *\d[A-Za-z]{2})? *$/;
export const emailPattern = /^(?=.{1,254}$)[^\s@]{1,64}@[^\s@.]+(?:\.[^\s@.]+)+$/;
