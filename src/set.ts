/** Karakter kümesi: sıralı, birbirine değmeyen kapalı aralıklar, düz dizi halinde [ilk, son, ilk, son, ...]. */
export type CharSet = readonly number[];

export const EMPTY: CharSet = [];

export function ranges(...flat: number[]): CharSet {
  const pairs: [number, number][] = [];
  for (let i = 0; i < flat.length; i += 2) pairs.push([flat[i]!, flat[i + 1]!]);
  pairs.sort((a, b) => a[0] - b[0]);
  const out: number[] = [];
  for (const [low, high] of pairs) {
    const last = out.length - 1;
    if (last > 0 && low <= out[last]! + 1) out[last] = Math.max(out[last]!, high);
    else out.push(low, high);
  }
  return out;
}

export const chars = (text: string): CharSet => ranges(...[...text].flatMap((c) => [c.codePointAt(0)!, c.codePointAt(0)!]));

export const union = (...sets: CharSet[]): CharSet => (sets.length === 1 ? sets[0]! : ranges(...sets.flat()));

export function invert(set: CharSet, max: number): CharSet {
  const out: number[] = [];
  let next = 0;
  for (let i = 0; i < set.length; i += 2) {
    if (set[i]! > next) out.push(next, set[i]! - 1);
    next = set[i + 1]! + 1;
  }
  if (next <= max) out.push(next, max);
  return out;
}

export function intersect(a: CharSet, b: CharSet): CharSet {
  const out: number[] = [];
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    const low = Math.max(a[i]!, b[j]!);
    const high = Math.min(a[i + 1]!, b[j + 1]!);
    if (low <= high) out.push(low, high);
    if (a[i + 1]! < b[j + 1]!) i += 2;
    else j += 2;
  }
  return out;
}

export const minus = (a: CharSet, b: CharSet): CharSet => intersect(a, invert(b, 0x10ffff));

export function has(set: CharSet, code: number): boolean {
  let low = 0;
  let high = set.length / 2 - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (code < set[mid * 2]!) high = mid - 1;
    else if (code > set[mid * 2 + 1]!) low = mid + 1;
    else return true;
  }
  return false;
}

export const same = (a: CharSet, b: CharSet): boolean => a.length === b.length && a.every((value, i) => value === b[i]);
export const within = (a: CharSet, b: CharSet): boolean => minus(a, b).length === 0;

export const DIGIT = ranges(0x30, 0x39);
export const WORD = ranges(0x30, 0x39, 0x41, 0x5a, 0x5f, 0x5f, 0x61, 0x7a);
export const LINE = ranges(0x0a, 0x0a, 0x0d, 0x0d, 0x2028, 0x2029);
export const SPACE = ranges(
  0x09, 0x0d, 0x20, 0x20, 0xa0, 0xa0, 0x1680, 0x1680, 0x2000, 0x200a,
  0x2028, 0x2029, 0x202f, 0x202f, 0x205f, 0x205f, 0x3000, 0x3000, 0xfeff, 0xfeff,
);

/** Büyük küçük harf ayrılmadığında birbirinin yerine geçen karakterler. */
type Twins = Map<number, number[]>;
let plainTwins: Twins | undefined;
let unicodeTwins: Twins | undefined;

function group(max: number, canon: (code: number) => number): Twins {
  const classes = new Map<number, number[]>();
  for (let code = 0; code <= max; code++) {
    const key = canon(code);
    const members = classes.get(key);
    if (members) members.push(code);
    else classes.set(key, [code]);
  }
  const twins: Twins = new Map();
  for (const members of classes.values()) if (members.length > 1) for (const code of members) twins.set(code, members);
  return twins;
}

/** Unicode bayrağı yokken standarttaki Canonicalize. */
export function canonical(code: number): number {
  const upper = String.fromCharCode(code).toUpperCase();
  if (upper.length !== 1) return code;
  const other = upper.charCodeAt(0);
  return code >= 128 && other < 128 ? code : other;
}

function buildUnicodeTwins(): Twins {
  // Basit harf katlama tablosu dile açık değil, aday çiftler motorun kendisine sorulur.
  const parent = new Map<number, number>();
  const find = (code: number): number => {
    const up = parent.get(code) ?? code;
    return up === code ? code : find(up);
  };
  for (let code = 0; code <= 0x1ffff; code++) {
    if (code >= 0xd800 && code <= 0xdfff) continue;
    const text = String.fromCodePoint(code);
    const lower = text.toLowerCase();
    const upper = text.toUpperCase();
    if (lower === text && upper === text) continue;
    let probe: RegExp | undefined;
    for (const other of [lower, upper, upper.toLowerCase(), lower.toUpperCase()]) {
      if (other === text || [...other].length !== 1) continue;
      probe ??= new RegExp(`^\\u{${code.toString(16)}}$`, 'iu');
      if (probe.test(other)) parent.set(find(code), find(other.codePointAt(0)!));
    }
  }
  const classes = new Map<number, Set<number>>();
  for (const code of new Set([...parent.keys(), ...parent.values()])) {
    const root = find(code);
    if (!classes.has(root)) classes.set(root, new Set([root]));
    classes.get(root)!.add(code);
  }
  const twins: Twins = new Map();
  for (const members of classes.values()) for (const code of members) twins.set(code, [...members]);
  return twins;
}

export function twinsOf(unicode: boolean): Twins {
  if (unicode) return (unicodeTwins ??= buildUnicodeTwins());
  return (plainTwins ??= group(0xffff, canonical));
}

/** `i` bayrağı altında kümenin gerçekte tuttuğu karakterler. */
export function fold(set: CharSet, unicode: boolean): CharSet {
  const extra: number[] = [];
  for (const [code, members] of twinsOf(unicode)) {
    if (has(set, code)) for (const other of members) if (!has(set, other)) extra.push(other, other);
  }
  return extra.length ? ranges(...set, ...extra) : set;
}

let everything: string | undefined;
const properties = new Map<string, CharSet>();

/** `\p{...}` kümesi. Tablo taşımamak için motorun kendisine sorulur. */
export function property(name: string): CharSet {
  const known = properties.get(name);
  if (known) return known;
  if (!everything) {
    const parts: string[] = [];
    for (let start = 0; start <= 0x10ffff; start += 0x1000) {
      if (start === 0xd000) continue;
      parts.push(String.fromCodePoint(...Array.from({ length: 0x1000 }, (_, i) => start + i)));
    }
    everything = parts.join('');
  }
  const codeAt = (index: number) => {
    if (index < 0xd000) return index;
    if (index < 0xf000) return index + 0x1000;
    return ((index - 0xf000) >> 1) + 0x10000;
  };
  const flat: number[] = [];
  for (const found of everything.matchAll(new RegExp(`\\p{${name}}+`, 'gu'))) {
    const end = found.index + found[0].length;
    let low = codeAt(found.index);
    const high = codeAt(end - 1);
    if (low < 0xd000 && high >= 0xe000) {
      flat.push(low, 0xcfff);
      low = 0xe000;
    }
    flat.push(low, high);
  }
  // Vekiller ve çevresi ayrı sorulur, yan yana gelince tek karaktere dönüşürler.
  const alone = new RegExp(`^\\p{${name}}$`, 'u');
  for (let code = 0xd000; code <= 0xdfff; code++) if (alone.test(String.fromCharCode(code))) flat.push(code, code);
  const set = ranges(...flat);
  properties.set(name, set);
  return set;
}
