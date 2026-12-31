import type { Program } from './program.ts';
import { TooBig } from './program.ts';
import { LINE } from './set.ts';

/** Girdinin başı ya da sonu. */
const EDGE = -1;

export interface Reach {
  /** Bir sonraki harfi bekleyen `set` komutları, denenme sırasıyla. Aynısı en çok iki kez. */
  targets: number[];
  /** Hedefe kesin var olan bir yolla mı ulaşıldı. */
  certain: boolean[];
  /** Harf okumadan eşleşme bitti; sıradaki hedefler hiç denenmez. */
  matched: boolean;
}

/** Harf okumadan gidilebilen yerler, önceki ve sonraki harfe göre. */
export class Walker {
  readonly program: Program;
  readonly tables: (Uint8Array | undefined)[];
  /** Kenar ve komşu koşullarının ayırt ettiği harf sınıfları. Son sınıf girdinin başı ve sonudur. */
  readonly kinds: Uint16Array;
  readonly edgeKind: number;
  private readonly kindSample: number[] = [];
  private readonly guards: (Uint8Array | undefined)[];
  private readonly cache = new Map<number, Reach>();
  private readonly live: Uint8Array;

  constructor(program: Program) {
    const { ops, alphabet } = program;
    this.program = program;
    this.tables = ops.map((op) => (op.op === 'set' ? alphabet.table(op.set) : undefined));
    this.guards = ops.map((op) => {
      if (op.op === 'near') return alphabet.table(op.set);
      if (op.op === 'edge') return op.word.length ? alphabet.table(op.word) : alphabet.table(op.lines ? LINE : []);
      return undefined;
    });
    const used = this.guards.filter((guard) => guard !== undefined);
    const ids = new Map<string, number>();
    this.kinds = Uint16Array.from({ length: alphabet.size }, (_, letter) => {
      const key = used.map((guard) => guard[letter]).join('');
      if (!ids.has(key)) {
        ids.set(key, ids.size);
        this.kindSample.push(letter);
      }
      return ids.get(key)!;
    });
    this.edgeKind = used.length ? ids.size : 0;
    this.live = this.findLive();
  }

  kindOf(letter: number): number {
    return letter === EDGE ? this.edgeKind : this.kinds[letter]!;
  }

  isLive(pc: number): boolean {
    return this.live[pc] === 1;
  }

  /** Eşleşmenin sonuna varabilen komutlar. */
  private findLive(): Uint8Array {
    const { ops } = this.program;
    const from: number[][] = ops.map(() => []);
    ops.forEach((op, pc) => {
      if (op.op === 'split') {
        from[op.a]!.push(pc);
        from[op.b]!.push(pc);
      } else if (op.op === 'jump') from[op.a]!.push(pc);
      else if (op.op === 'look') from[op.next]!.push(pc);
      else if (op.op !== 'done' && op.op !== 'match') from[pc + 1]!.push(pc);
    });
    const live = new Uint8Array(ops.length);
    const queue = ops.flatMap((op, pc) => (op.op === 'match' ? [pc] : []));
    for (const pc of queue) live[pc] = 1;
    for (let pc = queue.pop(); pc !== undefined; pc = queue.pop()) {
      for (const other of from[pc]!) {
        if (!live[other]) {
          live[other] = 1;
          queue.push(other);
        }
      }
    }
    return live;
  }

  passes(pc: number, before: number, after: number): boolean {
    const op = this.program.ops[pc]!;
    const guard = this.guards[pc]!;
    const sample = (kind: number) => (kind === this.edgeKind ? EDGE : this.kindSample[kind]!);
    const left = sample(before);
    const right = sample(after);
    const holds = (letter: number) => letter !== EDGE && guard[letter] === 1;
    if (op.op === 'near') return holds(op.behind ? left : right) !== op.negate;
    if (op.op !== 'edge') return true;
    if (op.kind === 'start') return left === EDGE || (op.lines && holds(left));
    if (op.kind === 'end') return right === EDGE || (op.lines && holds(right));
    return (holds(left) !== holds(right)) === (op.kind === 'word');
  }

