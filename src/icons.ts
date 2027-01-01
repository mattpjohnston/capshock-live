export const logo = '<path fill="#f5f6f7" d="M18 0 1 21h12L9 34l23-23H19L25 0Z"/>';
const paths = {
  share: "M12 15V2m-5 5 5-5 5 5M5 10H3v11h18V10h-2",
  download: "M12 3v12m-5-5 5 5 5-5M3 16v5h18v-5",
  close: "M5 5l14 14M5 19 19 5",
  diagonal: "M5 19 19 5H7m12 0v12",
  info: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM12 11v5m0-9v.2",
  copy: "M8 8h13v13H8zM4 16H3V3h13v1",
};
export function icon(key: keyof typeof paths) {
  return `<svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[key]}"/></svg>`;
}
