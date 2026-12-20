/**
 * Marks: moments in a session that someone found worth returning to, with an
 * optional note in their own words.
 *
 *   @m17 — I thought it was waiting for me to finish.
 *
 * SEMANTICS
 *  - A mark names a logical tick. It says nothing about why: the note is
 *    whatever the person wrote, and nothing here infers or generates one.
 *  - Marks are never simulation input. `Simulation` does not know they exist,
 *    and they are outside the behavioural digest, so adding, editing or
 *    removing one cannot change what the organism did or will do.
 *  - Ids (`m1`, `m2`, …) are assigned in order of creation and never reused
 *    within a recording, even after a mark is removed, so `@m17` written in
 *    someone's notes keeps meaning the same moment.
 */
import type { Tick } from './time';

export interface Mark {
  /** `m<number>`; written `@m17` in prose. */
  id: string;
  tick: Tick;
  note?: string;
  /** Wall-clock time the mark was made. Presentation metadata only. */
  createdAt?: string;
}

export interface Annotations {
  /** The number the next mark will receive. Only ever increases. */
  next: number;
  marks: Mark[];
}

export const MARK_ID = /^m[1-9]\d{0,8}$/;
export const MAX_MARKS = 5000;
export const MAX_NOTE_LENGTH = 2000;

export const emptyAnnotations = (): Annotations => ({ next: 1, marks: [] });

/** Accepts `m17`, `@m17` or `17`. */
export function normaliseMarkId(reference: string | number): string {
  const text = String(reference).trim().replace(/^@/, '');
  return /^\d+$/.test(text) ? `m${text}` : text;
}

const cleanNote = (note: string | undefined): string | undefined => {
  const text = note?.trim().slice(0, MAX_NOTE_LENGTH);
  return text ? text : undefined;
};

/** Add a mark at `tick`; returns it, or null if the store is full. Marks stay sorted by time. */
export function addMark(store: Annotations, tick: Tick, note?: string, createdAt?: string): Mark | null {
  if (store.marks.length >= MAX_MARKS) return null;
  const mark: Mark = { id: `m${store.next}`, tick: Math.max(0, Math.round(tick)) };
  const text = cleanNote(note);
  if (text) mark.note = text;
  if (createdAt) mark.createdAt = createdAt;
  store.next += 1;
  let at = store.marks.length;
  while (at > 0 && (store.marks[at - 1] as Mark).tick > mark.tick) at--;
  store.marks.splice(at, 0, mark);
  return mark;
}

export const findMark = (store: Annotations, reference: string | number): Mark | undefined => {
  const id = normaliseMarkId(reference);
  return store.marks.find((m) => m.id === id);
};

export function annotateMark(store: Annotations, reference: string | number, note: string): Mark | undefined {
  const mark = findMark(store, reference);
  if (!mark) return undefined;
  const text = cleanNote(note);
  if (text) mark.note = text;
  else delete mark.note;
  return mark;
}

export function removeMark(store: Annotations, reference: string | number): boolean {
  const id = normaliseMarkId(reference);
  const at = store.marks.findIndex((m) => m.id === id);
  if (at < 0) return false;
  store.marks.splice(at, 1);
  return true;
}

/** The marks of a branch: those at or before the branch point. Later ones name moments that no longer exist. */
export const marksUpTo = (store: Annotations, tick: Tick): Annotations => ({
  next: store.next,
  marks: store.marks.filter((m) => m.tick <= tick).map((m) => ({ ...m })),
});
