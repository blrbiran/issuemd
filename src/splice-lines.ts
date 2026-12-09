/**
 * `array.splice(start, deleteCount, ...items)` in place, in order, without
 * spreading `items` into arguments: a spread past ~120k elements overflows
 * the call stack, and one archived payload can be that long. (Its own
 * module: ledger-edit.ts was in the package-root declaration closure until 0.2.0.)
 */
export function spliceLines<T>(array: T[], start: number, deleteCount: number, items: readonly T[]): void {
  const tail = array.splice(start);
  for (const item of items) array.push(item);
  for (let at = deleteCount; at < tail.length; at++) array.push(tail[at]!);
}
