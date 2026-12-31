import { type Node, type Pattern, children, groupsIn } from './parse.ts';
import { print } from './print.ts';
import { type Alphabet, type Op, type Program, TooBig, alphabetOf, compile } from './program.ts';
import { type CharSet, LINE } from './set.ts';

/**
 * İki regex'in her metinde aynı yerde aynı grupları yakaladığını kanıtlar ya da ayrıldıkları metni verir.
 *
 * Geri izleyen motorun sonucu, bütün yolları öncelik sırasıyla yan yana yürütünce de aynıdır (Pike, 1987).
 * İki makine aynı metinde birlikte yürütülür. Yolların yazmaçları (grup başları ve sonları) konum tutar,
 * konumlar sınırsızdır ama yalnızca hangilerinin birbirine eşit olduğu önemlidir: ikisi ancak aynı adımda yazıldıysa eşittir.
 * Böylece ortak durum sayısı sonlu kalır ve hepsi gezilir.
 *
 * Uzun bakınmaların tutup tutmadığı bilinmez, ama aynı bakınma aynı yerde ikisi için de aynı sonucu verir:
 * iki sonuç da denenir. Bu yüzden bakınmalı regexlerde eşitlik kanıtlanabilir, fark kanıtlanamaz.
 *
 * Yalnızca ilk eşleşme değil, art arda bulunanların hepsi karşılaştırılır: split `g` olmadan da öyle çalışır.
 * Elle verilen `lastIndex` kapsam dışıdır.
 */
export type Equality =
  | { kind: 'equal'; states: number }
  | { kind: 'different'; text: string }
  | { kind: 'unknown'; reason: string };

/** Yol: beklediği komut ve yazmaçları. Yazmaç 0 ise yazılmamış. */
interface Thread {
  pc: number;
  slots: number[];
}

interface Side {
  threads: Thread[];
  /** Şimdiye kadarki en öncelikli eşleşme. */
  best: number[] | undefined;
}

const EDGE = -1;

class Machine {
  readonly ops: Op[];
  readonly tables: (Uint8Array | undefined)[];
  private readonly blank: number[];
  /** Komutun bakınması `looks` içinde kaçıncı. */
  private readonly lookIds: number[];

  constructor(program: Program, alphabet: Alphabet, looks: string[]) {
    this.ops = program.ops;
    this.lookIds = program.ops.map((op) => (op.op === 'look' ? looks.indexOf(lookKey(op)) : -1));
    this.blank = new Array<number>((program.groups + 1) * 2).fill(0);
    const known = new Map<CharSet, Uint8Array>();
    this.tables = program.ops.map((op) => {
      const set = op.op === 'set' || op.op === 'near' ? op.set : op.op === 'edge' ? (op.word.length ? op.word : op.lines ? LINE : undefined) : undefined;
      if (!set) return undefined;
      let table = known.get(set);
      if (!table) known.set(set, (table = alphabet.table(set)));
      return table;
    });
  }

  private passes(pc: number, before: number, after: number): boolean {
    const op = this.ops[pc]!;
    const holds = (letter: number) => letter !== EDGE && this.tables[pc]![letter] === 1;
    if (op.op === 'near') return holds(op.behind ? before : after) !== op.negate;
    if (op.op !== 'edge') return true;
    if (op.kind === 'start') return before === EDGE || (op.lines && holds(before));
    if (op.kind === 'end') return after === EDGE || (op.lines && holds(after));
    return (holds(before) !== holds(after)) === (op.kind === 'word');
  }

