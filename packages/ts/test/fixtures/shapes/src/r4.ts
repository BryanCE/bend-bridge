// R4's type-reader cases: each export is read by its declaration, not its name or type id.
export type { Account } from "./r4-domain.ts";
export interface Wallet { id: string }
export type Payer = Wallet;
export interface Date { iso: string }
export interface Entry { when: Date }
export type Label = { __bend: "Nat" } & { text: string };
export type Row = { label: Label };
export class Invoice { id = "x"; }
export default interface Receipt { id: string }
export type Forest = TreeNode[];
export interface TreeNode { children: Forest }
export type Action = { "": "pay" } | { "": "refund" };
