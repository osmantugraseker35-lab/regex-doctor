import { type Reason, explain, systemLang } from './messages.ts';
import { type Node, type Pattern, children, groupsIn, nullable, withChildren } from './parse.ts';
import { type CharSet, LINE, fold, has, ranges } from './set.ts';

/**
 * Geri izlemeli makinenin komutları. Çatalda önce `a` denenir, tutmazsa `b`:
 * JavaScript motorlarının deneme sırası budur, analiz de kanıt da bu sıraya dayanır.
 */
export type Op =
  | { op: 'set'; set: CharSet; step: 1 | -1; node: Node | undefined }
  | { op: 'split'; a: number; b: number }
  | { op: 'jump'; a: number }
  | { op: 'save'; slot: number }
  | { op: 'clear'; groups: number[] }
  | { op: 'mark'; loop: number }
  | { op: 'moved'; loop: number }
  | { op: 'edge'; kind: 'start' | 'end' | 'word' | 'notword'; lines: boolean; word: CharSet }
  | { op: 'near'; behind: boolean; negate: boolean; set: CharSet }
  | { op: 'look'; negate: boolean; behind: boolean; endless: boolean; next: number; body: Node }
  | { op: 'back'; groups: number[]; fold: boolean; step: 1 | -1 }
  /** Buradan geçen yolun gerçekte var olduğu kesin değil, yalnızca gevşek derlemede. */
  | { op: 'doubt' }
  | { op: 'done' }
  | { op: 'match' };

export interface Program {
  ops: Op[];
  groups: number;
  loops: number;
  unicode: boolean;
  max: number;
  alphabet: Alphabet;
  /** İçinde başka döngü olan döngülerin tur başlangıçları. */
  laps: Set<number>;
}

export class TooBig extends Error {
  readonly reason: Reason;

  constructor(reason: Reason) {
    super(explain(reason, systemLang()));
    this.reason = reason;
  }
}

/** Hiçbir kümenin ayırmadığı karakterler tek harf sayılır. */
export interface Alphabet {
  size: number;
  letter(code: number): number;
  /** Harfi gösteren karakter. */
  sample(letter: number): number;
  /** Kümedeki harfler. */
  table(set: CharSet): Uint8Array;
}

const NICE = [..."a0 !-_.,:/@<\"'=x1bAB#&;()[]{}|\\+*?^$%~`\n\t"].map((c) => c.charCodeAt(0));

export function alphabetOf(sets: CharSet[], max: number): Alphabet {
  const cuts = new Set([0]);
  for (const set of sets) {
    for (let i = 0; i < set.length; i += 2) {
      cuts.add(set[i]!);
      if (set[i + 1]! < max) cuts.add(set[i + 1]! + 1);
    }
  }
  const starts = [...cuts].sort((a, b) => a - b);
  const signatures: number[][] = starts.map(() => []);
  sets.forEach((set, k) => {
    let at = 0;
    for (let i = 0; i < set.length; i += 2) {
      while (starts[at]! < set[i]!) at++;
      while (at < starts.length && starts[at]! <= set[i + 1]!) signatures[at++]!.push(k);
    }
  });
  const ids = new Map<string, number>();
  const letters = signatures.map((signature) => {
    const key = signature.join();
    if (!ids.has(key)) ids.set(key, ids.size);
    return ids.get(key)!;
  });
  const letter = (code: number) => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (starts[mid]! <= code) low = mid;
      else high = mid - 1;
    }
    return letters[low]!;
  };
  const ascii = Array.from({ length: 128 }, (_, code) => letter(code));
  const samples: number[] = [];
  for (const code of NICE) samples[letter(code)] ??= code;
  for (let code = 0x21; code < 0x7f; code++) samples[ascii[code]!] ??= code;
  starts.forEach((code, i) => (samples[letters[i]!] ??= code));
  return {
    size: ids.size,
    letter: (code) => (code < 128 ? ascii[code]! : letter(code)),
    sample: (id) => samples[id]!,
    table: (set) => Uint8Array.from({ length: ids.size }, (_, id) => (has(set, samples[id]!) ? 1 : 0)),
  };
}