  /** `now`: bu konumun adı, `truth`: burada tutan bakınmalar. `letter` okunamadan kalan yollar düşer. */
  step(side: Side, before: number, letter: number, now: number, truth: number): Side {
    const threads: Thread[] = [];
    const taken = new Set<number>();
    let best = side.best;

    const seen = new Set<string>();
    /** Eşleşme bulunduysa `true`: daha düşük öncelikli yollar denenmez. */
    const follow = (pc: number, slots: number[], marks: bigint): boolean => {
      for (;;) {
        const key = `${pc},${marks}`;
        if (seen.has(key)) return false;
        seen.add(key);
        const op = this.ops[pc]!;
        switch (op.op) {
          case 'set':
            if (letter !== EDGE && this.tables[pc]![letter] && !taken.has(pc)) {
              taken.add(pc);
              threads.push({ pc: pc + 1, slots });
            }
            return false;
          case 'match':
            best = slots;
            return true;
          case 'jump':
            pc = op.a;
            break;
          case 'split':
            if (follow(op.a, slots, marks)) return true;
            pc = op.b;
            break;
          case 'save':
            slots = slots.with(op.slot, now);
            pc++;
            break;
          case 'clear':
            slots = slots.slice();
            for (const group of op.groups) slots[group * 2] = slots[group * 2 + 1] = 0;
            pc++;
            break;
          case 'mark':
            marks |= 1n << BigInt(op.loop);
            pc++;
            break;
          case 'moved':
            if (marks & (1n << BigInt(op.loop))) return false;
            pc++;
            break;
          case 'edge':
          case 'near':
            if (!this.passes(pc, before, letter)) return false;
            pc++;
            break;
          case 'look':
            if ((truth >> this.lookIds[pc]!) % 2 === (op.negate ? 1 : 0)) return false;
            pc = op.next;
            break;
          default:
            throw new TooBig('geri başvuru için kanıt yapılamıyor');
        }
      }
    };
    for (const thread of side.threads) if (follow(thread.pc, thread.slots, 0n)) break;
    return { threads, best };
  }

  /** Bu yollardan biri eşleşirse `undefined`. */
  advance(pcs: number[], before: number, letter: number, truth: number): number[] | undefined {
    const side = this.step({ threads: pcs.map((pc) => ({ pc, slots: this.blank })), best: undefined }, before, letter, 0, truth);
    return side.best ? undefined : side.threads.map(({ pc }) => pc).sort((a, b) => a - b);
  }

  start(): Side {
    return { threads: [{ pc: 0, slots: this.blank }], best: undefined };
  }
}

const lookKey = (op: { behind: boolean; body: Node }) => `${op.behind ? '<' : ''}${print(op.body)}`;

const refers = (node: Node): boolean => node.t === 'back' || children(node).some(refers);

/** Konum adlarını ilk görülme sırasına çevirir; aynı eşitlikleri taşıyan durumlar aynı anahtarı alır. */
function normalize(sides: [Side, Side]): { sides: [Side, Side]; key: string; count: number } {
  const names = new Map<number, number>([[0, 0]]);
  const rename = (slots: number[]) =>
    slots.map((name) => {
      let short = names.get(name);
      if (short === undefined) names.set(name, (short = names.size));
      return short;
    });
  const key: string[] = [];
  const next = sides.map((side) => {
    const threads = side.threads.map(({ pc, slots }) => {
      const renamed = rename(slots);
      key.push(`${pc}:${renamed}`);
      return { pc, slots: renamed };
    });
    const best = side.best && rename(side.best);
    key.push(`=${best ?? ''}`);
    return { threads, best };
  }) as [Side, Side];
  return { sides: next, key: key.join(' '), count: names.size };
}

export function equal(a: Pattern, b: Pattern, limit = 20_000): Equality {
  if (a.groups !== b.groups) return { kind: 'unknown', reason: 'grup sayıları farklı' };
  try {
    return explore(a, b, limit);
  } catch (error) {
    if (error instanceof TooBig) return { kind: 'unknown', reason: error.message };
    throw error;
  }
}

