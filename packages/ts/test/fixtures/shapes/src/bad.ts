// Shapes the type reader must refuse, each with its message (and still finish).
export type Nest = Nest[];
export type Amount = number;
export type $Bad = { a: string };
export type Shipping = "in-stock" | "in stock" | "in_stock";
export type Ok = { items: Ok[] };
