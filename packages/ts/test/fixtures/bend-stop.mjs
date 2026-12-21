// How compiled Bend stops: it throws a string (see the `throw "bend: ..."` lines in any compiled .mjs).
export const natPastMax = () => {
  throw "bend: a Nat past the largest immediate 2^48-1";
};
