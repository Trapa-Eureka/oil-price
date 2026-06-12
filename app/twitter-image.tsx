// Twitter card image: same artwork as the Open Graph image.
// (runtime must be declared locally — Next can't statically read re-exports)
export const runtime = "edge";
export { default, alt, size, contentType } from "./opengraph-image";
