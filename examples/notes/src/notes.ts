import type { Nat } from "@bend-bridge/ts";

export type Note = { id: string; title: string; body: string; tags: string[]; pinned: boolean; words: Nat };
export type Filter = { text: string; tag: string | null; pinnedOnly: boolean };
export type Stats = { notes: Nat; pinned: Nat; tagged: Nat };

/** @bend-ts */
export function addTag(note: Note, tag: string): Note {
  const clean = tag.trim();
  if (clean === "" || note.tags.includes(clean)) return note;
  return { ...note, tags: [...note.tags, clean] };
}

/** @bend-ts */
export function removeTag(note: Note, tag: string): Note {
  return { ...note, tags: note.tags.filter((t) => t !== tag) };
}

/** @bend-ts */
export function matches(note: Note, filter: Filter): boolean {
  if (filter.pinnedOnly && !note.pinned) return false;
  if (filter.tag !== null && !note.tags.includes(filter.tag)) return false;
  return filter.text === "" || note.title.includes(filter.text) || note.body.includes(filter.text);
}

/** @bend-ts */
export function search(notes: Note[], filter: Filter): Note[] {
  return notes.filter((note) => matches(note, filter));
}

/** @bend-ts */
export function allTags(notes: Note[]): string[] {
  const seen = new Set<string>();
  for (const note of notes) {
    for (const tag of note.tags) seen.add(tag);
  }
  return [...seen];
}

/** @bend-ts */
export function stats(notes: Note[]): Stats {
  let pinned = 0;
  let tagged = 0;
  for (const note of notes) {
    if (note.pinned) pinned++;
    if (note.tags.length > 0) tagged++;
  }
  return { notes: notes.length, pinned, tagged };
}

/** @bend-ts */
export function pinnedFirst(notes: Note[]): Note[] {
  return [...notes.filter((n) => n.pinned), ...notes.filter((n) => !n.pinned)];
}

/** @bend-ts */
export function label(note: Note): string {
  const tags = note.tags.length === 0 ? "" : ` [${note.tags.join(", ")}]`;
  return `${note.pinned ? "* " : ""}${note.title}${tags}`;
}
