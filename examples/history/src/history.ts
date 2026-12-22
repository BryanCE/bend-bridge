import type { Nat } from "@bend-bridge/ts";

export type Doc = { text: string; cursor: Nat };
export type History = { past: Doc[]; present: Doc; future: Doc[] };
export type Edit = { type: "type"; text: string } | { type: "move"; to: Nat } | { type: "clear" };

/** @bend-ts */
export function start(doc: Doc): History {
  return { past: [], present: doc, future: [] };
}

/** @bend-ts */
export function apply(doc: Doc, edit: Edit): Doc {
  switch (edit.type) {
    case "type":
      return { text: doc.text + edit.text, cursor: edit.text.length };
    case "move":
      return { ...doc, cursor: Math.min(edit.to, doc.text.length) };
    case "clear":
      return { text: "", cursor: 0 };
  }
}

/** @bend-ts */
export function commit(history: History, edit: Edit): History {
  return { past: [...history.past, history.present], present: apply(history.present, edit), future: [] };
}

/** @bend-ts */
export function canUndo(history: History): boolean {
  return history.past.length > 0;
}

/** @bend-ts */
export function canRedo(history: History): boolean {
  return history.future.length > 0;
}

/** @bend-ts */
export function undo(history: History): History {
  const count = history.past.length;
  if (count === 0) return history;
  const previous = history.past[count - 1];
  if (previous === undefined) return history;
  return { past: history.past.slice(0, count - 1), present: previous, future: [history.present, ...history.future] };
}

/** @bend-ts */
export function redo(history: History): History {
  const [next, ...rest] = history.future;
  if (next === undefined) return history;
  return { past: [...history.past, history.present], present: next, future: rest };
}

/** @bend-ts */
export function depth(history: History): Nat {
  return history.past.length + history.future.length;
}

/** @bend-ts */
export function replay(doc: Doc, edits: Edit[]): History {
  let history = start(doc);
  for (const edit of edits) history = commit(history, edit);
  return history;
}