  /** `pc`den `target` komutuna ilk iki yol: yolda yeni bir döngü turu başlıyor mu. */
  crossings(pc: number, target: number, before: number, after: number): boolean[] {
    const { ops, laps } = this.program;
    const found: boolean[] = [];
    const path = new Set<number>();
    let budget = 5000;
    const go = (at: number, crossed: boolean, last = -1): void => {
      if (found.length === 2 || budget-- <= 0) return;
      const op = ops[at]!;
      // Geriye atlayan, gövdenin başındaki iç döngüdür.
      const now = crossed || (laps.has(at) && last < at);
      const key = at * 2 + (now ? 1 : 0);
      if (path.has(key)) return;
      if (op.op === 'set') {
        if (at === target) found.push(now);
        return;
      }
      path.add(key);
      if (op.op === 'split') {
        go(op.a, now);
        go(op.b, now);
      } else if (op.op === 'jump') go(op.a, now, at);
      else if (op.op === 'look') go(op.next, now);
      else if (op.op !== 'match' && op.op !== 'done' && this.passes(at, before, after)) go(at + 1, now);
      path.delete(key);
    };
    go(pc, false);
    return found;
  }

  reach(pc: number, before: number, after: number): Reach {
    const kinds = this.edgeKind + 1;
    const key = (pc * kinds + before) * kinds + after;
    let known = this.cache.get(key);
    if (!known) {
      known = this.walk(pc, before, after);
      this.cache.set(key, known);
    }
    return known;
  }

  private walk(start: number, before: number, after: number): Reach {
    const { ops } = this.program;
    const memo = new Map<string, Reach>();
    const join = (a: Reach, b: Reach): Reach => {
      if (a.matched) return a;
      if (a.targets.length === 0) return b;
      const count = new Map<number, number>();
      const targets: number[] = [];
      const certain: boolean[] = [];
      for (const part of [a, b]) {
        part.targets.forEach((target, i) => {
          const seen = count.get(target) ?? 0;
          if (seen >= 2) return;
          count.set(target, seen + 1);
          targets.push(target);
          certain.push(part.certain[i]!);
        });
      }
      return { targets, certain, matched: b.matched };
    };
    const none: Reach = { targets: [], certain: [], matched: false };
    /** Kesin olmayan yolun eşleşmesi sıradakileri durdurmaz. */
    const doubt = (reach: Reach): Reach => ({ ...reach, certain: reach.certain.map(() => false), matched: false });

    const go = (pc: number, marks: bigint): Reach => {
      const op = ops[pc]!;
      switch (op.op) {
        case 'set':
          return { targets: [pc], certain: [true], matched: false };
        case 'match':
          return { targets: [], certain: [], matched: true };
        case 'done':
          return none;
        case 'jump':
          return go(op.a, marks);
        case 'mark':
          return go(pc + 1, marks | (1n << BigInt(op.loop)));
        case 'moved':
          return marks & (1n << BigInt(op.loop)) ? none : go(pc + 1, marks);
        case 'edge':
        case 'near':
          return this.passes(pc, before, after) ? go(pc + 1, marks) : none;
        case 'doubt':
        case 'back':
          return doubt(go(pc + 1, marks));
        case 'look': {
          const rest = doubt(go(op.next, marks));
          return op.behind ? rest : join(doubt(go(pc + 1, marks)), rest);
        }
        case 'split': {
          const key = `${pc},${marks}`;
          let known = memo.get(key);
          if (!known) {
            const first = go(op.a, marks);
            known = first.matched ? first : join(first, go(op.b, marks));
            memo.set(key, known);
          }
          return known;
        }
        default:
          return go(pc + 1, marks);
      }
    };
    return go(start, 0n);
  }
}

/**
 * Geri izleyen motorun denediği bir yolun durumu: yol `pc`de, kendisinden önce denenmiş yollar `rivals`te.
 * Öncekilerden biri eşleşirse motor durur, bu yol hiç denenmez. O yüzden rakipler de duruma dahildir.
 */
export interface Config {
  pc: number;
  before: number;
  certain: boolean;
  rivals: number[];
}

