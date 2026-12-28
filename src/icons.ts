const paths = {
  bolt: "M14 2 4 14h7l-1 8 10-12h-7z",
  down: "M5 5l14 14M6 19h13V6",
  up: "M5 19 19 5H6m13 0v13",
  wind: "M2 8h10a3 3 0 1 0-3-3M2 12h17a3 3 0 1 0-3-3M4 16h9a3 3 0 1 1-3 3",
  pulse: "M2 12h5l3-9 4 18 3-9h5",
  leaf: "M20 3c-4 4-12 0-15 7-3 8 7 14 13 6 3-4 2-10 2-13ZM3 21 15 10",
  bell: "M5 10a7 7 0 0 1 14 0c0 5 2 6 2 7H3c0-1 2-2 2-7Zm5 10q2 3 4 0",
  share: "M12 15V2m-5 5 5-5 5 5M5 10H3v11h18V10h-2",
  download: "M12 3v12m-5-5 5 5 5-5M3 16v5h18v-5",
  close: "M5 5l14 14M5 19 19 5",
  pin: "M20 10q0 5-8 12Q4 15 4 10a8 8 0 0 1 16 0ZM15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z",
  arrow: "M3 12h17m-6-6 6 6-6 6",
  diagonal: "M5 19 19 5H7m12 0v12",
  chart: "M3 4v16h18M6 15l5-6 4 3 6-8",
  table: "M3 4h18v16H3zM3 9h18M3 15h18M10 9v11",
  info: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM12 11v5m0-9v.2",
  copy: "M8 8h13v13H8zM4 16H3V3h13v1",
  clock: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM12 6v6l4 2",
};
export function icon(key: keyof typeof paths) {
  return `<svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[key]}"/></svg>`;
}
