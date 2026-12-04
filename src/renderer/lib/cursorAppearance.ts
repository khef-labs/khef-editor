export interface CursorAppearance { color: string; glow: boolean }
export const DEFAULT_CURSOR: CursorAppearance = { color: '#38d9ff', glow: true }

export function cursorShadow({ color, glow }: CursorAppearance): string {
  return glow ? `0 0 5px ${color}99, 0 0 10px ${color}55` : 'none'
}
