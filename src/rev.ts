// A card's revision: what a page holds to tell the worker which version of a card it reviewed.
import { createHash } from 'node:crypto'
import type { Card, CardField } from './protocol'

/** The fields a revision hashes, in the order of its segments. */
const FIELDS: readonly CardField[] = ['title', 'description', 'check', 'what']

const segment = (value: unknown): string =>
  createHash('sha256')
    .update(JSON.stringify(value ?? null))
    .digest('hex')
    .slice(0, 8)

const fieldOf = (card: Partial<Record<CardField, unknown>>, f: CardField): unknown => card[f]

/** The revision of a card's definition: one short hash per field, joined by `.`. Read from the
 * full card, so a list card and the same card from `kanban show` carry the same one. */
export function revOf(card: Partial<Record<CardField, unknown>>): string {
  return FIELDS.map((f) => segment(fieldOf(card, f))).join('.')
}

/** The fields of `card` that differ from `rev`. A malformed `rev` counts every field as changed. */
export function changedFields(rev: string, card: Partial<Record<CardField, unknown>>): CardField[] {
  const parts = rev.split('.')
  if (parts.length !== FIELDS.length || !parts.every((p) => /^[0-9a-f]{8}$/.test(p)))
    return [...FIELDS]
  return FIELDS.filter((f, i) => segment(fieldOf(card, f)) !== parts[i])
}

/** The card with its `rev`. */
export const withRev = (card: Card): Card => ({ ...card, rev: revOf(card) })
