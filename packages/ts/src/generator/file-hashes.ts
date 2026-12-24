/**
 * The hash of each file's text, read only when the file may have changed. What a build learns is kept for the next one: each file's
 * hash beside how the file stood, so a build with nothing changed asks the disk how its files stand and reads none of them.
 *
 * @module
 */
import { digestOfText, type Disk, type FileState } from "@bend-bridge/core/host";

/** The hash of a file that isn't there. */
export const MISSING = "missing";

/** The hash of the file at a path, now. A file asked for twice is looked at once. */
export type HashOf = (path: string) => Promise<string>;

/** The texts that were read, by path; undefined for a file found missing. */
export type Texts = ReadonlyMap<string, string | undefined>;

export type FileHashes = {
  /** The hashes as the disk is from here on. */
  readonly now: () => HashOf;
  /**
   * Call this before a program starts reading. `since` is that time by the disk's clock, where it is known. `hashes` takes the texts
   * bend-ts read, and gives the hashes of what the program saw. A file changed since the start gets a hash no file has, so the next
   * build finds it changed: the program may have read it before or after.
   */
  readonly beforeReading: () => Promise<{ readonly since: number | undefined; readonly hashes: (texts: Texts) => HashOf }>;
  /** What was learned, for the next build to start from; undefined when that is nothing new. */
  readonly learned: () => string | undefined;
};

/** A file's hash, and its stamp when it had that text. */
type Kept = readonly [stamp: string, hash: string];
type Table = Readonly<Record<string, Kept>>;

/**
 * How long a file must have been left alone, in milliseconds, before its stamp stands for its text: on a disk with coarse times,
 * two writes close together can leave the same one.
 */
const SETTLED = 2000;

const isTable = (x: unknown): x is Table =>
  typeof x === "object" && x !== null && !Array.isArray(x) && Object.values(x).every((kept) => Array.isArray(kept) && kept.length === 2 && kept.every((text) => typeof text === "string"));

/** What an earlier build learned; nothing when `text` doesn't say. */
function tableFrom(text: string | undefined): Table {
  try {
    const raw: unknown = JSON.parse(text ?? "{}");
    return isTable(raw) ? raw : {};
  } catch {
    return {};
  }
}

/**
 * The hashes of the files on `disk`. `earlier` is what an earlier build {@link FileHashes.learned}; without it every file is read.
 *
 * `diskTime` gives the time by the clock that stamps those files, which need not be this machine's: a Windows drive in WSL runs a
 * second or more apart. It is asked for before the first file that has to be read, and again when a program starts reading. Where it gives none, no two times are
 * compared, and nothing is learned.
 */
export function fileHashes(disk: Pick<Disk, "read" | "stateOf">, earlier: Promise<string | undefined>, diskTime: () => Promise<number | undefined>): FileHashes {
  const table = earlier.then((text) => new Map(Object.entries(tableFrom(text))));
  let start: Promise<number | undefined> | undefined;
  const started = (): Promise<number | undefined> => (start ??= diskTime());
  let learnt: ReadonlyMap<string, Kept> | undefined;

  /** Keep `hash` for the text a file had after `since`, unless it may have changed again unseen. */
  const learn = async (path: string, { stamp, changed }: FileState, hash: string, since: number | undefined): Promise<void> => {
    if (since === undefined || changed >= since - SETTLED) return;
    const kept = await table;
    kept.set(path, [stamp, hash]);
    learnt = kept;
  };
  /** The hash of a file that stands as in `state`, which was asked for after `since`. */
  const hashAt = async (path: string, state: FileState, since: number | undefined): Promise<string> => {
    const kept = (await table).get(path);
    if (kept?.[0] === state.stamp) return kept[1];
    const text = await disk.read(path);
    if (text === undefined) return `unreadable ${state.stamp}`;
    const hash = digestOfText(text);
    await learn(path, state, hash, since);
    return hash;
  };
  const oncePerPath = (ask: HashOf): HashOf => {
    const asked = new Map<string, Promise<string>>();
    return (path) => {
      const hash = asked.get(path) ?? ask(path);
      asked.set(path, hash);
      return hash;
    };
  };
  return {
    now: () => oncePerPath(async (path) => {
      const kept = (await table).get(path);
      const first = await disk.stateOf(path);
      if (!first) return MISSING;
      if (kept?.[0] === first.stamp) return kept[1];
      // Its stamp may stand for the text only when the time was known before the file was looked at.
      const since = await started();
      const state = since === undefined ? first : await disk.stateOf(path);
      return state ? hashAt(path, state, since) : MISSING;
    }),
    beforeReading: async () => {
      const since = await (start = diskTime());
      const hashes = (texts: Texts): HashOf => oncePerPath(async (path) => {
        const [text, state] = [texts.get(path), await disk.stateOf(path)];
        if (text === undefined && (!state || texts.has(path))) return MISSING;
        if (state && since !== undefined && state.changed > since) return `changed while it was read ${state.stamp}`;
        if (text === undefined) return state ? hashAt(path, state, since) : MISSING;
        const hash = digestOfText(text);
        if (state) await learn(path, state, hash, since);
        return hash;
      });
      return { since, hashes };
    },
    learned: () => learnt && JSON.stringify(Object.fromEntries(learnt)),
  };
}