function explore(a: Pattern, b: Pattern, limit: number): Equality {
  const programs = [compile(a, a.body, { limit: 4000 }), compile(b, b.body, { limit: 4000 })] as const;
  const sets = programs.flatMap(({ ops }) =>
    ops.flatMap((op) => {
      if (op.op === 'set' || op.op === 'near') return [op.set];
      return op.op === 'edge' ? [op.word, op.lines ? LINE : []] : [];
    }),
  );
  const alphabet = alphabetOf([...new Set(sets)], a.max);
  const looks = [
    ...new Set(
      programs.flatMap(({ ops }) =>
        ops.flatMap((op) => {
          if (op.op !== 'look') return [];
          if (groupsIn(op.body).length || refers(op.body)) throw new TooBig('bakınma içinde grup varken kanıt yapılamıyor');
          return [lookKey(op)];
        }),
      ),
    ),
  ];
  if (looks.length > 4) throw new TooBig('kanıt için çok fazla bakınma var');
  const left = new Machine(programs[0], alphabet, looks);
  const right = new Machine(programs[1], alphabet, looks);

  interface State {
    sides: [Side, Side];
    count: number;
    before: number;
    from: number;
    /** Önceki eşleşmeyi uzatabilecek yollar. Eşleşselerdi arama buradan başlamazdı, öyleyse tutmayacaklar. */
    banned: number[];
  }
  const guarded = [...left.ops, ...right.ops].some((op) => op.op === 'edge' || op.op === 'near');
  const states: State[] = [];
  const seen = new Set<string>();
  const add = (sides: [Side, Side], before: number, from: number, banned: number[]) => {
    const normal = normalize(sides);
    const key = `${guarded ? before : 0} ${normal.key} ${banned}`;
    if (seen.has(key)) return;
    seen.add(key);
    states.push({ sides: normal.sides, count: normal.count, before, from, banned });
  };
  const fresh = (): [Side, Side] => [left.start(), right.start()];
  const step = (sides: [Side, Side], before: number, letter: number, now: number, truth: number): [Side, Side] => [
    left.step(sides[0], before, letter, now, truth),
    right.step(sides[1], before, letter, now, truth),
  ];
  const differ = (sides: [Side, Side]) => `${sides[0].best}` !== `${sides[1].best}`;
  const witness = (last: number): Equality => {
    if (looks.length) return { kind: 'unknown', reason: 'uzun bakınma yüzünden fark kesinleştirilemiyor' };
    const letters: number[] = [];
    for (let at = last; states[at]!.from >= 0; at = states[at]!.from) letters.push(states[at]!.before);
    return { kind: 'different', text: String.fromCodePoint(...letters.reverse().map((letter) => alphabet.sample(letter))) };
  };
  add(fresh(), EDGE, -1, []);

  for (let i = 0; i < states.length; i++) {
    if (states.length > limit) throw new TooBig('kanıt için gezilecek durum çok fazla');
    const { sides, count, before, banned } = states[i]!;
    for (let truth = 0; truth < 2 ** looks.length; truth++) {
      // Metin burada bitebilir.
      if (left.advance(banned, before, EDGE, truth)) {
        const ends = step(sides, before, EDGE, count, truth);
        if (differ(ends)) return witness(i);
        const found = ends[0].best;
        if (found?.[1] === count && found[0] !== count && differ(step(fresh(), before, EDGE, count, truth))) return witness(i);
      }
      for (let letter = 0; letter < alphabet.size; letter++) {
        const still = left.advance(banned, before, letter, truth);
        if (!still) continue;
        const next = step(sides, before, letter, count, truth);
        if (next[0].threads.length + next[1].threads.length > 0 || differ(next)) add(next, letter, i, still);
        const found = next[0].best;
        if (found?.[1] !== count) continue;
        // Eşleşme burada bitti sayılırsa sonraki arama buradan, boşsa bir harf sonradan başlar.
        const longer = [...new Set([...still, ...next[0].threads.map(({ pc }) => pc)])].sort((x, y) => x - y);
        add(found[0] === count ? fresh() : step(fresh(), before, letter, count, truth), letter, i, longer);
      }
    }
  }
  return { kind: 'equal', states: states.length };
}
