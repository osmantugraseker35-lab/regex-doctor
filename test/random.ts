/** Bulunan fark tohumuyla tekrarlanır: `TOHUM=123 npm test`. */
export const seed = Number(process.env['TOHUM'] ?? 1) * 100_000;

export type Random = (below: number) => number;

export function rng(state: number): Random {
  return (below) => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % below;
  };
}

const TEXT = ['a', 'a', 'a', 'b', 'b', 'c', ' ', '\n', 'A'];

export function randomText(random: Random, longest: number): string {
  return Array.from({ length: random(longest + 1) }, () => TEXT[random(TEXT.length)]).join('');
}

interface Options {
  looks?: boolean;
  backs?: boolean;
  /** İç içe ve yan yana döngüler, sonunda tutmayabilecek bir şey. */
  tangled?: boolean;
}

export function randomPattern(random: Random, options: Options = {}): { source: string; flags: string } {
  let groups = 0;
  const atoms = ['a', 'a', 'b', 'c', '.', '\\w', '\\s', '[ab]', '[^a]', '[a-c]', ' '];
  const quantifiers = ['*', '+', '?', '*?', '+?', '??', '{2}', '{1,2}', '{2,}', '{0,3}?'];
  const node = (depth: number): string => {
    const pick = random(depth > 0 ? 14 : 5);
    if (pick < 5) return atoms[random(atoms.length)]!;
    if (pick < 7) return node(depth - 1) + node(depth - 1);
    if (pick < 8) return `(?:${node(depth - 1)}|${random(6) ? node(depth - 1) : ''})`;
    if (pick < 12) {
      const body = node(depth - 1);
      const quantifier = quantifiers[random(quantifiers.length)]!;
      return `${random(3) ? `(?:${body})` : ((groups++, `(${body})`))}${quantifier}`;
    }
    if (pick === 12) {
      if (options.looks && random(2)) {
        return random(2) ? `(?${random(2) ? '=' : '!'}${node(depth - 1)})` : `(?<${random(2) ? '=' : '!'}${node(depth - 1)})`;
      }
      return ['^', '$', '\\b', '\\B', '(?=a)', '(?!a)', '(?<=a)', '(?<!a)'][random(8)]!;
    }
    if (options.backs && groups > 0) return `(?:\\${1 + random(groups)})`;
    groups++;
    return `(${node(depth - 1)})`;
  };
  if (options.tangled) {
    atoms.splice(0, atoms.length, 'a', 'a', 'a', 'b', '\\w', '.', ' ', '\\s', '[ab]');
    quantifiers.splice(0, quantifiers.length, '*', '+', '*', '+', '?', '*?', '{1,3}');
    const body = node(3) + node(2);
    return { source: (random(2) ? '^' : '') + body + ['$', 'b', 'c', '!', '\\d'][random(5)], flags: '' };
  }
  const source = random(4) ? node(3) : `^${node(3)}$`;
  return { source, flags: ['', '', '', 'i', 'm', 's', 'u', 'y'][random(8)]! };
}