/** Döngüsüz gövdenin süresi girdiyle büyümez. */
function endless(node: Node): boolean {
  if (node.t === 'repeat') return node.max > 8 || endless(node.body);
  if (node.t === 'back') return true;
  if (node.t === 'seq') return node.items.some(endless);
  if (node.t === 'alt') return node.options.some(endless);
  if (node.t === 'group' || node.t === 'scope' || node.t === 'look') return endless(node.body);
  return false;
}

function foldSets(node: Node, unicode: boolean): Node {
  if (node.t === 'set') return { ...node, set: fold(node.set, unicode) };
  return withChildren(node, children(node).map((child) => foldSets(child, unicode)));
}

const looping = (node: Node): boolean => (node.t === 'repeat' && node.max > 1) || children(node).some(looping);

/** Bakınmanın gövdesi tek karakterse o karakterin kümesi. */
function single(node: Node): CharSet | undefined {
  if (node.t === 'set') return node.set;
  if (node.t === 'scope') return single(node.body);
  if (node.t === 'alt') {
    const sets = node.options.map(single);
    return sets.every((set) => set !== undefined) ? ranges(...sets.flat()) : undefined;
  }
  return undefined;
}

interface Options {
  limit?: number;
  /**
   * Analiz için derler: geri başvuru yerine grubun kendisi konur, bu sayıdan uzun sınırlı yinelemeler sınırsız sayılır.
   * Gerçekte olan her yol burada da vardır, tersi doğru olmayabilir.
   */
  loose?: number;
}

/**
 * Aramada başa tembel bir `[^]*?` eklenir: önce 0. karakterden, olmazsa 1.den başlanır.
 * Yapışkan (`y`) regex yalnızca verilen yerden başlar.
 */
