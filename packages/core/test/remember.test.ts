// Work done once: for each object, for each two objects, and for each text up to a limit.
import { describe, expect, test } from "bun:test";
import { oncePer, oncePerPair, oncePerText } from "../src/remember.ts";

type Numbered = { readonly n: number };

describe("work done once", () => {
  test("for each object, and not for each that looks like it", () => {
    const asked: number[] = [];
    const doubled = oncePer(({ n }: Numbered) => {
      asked.push(n);
      return { twice: n * 2 };
    });
    const one = { n: 1 };
    expect(doubled(one)).toEqual({ twice: 2 });
    expect(doubled(one)).toBe(doubled(one));
    expect(doubled({ n: 1 })).not.toBe(doubled(one));
    expect(asked).toEqual([1, 1]);
  });

  test("for each two objects together", () => {
    const asked: string[] = [];
    const sum = oncePerPair((a: Numbered, b: Numbered) => {
      asked.push(`${a.n}+${b.n}`);
      return a.n + b.n;
    });
    const [one, two, three] = [{ n: 1 }, { n: 2 }, { n: 3 }];
    for (let round = 0; round < 2; round++) expect([sum(one, two), sum(one, three), sum(two, three), sum(two, one)]).toEqual([3, 4, 5, 3]);
    expect(asked).toEqual(["1+2", "1+3", "2+3", "2+1"]);
  });

  test("for each text", () => {
    const asked: string[] = [];
    const lengthOf = oncePerText((text) => {
      asked.push(text);
      return text.length;
    });
    expect([lengthOf("a"), lengthOf("bc"), lengthOf("a")]).toEqual([1, 2, 1]);
    expect(asked).toEqual(["a", "bc"]);
  });

  test("an answer of undefined is kept too", () => {
    const asked: unknown[] = [];
    const ofObject = oncePer((x: Numbered) => void asked.push(x.n));
    const ofPair = oncePerPair((a: Numbered, b: Numbered) => void asked.push([a.n, b.n]));
    const ofText = oncePerText((text) => void asked.push(text));
    const one = { n: 1 };
    for (let round = 0; round < 2; round++) {
      ofObject(one);
      ofPair(one, one);
      ofText("a");
    }
    expect(asked).toEqual([1, [1, 1], "a"]);
  });

  test("texts are forgotten in a long run, and the answers stay right", () => {
    let asked = 0;
    const lengthOf = oncePerText((text) => {
      asked++;
      return text.length;
    });
    const texts = Array.from({ length: 5000 }, (_, i) => `${i}`);
    for (const text of [...texts, "0"]) expect(lengthOf(text)).toBe(text.length);
    expect(asked).toBe(5001);
  });
});
