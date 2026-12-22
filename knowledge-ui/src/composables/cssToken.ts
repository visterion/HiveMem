/** Value of a design token for the active theme: canvases cannot read CSS custom properties. */
export function cssToken(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}