export function compile(pattern: Pattern, body: Node, { limit = 20_000, loose }: Options = {}): Program {
  const ops: Op[] = [];
  let loops = 0;
  const laps = new Set<number>();
  const groupNodes = new Map<number, Node>();
  const opened = new Set<number>();
  const collect = (node: Node) => {
    if (node.t === 'group') groupNodes.set(node.index, node.body);
    children(node).forEach(collect);
  };
  if (loose !== undefined) collect(body);
  const emit = <T extends Op>(op: T): T => {
    if (ops.length >= limit) throw new TooBig('too-large');
    ops.push(op);
    return op;
  };

  const lap = (body: Node, step: 1 | -1) => {
    if (looping(body)) laps.add(ops.length);
    walk(body, step);
  };

  const star = (node: Node & { t: 'repeat' }, step: 1 | -1, inner: number[]) => {
    const fork = emit({ op: 'split', a: 0, b: 0 });
    const top = ops.length - 1;
    const loop = nullable(node.body) ? loops++ : -1;
    const entry = ops.length;
    if (inner.length) emit({ op: 'clear', groups: inner });
    if (loop >= 0) emit({ op: 'mark', loop });
    lap(node.body, step);
    if (loop >= 0) emit({ op: 'moved', loop });
    emit({ op: 'jump', a: top });
    [fork.a, fork.b] = node.lazy ? [ops.length, entry] : [entry, ops.length];
  };

  const walk = (node: Node, step: 1 | -1): void => {
    switch (node.t) {
      case 'empty':
        return;
      case 'set':
        emit({ op: 'set', set: node.set, step, node });
        return;
      case 'seq':
        for (const item of step === 1 ? node.items : node.items.toReversed()) walk(item, step);
        return;
      case 'alt': {
        const exits: { a: number }[] = [];
        node.options.forEach((option, i) => {
          if (i === node.options.length - 1) return walk(option, step);
          const fork = emit({ op: 'split', a: ops.length + 1, b: 0 });
          walk(option, step);
          exits.push(emit({ op: 'jump', a: 0 }));
          fork.b = ops.length;
        });
        for (const exit of exits) exit.a = ops.length;
        return;
      }
      case 'group':
        emit({ op: 'save', slot: node.index * 2 + (step === 1 ? 0 : 1) });
        walk(node.body, step);
        emit({ op: 'save', slot: node.index * 2 + (step === 1 ? 1 : 0) });
        return;
      case 'scope':
        walk(node.body, step);
        return;
      case 'repeat': {
        const inner = groupsIn(node.body);
        if (loose !== undefined && (node.min > loose || (node.max > loose && node.max !== Infinity))) {
          emit({ op: 'doubt' });
          // Zorunlu turlar boş da geçilebilir, `(a?){30}` içinde hangilerinin dolu olduğu C(30, k) ayrı yoldur.
          const twice = node.min > loose && nullable(node.body);
          const body: Node = twice ? { t: 'alt', options: [node.body, node.body] } : node.body;
          walk({ ...node, body, min: Math.min(node.min, loose), max: Infinity }, step);
          return;
        }
        for (let i = 0; i < node.min; i++) {
          if (inner.length && i > 0) emit({ op: 'clear', groups: inner });
          lap(node.body, step);
          // Gövde hiç komut üretmiyorsa milyon kez dönmenin anlamı yok.
          if (node.body.t === 'empty') break;
        }
        if (node.max === Infinity) {
          star(node, step, inner);
          return;
        }
        const exits: { a: number; b: number }[] = [];
        for (let i = node.min; i < node.max; i++) {
          const fork = emit({ op: 'split', a: 0, b: 0 });
          exits.push(fork);
          const entry = ops.length;
          const loop = nullable(node.body) ? loops++ : -1;
          if (inner.length) emit({ op: 'clear', groups: inner });
          if (loop >= 0) emit({ op: 'mark', loop });
          lap(node.body, step);
          if (loop >= 0) emit({ op: 'moved', loop });
          if (node.lazy) fork.b = entry;
          else fork.a = entry;
          if (node.body.t === 'empty') break;
        }
        for (const fork of exits) {
          if (node.lazy) fork.a = ops.length;
          else fork.b = ops.length;
        }
        return;
      }
      case 'edge':
        emit({ op: 'edge', kind: node.kind, lines: node.lines, word: node.word });
        return;
      case 'look': {
        const set = single(node.body);
        if (set) {
          emit({ op: 'near', behind: node.behind, negate: node.negate, set });
          return;
        }
        const look = emit({ op: 'look', negate: node.negate, behind: node.behind, endless: endless(node.body), next: 0, body: node.body });
        walk(node.body, node.behind ? -1 : 1);
        emit({ op: 'done' });
        look.next = ops.length;
        return;
      }
      case 'back':
        if (loose !== undefined) {
          emit({ op: 'doubt' });
          for (const index of node.groups) {
            const group = groupNodes.get(index);
            if (!group || opened.has(index)) continue;
            const fork = emit({ op: 'split', a: ops.length + 1, b: 0 });
            opened.add(index);
            walk(node.fold ? foldSets(group, pattern.unicode) : group, step);
            opened.delete(index);
            fork.b = ops.length;
          }
          return;
        }
        emit({ op: 'back', groups: node.groups, fold: node.fold, step });
        return;
    }
  };

  if (!pattern.flags.includes('y')) {
    emit({ op: 'split', a: 3, b: 1 });
    emit({ op: 'set', set: ranges(0, pattern.max), step: 1, node: undefined });
    emit({ op: 'jump', a: 0 });
  }
  emit({ op: 'save', slot: 0 });
  walk(body, 1);
  emit({ op: 'save', slot: 1 });
  emit({ op: 'match' });

  const sets = new Set(
    ops.flatMap((op) => {
      if (op.op === 'set' || op.op === 'near') return [op.set];
      if (op.op === 'edge') return op.word.length ? [op.word] : op.lines ? [LINE] : [];
      return [];
    }),
  );
  const alphabet = alphabetOf([...sets], pattern.max);
  if (alphabet.size > 400) throw new TooBig('too-many-sets');
  return { ops, groups: pattern.groups, loops, unicode: pattern.unicode, max: pattern.max, alphabet, laps };
}
