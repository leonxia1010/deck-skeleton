const FILELESS: readonly string[] = ["variant-note", "variant-order"];
export const fileless = (op: string): boolean => FILELESS.includes(op);

export function inOrder<T extends { readonly n: number }>(
  all: readonly T[],
  order: readonly number[] = [],
): T[] {
  const seat = (n: number) => {
    const at = order.indexOf(n);
    return at < 0 ? order.length + n : at;
  };
  return all.toSorted((a, b) => seat(a.n) - seat(b.n));
}

export function placed(seats: readonly number[], n: number, to: number): number[] {
  const rest = seats.filter(k => k !== n);
  rest.splice(Math.min(to, rest.length + 1) - 1, 0, n);
  return rest;
}
