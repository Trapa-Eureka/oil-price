/* Lucide icon paths as raw SVG strings, for the parts of the UI that
   map-logic.js builds with innerHTML (marker badges, dynamic toggles).
   Path data mirrors lucide-react so both render identically. */

const PATHS = {
  heart:
    '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.51 4.04 3 5.5l7 7Z"/>',
  bell:
    '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  "message-circle": '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>',
  "thumbs-up":
    '<path d="M7 10v12"/><path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z"/>',
};

export function icon(name, size = 18, { filled = false, color } = {}) {
  const fill = filled ? "currentColor" : "none";
  const style = color ? ` style="color:${color}"` : "";
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"` +
    ` viewBox="0 0 24 24" fill="${fill}" stroke="currentColor" stroke-width="2"` +
    ` stroke-linecap="round" stroke-linejoin="round"${style}>` +
    PATHS[name] +
    "</svg>"
  );
}
