import { eq, law } from "@bend-bridge/ts";
import { addTag, allTags, label, matches, pinnedFirst, removeTag, search, stats, type Filter, type Note } from "./notes.ts";

export const adding_a_blank_tag_changes_nothing = law((note: Note) => eq(addTag(note, ""), note));
export const adding_twice_is_adding_once = law((note: Note, tag: string) => eq(addTag(addTag(note, tag), tag), addTag(note, tag)));
export const adding_never_drops_tags = law((note: Note, tag: string) => eq(addTag(note, tag).tags.length >= note.tags.length, true));
export const a_removed_tag_is_gone = law((note: Note, tag: string) => eq(removeTag(note, tag).tags.includes(tag), false));
export const removing_twice_is_removing_once = law((note: Note, tag: string) => eq(removeTag(removeTag(note, tag), tag), removeTag(note, tag)));
export const removing_keeps_the_rest_of_the_note = law((note: Note, tag: string) => eq(removeTag(note, tag).title, note.title));
export const the_empty_filter_matches_all = law((note: Note) => eq(matches(note, { text: "", tag: null, pinnedOnly: false }), true));
export const pinned_only_skips_unpinned = law((note: Note, filter: Filter) => eq(matches({ ...note, pinned: false }, { ...filter, pinnedOnly: true }), false));
export const search_never_adds_notes = law((notes: Note[], filter: Filter) => eq(search(notes, filter).length <= notes.length, true));
export const the_empty_filter_keeps_all = law((notes: Note[]) => eq(search(notes, { text: "", tag: null, pinnedOnly: false }), notes));
export const searching_twice_is_searching_once = law((notes: Note[], filter: Filter) => eq(search(search(notes, filter), filter), search(notes, filter)));
export const no_notes_no_tags = law(() => eq(allTags([]), []));
export const stats_count_every_note = law((notes: Note[]) => eq(stats(notes).notes, notes.length));
export const pinned_never_outnumber_notes = law((notes: Note[]) => eq(stats(notes).pinned <= notes.length, true));
export const pinned_first_keeps_every_note = law((notes: Note[]) => eq(pinnedFirst(notes).length, notes.length));
export const an_untagged_note_is_its_title = law((note: Note) => eq(label({ ...note, pinned: false, tags: [] }), note.title));
