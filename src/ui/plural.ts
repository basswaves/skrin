/** "1 episode", "2 episodes": a counted word that agrees with its number. */
export function counted(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}
