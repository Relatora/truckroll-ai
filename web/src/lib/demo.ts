/**
 * True in the free online demo (NEXT_PUBLIC_DEMO=1 at build time): the same screens with no server
 * behind them. src/demo answers every request in the visitor's own browser. In a normal build this
 * is a constant false, so none of that code is loaded.
 */
export const DEMO = process.env.NEXT_PUBLIC_DEMO === "1";
