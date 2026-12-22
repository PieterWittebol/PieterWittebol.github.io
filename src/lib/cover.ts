/** CSS width that shows an image whole: within its column, within `maxVh` of the screen height, never upscaled. */
export function coverWidth(image: { width: number; height: number }, maxVh: number): string {
  return `min(100%, ${image.width}px, calc(${maxVh}vh * ${image.width / image.height}))`;
}