export class Graph {
  readonly walker: Walker;
  readonly configs: Config[] = [];
  /** `next[durum][harf]` = varılan durumlar, deneme sırasıyla. */
  readonly next: number[][][] = [];
  readonly prune: boolean;
  private readonly index = new Map<string, number>();
  private readonly failing = new Map<string, number[] | undefined>();

  constructor(program: Program, { prune, limit }: { prune: boolean; limit: number }) {
    this.walker = new Walker(program);
    this.prune = prune;
    this.add({ pc: 0, before: this.walker.edgeKind, certain: true, rivals: [] });
    for (let i = 0; i < this.configs.length; i++) {
      if (this.configs.length > limit) throw new TooBig('durum sayısı sınırı aştı');
      this.next.push(this.expand(this.configs[i]!));
    }
  }

  private add(config: Config): number {
    const key = `${config.pc}|${config.before}|${config.certain}|${config.rivals}`;
    let id = this.index.get(key);
    if (id === undefined) {
      id = this.configs.push(config) - 1;
      this.index.set(key, id);
    }
    return id;
  }

  private expand(config: Config): number[][] {
    const { walker } = this;
    const { size } = walker.program.alphabet;
    const out: number[][] = [];
    for (let letter = 0; letter < size; letter++) {
      const after = walker.kindOf(letter);
      const list: number[] = [];
      out.push(list);
      const rivals = this.advance(config.rivals, config.before, letter);
      if (!rivals) continue;
      const own = walker.reach(config.pc, config.before, after);
      const ahead = new Set(rivals);
      own.targets.forEach((target, i) => {
        if (!walker.tables[target]![letter]) return;
        const sure = config.certain && own.certain[i]!;
        const sorted = this.prune ? [...ahead].sort((a, b) => a - b) : [];
        if (!this.prune || this.failWord(sorted, after)) {
          list.push(this.add({ pc: target + 1, before: after, certain: sure, rivals: sorted }));
        }
        if (sure && walker.isLive(target)) ahead.add(target + 1);
      });
    }
    return out;
  }

  /** Rakipler harfi okuyunca nereye varır. Biri eşleştiyse `undefined`. */
  private advance(rivals: number[], before: number, letter: number): number[] | undefined {
    const { walker } = this;
    const after = walker.kindOf(letter);
    const out = new Set<number>();
    for (const pc of rivals) {
      const reach = walker.reach(pc, before, after);
      if (reach.matched) return undefined;
      reach.targets.forEach((target, i) => {
        if (reach.certain[i] && walker.tables[target]![letter] && walker.isLive(target)) out.add(target + 1);
      });
    }
    return [...out].sort((a, b) => a - b);
  }

  /** Bu yolların hiçbirinin eşleşmediği en kısa devam. Yoksa `undefined`: ne gelirse gelsin biri eşleşir. */
  failWord(rivals: number[], before: number): number[] | undefined {
    const { walker } = this;
    const key = `${before}|${rivals}`;
    if (this.failing.has(key)) return this.failing.get(key);
    const fails = (set: number[], kind: number) => set.every((pc) => !walker.reach(pc, kind, walker.edgeKind).matched);
    const seen = new Set([key]);
    let level: { set: number[]; kind: number; word: number[] }[] = [{ set: rivals, kind: before, word: [] }];
    let found: number[] | undefined;
    while (level.length && !found) {
      const deeper: typeof level = [];
      for (const { set, kind, word } of level) {
        if (fails(set, kind)) {
          found = word;
          break;
        }
        for (let letter = 0; letter < walker.program.alphabet.size; letter++) {
          const moved = this.advance(set, kind, letter);
          if (!moved) continue;
          const after = walker.kindOf(letter);
          const id = `${after}|${moved}`;
          if (seen.has(id)) continue;
          seen.add(id);
          deeper.push({ set: moved, kind: after, word: [...word, letter] });
        }
      }
      // Bulunamadıysa elenmez: yolun denendiğini varsaymak güvenli taraftır.
      if (seen.size > 1500) found ??= [];
      level = deeper;
    }
    this.failing.set(key, found);
    return found;
  }
}
