export type Role = "owner" | "editor" | "viewer";

const PARENT: Readonly<Record<Role, Role | null>> = { owner: null, editor: "owner", viewer: "editor" };

/** @bend-ts */
export function parent(role: Role): Role | null { return PARENT[role]; }
