import type { JsonValue } from 'claude-code'

/** What the hooks module hands the recap in the pane (lib/recap-pane.mjs says what each is). */
export type RecapPaneProps = {
  year: number; index: number; share: 'what' | 'card' | 'year' | null; isNamed: boolean; isOver: boolean; width: number; room: number
  art: { atlas: JsonValue; kit: JsonValue } | null; data: JsonValue | null; rev: number; trouble: string | null; isEmpty: boolean
}
/** What the recap asks of the hooks module: the card before or after, a card by its place, or a key that is the pane's. */
export type RecapPaneAsk = { step: number } | { card: number } | { key: string }
type Picture = { source: string; alt: string }
export function recapScale(width: number, room?: number): number
export function recapHeight(width: number, room?: number): number
export function recapPane(): {
  pictures: [Picture, Picture]; shown: number
  follow(props: RecapPaneProps, now: number): void
  tick(now: number): boolean
  point(at: [number, number] | null, wide: number, now: number, pressed?: boolean): RecapPaneAsk | null
  release(): void
  key(name: string, now: number): RecapPaneAsk | null
  alt(): string
}
