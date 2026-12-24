// The installed Bend, as the tests of core find it: they are a composition root, and this is where it is built.
import { homedir } from "node:os";
import { nodeBend, type BendPlace } from "../src/host.ts";

export const PLACE: BendPlace = { bendBin: process.env.BEND_BIN, path: process.env.PATH, home: homedir(), platform: process.platform };
export const bend = nodeBend(PLACE);
