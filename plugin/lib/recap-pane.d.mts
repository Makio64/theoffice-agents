import type { JsonValue } from 'claude-code'

/** What the hooks module hands the recap in the pane (lib/recap-pane.mjs says what each is). */
export type RecapPaneProps = {
  year: number; index: number; share: 'what' | 'card' | 'year' | null; isNamed: boolean; isOver: boolean; width: number
  art: { atlas: JsonValue; kit: JsonValue } | null; data: JsonValue | null; rev: number; trouble: string | null; isEmpty: boolean
}
export function recapScale(width: number): number
export function recapHeight(width: number): number
export function recapPane(): {
  top: string; under: string
  follow(props: RecapPaneProps, now: number): void
  tick(now: number): boolean
  settle(): boolean
  point(at: [number, number] | null, wide: number, now: number, pressed?: boolean): number
  alt(): string
}
