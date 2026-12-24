// A file's hash is taken from an earlier build only while its stamp says the text is the same, and never for a file that was just
// written. Every time that is compared is the disk's own.
import { describe, expect, test } from "bun:test";
import { digestOfText, type Disk } from "@bend-bridge/core/host";
import { fileHashes, MISSING, type FileHashes } from "../src/generator/file-hashes.ts";

/** A disk in memory whose clock is `ahead` milliseconds ahead of this machine's, which stands at `clock.now`. `reads` has what was read from it. */
function memDisk(ahead = 0) {
  const all = new Map<string, { readonly text: string; readonly at: number }>();
  const reads: string[] = [];
  const clock = { now: 100_000 };
  const disk: Pick<Disk, "read" | "stateOf"> = {
    read: (path) => {
      reads.push(path);
      return Promise.resolve(all.get(path)?.text);
    },
    stateOf: (path) => {
      const file = all.get(path);
      return Promise.resolve(file && { stamp: `${file.text.length}:${file.at}`, changed: file.at });
    },
  };
  return {
    clock,
    reads,
    disk,
    write: (path: string, text: string): void => void all.set(path, { text, at: clock.now + ahead }),
    /** The hashes of a build that starts now, and starts from what `earlier` learned. */
    hashes: (earlier?: FileHashes): FileHashes => fileHashes(disk, Promise.resolve(earlier?.learned()), () => Promise.resolve(clock.now + ahead)),
  };
}

describe("fileHashes", () => {
  test("a file as an earlier build left it is not read, and one written since is", async () => {
    const { clock, reads, write, hashes } = memDisk();
    write("/a", "one");
    write("/b", "one");
    clock.now += 9000;
    const first = hashes();
    const look = first.now();
    expect(await Promise.all([look("/a"), look("/a"), look("/b"), look("/c")])).toEqual([digestOfText("one"), digestOfText("one"), digestOfText("one"), MISSING]);
    expect(reads).toEqual(["/a", "/b"]);

    reads.length = 0;
    write("/b", "two");
    clock.now += 9000;
    const next = hashes(first).now();
    expect(await Promise.all([next("/a"), next("/b")])).toEqual([digestOfText("one"), digestOfText("two")]);
    expect(reads).toEqual(["/b"]);
  });

  test("a look sees the disk as it is from then on", async () => {
    const { clock, write, hashes } = memDisk();
    write("/a", "one");
    clock.now += 9000;
    const both = hashes();
    await both.now()("/a");
    write("/a", "two");
    expect(await both.now()("/a")).toBe(digestOfText("two"));
  });

  test("the disk's time is asked for once, and again when a program starts reading, and not at all while every file is as it was", async () => {
    const { clock, disk, write, hashes } = memDisk();
    write("/a", "one");
    write("/b", "one");
    clock.now += 9000;
    let asked = 0;
    const time = (): Promise<number> => {
      asked++;
      return Promise.resolve(clock.now);
    };
    const first = hashes();
    await Promise.all(["/a", "/b"].map(first.now()));
    const settled = fileHashes(disk, Promise.resolve(first.learned()), time).now();
    await Promise.all(["/a", "/b", "/missing"].map(settled));
    expect(asked).toBe(0);
    const again = fileHashes(disk, Promise.resolve(undefined), time);
    await Promise.all(["/a", "/b"].map(again.now()));
    expect(asked).toBe(1);
    clock.now += 50;
    expect((await again.beforeReading()).since).toBe(clock.now);
    expect(asked).toBe(2);
  });

  test("without the disk's time nothing is learned, and a file has the hash of the text that is there", async () => {
    const { clock, disk, write } = memDisk();
    write("/a", "one");
    clock.now += 9000;
    const hashes = fileHashes(disk, Promise.resolve(undefined), () => Promise.resolve(undefined));
    const { hashes: read } = await hashes.beforeReading();
    write("/b", "two");
    expect(await Promise.all([hashes.now()("/a"), read(new Map())("/b")])).toEqual([digestOfText("one"), digestOfText("two")]);
    expect(hashes.learned()).toBeUndefined();
  });

  test("a file the program found missing is missing, also when it was written since", async () => {
    const { write, hashes } = memDisk();
    const { hashes: read } = await hashes().beforeReading();
    write("/config", "{}");
    expect(await read(new Map([["/config", undefined]]))("/config")).toBe(MISSING);
  });

  test("what isn't a record of hashes counts as none", async () => {
    const { clock, disk, write } = memDisk();
    write("/a", "one");
    clock.now += 9000;
    for (const text of ["{", "[]", '{"/a":["3:100000"]}', '{"/a":"3:100000"}']) expect(await fileHashes(disk, Promise.resolve(text), () => Promise.resolve(clock.now)).now()("/a")).toBe(digestOfText("one"));
  });
});

describe.each([["as this machine's", 0], ["1 s ahead", 1000], ["5 s behind", -5000]])("with the disk's clock %s", (_, ahead) => {
  test("a file written just before the build is as it was read, and unchanged for the next build", async () => {
    const { clock, write, hashes } = memDisk(ahead);
    write("/config", "{}");
    clock.now += 5;
    const { hashes: read } = await hashes().beforeReading();
    clock.now += 3000;
    expect(await read(new Map())("/config")).toBe(digestOfText("{}"));
    expect(await hashes().now()("/config")).toBe(digestOfText("{}"));
  });

  test("a file written less than two seconds before isn't learned: a second write can leave the same size and time", async () => {
    const { clock, write, hashes } = memDisk(ahead);
    write("/a", "one");
    clock.now += 1900;
    const first = hashes();
    expect(await first.now()("/a")).toBe(digestOfText("one"));
    expect(first.learned()).toBeUndefined();
    clock.now += 200;
    const later = hashes();
    await later.now()("/a");
    expect(later.learned()).toBeDefined();
  });

  test("a file edited while the build read it has a hash that no file has", async () => {
    const { clock, reads, write, hashes } = memDisk(ahead);
    write("/still", "same");
    clock.now += 9000;
    const first = hashes();
    const { hashes: read } = await first.beforeReading();
    clock.now += 10;
    write("/known", "after");
    write("/other", "after");
    const look = read(new Map([["/known", "before"], ["/still", "same"]]));
    // The program may have read either text.
    for (const text of ["before", "after"]) expect(await look("/known")).not.toBe(digestOfText(text));
    expect(await look("/still")).toBe(digestOfText("same"));
    expect(await look("/other")).not.toBe(digestOfText("after"));
    expect(reads).toEqual([]);

    clock.now += 9000;
    const next = hashes(first).now();
    expect(await Promise.all([next("/known"), next("/other"), next("/still")])).toEqual([digestOfText("after"), digestOfText("after"), digestOfText("same")]);
    expect(reads).toEqual(["/known", "/other"]);
  });
});
