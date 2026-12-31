import type { Graph } from './explore.ts';
import { TooBig } from './program.ts';

export interface Pump {
  /** Öncekinden (ya da baştan) buraya getiren harfler. */
  lead: number[];
  /** Yinelenen harfler. */
  word: number[];
  /** Aynı harflerin iki ayrı okunuşu: harf harf varılan durumlar. */
  readings: [number[], number[]];
}

export interface Ambiguity {
  exponential: boolean;
  /** Yinelenen metnin boyuna göre denenen adımın derecesi. */
  degree: number;
  pumps: Pump[];
  /** Son yinelemeden sonra varılan durum. */
  last: number;
}

interface Trace {
  from: number;
  letter: number;
}

/**
 * Bir metnin denenen okunuş sayısı iki yolla büyür (Weber ve Seidl, 1991):
 * bir durumdan kendisine aynı metinle iki ayrı yol varsa üstel,
 * iki ayrı döngü aynı metni okuyabiliyor ve birinden ötekine o metinle geçilebiliyorsa zincir boyu kadar dereceli.
 */
export class Ambiguities {
  readonly graph: Graph;
  private readonly component: Int32Array;
  private readonly members: number[][] = [];
  private readonly loops: number[] = [];
  private budget: number;
  /** Sorumlu döngü çiftleri, düzeltmenin ilerlemesini ölçmek için. */
  readonly spots = new Set<string>();
  /** Her çift için bulunan ilk metin ve okunuşları. */
  readonly pumps: Pump[] = [];

  constructor(graph: Graph, budget = 3_000_000) {
    this.graph = graph;
    this.budget = budget;
    this.component = new Int32Array(graph.configs.length).fill(-1);
    this.findComponents();
  }

  private spend(amount = 1): void {
    this.budget -= amount;
    if (this.budget < 0) throw new TooBig('belirsizlik araması sınırı aştı');
  }

  private findComponents(): void {
    const { next } = this.graph;
    const flat = next.map((byLetter) => [...new Set(byLetter.flat())]);
    const order = new Int32Array(next.length).fill(-1);
    const low = new Int32Array(next.length);
    const stack: number[] = [];
    let clock = 0;
    const work: [number, number][] = [[0, 0]];
    while (work.length) {
      const frame = work.at(-1)!;
      const [state, at] = frame;
      if (at === 0) {
        order[state] = low[state] = clock++;
        stack.push(state);
      }
      if (at < flat[state]!.length) {
        frame[1]++;
        const other = flat[state]![at]!;
        if (order[other] === -1) work.push([other, 0]);
        else if (this.component[other] === -1) low[state] = Math.min(low[state]!, order[other]!);
        continue;
      }
      work.pop();
      const parent = work.at(-1)?.[0];
      if (parent !== undefined) low[parent] = Math.min(low[parent]!, low[state]!);
      if (low[state] !== order[state]) continue;
      const id = this.members.length;
      const found: number[] = [];
      let member: number;
      do {
        member = stack.pop()!;
        this.component[member] = id;
        found.push(member);
      } while (member !== state);
      this.members.push(found);
      if (found.length > 1 || flat[state]!.includes(state)) this.loops.push(id);
    }
  }

  /** `from`dan `to`ya en kısa harf dizisi. */
  private path(from: number, to: number): number[] {
    if (from === to) return [];
    const trace = new Map<number, Trace>();
    const queue = [from];
    for (const state of queue) {
      this.spend();
      const byLetter = this.graph.next[state]!;
      for (let letter = 0; letter < byLetter.length; letter++) {
        for (const other of byLetter[letter]!) {
          if (other === from || trace.has(other)) continue;
          trace.set(other, { from: state, letter });
          if (other !== to) {
            queue.push(other);
            continue;
          }
          const word: number[] = [];
          for (let at = to; at !== from; ) {
            const step = trace.get(at)!;
            word.push(step.letter);
            at = step.from;
          }
          return word.reverse();
        }
      }
    }
    throw new Error('ulaşılamayan durum');
  }

  /** Bileşen içinde `from`dan `to`ya harfler ve geçilen durumlar. */
  private pathInside(from: number, to: number): { word: number[]; states: number[] } {
    const id = this.component[from]!;
    const trace = new Map<number, Trace>();
    const queue = [from];
    if (from === to) return { word: [], states: [] };
    for (const state of queue) {
      this.spend();
      const byLetter = this.graph.next[state]!;
      for (let letter = 0; letter < byLetter.length; letter++) {
        for (const other of byLetter[letter]!) {
          if (other === from || trace.has(other) || this.component[other] !== id) continue;
          trace.set(other, { from: state, letter });
          queue.push(other);
        }
      }
      if (trace.has(to)) break;
    }
    const word: number[] = [];
    const states: number[] = [];
    for (let at = to; at !== from; ) {
      const step = trace.get(at)!;
      word.push(step.letter);
      states.push(at);
      at = step.from;
    }
    return { word: word.reverse(), states: states.reverse() };
  }

  /** Her döngü bileşeni için en çok bir üstel tanık. */
  exponential(): Ambiguity[] {
    const found = this.loops.flatMap((id) => this.exponentialIn(id) ?? []);
    for (const { last, pumps } of found) {
      this.spots.add(`${this.graph.configs[last]!.pc}`);
      this.pumps.push(...pumps);
    }
    return found;
  }

  private exponentialIn(id: number): Ambiguity | undefined {
    const { next } = this.graph;
    const total = next.length;
    const trace = new Map<number, Trace>();
    const queue: number[] = [];
    const key = (a: number, b: number) => a * total + b;
    const finish = (end: number): Ambiguity => {
      const word: number[] = [];
      const left: number[] = [];
      const right: number[] = [];
      let at = end;
      while (at >= 0) {
        const step = trace.get(at)!;
        word.push(step.letter);
        left.push(Math.floor(at / total));
        right.push(at % total);
        at = step.from;
      }
      const origin = -at - 1;
      const back = this.pathInside(end % total, origin);
      return {
        exponential: true,
        degree: Infinity,
        last: origin,
        pumps: [
          {
            lead: this.path(0, origin),
            word: [...word.reverse(), ...back.word],
            readings: [
              [...left.reverse(), ...back.states],
              [...right.reverse(), ...back.states],
            ],
          },
        ],
      };
    };
    for (const state of this.members[id]!) {
      const byLetter = next[state]!;
      for (let letter = 0; letter < byLetter.length; letter++) {
        const inside = byLetter[letter]!.filter((other) => this.component[other] === id);
        for (let i = 0; i < inside.length; i++) {
          for (let j = i + 1; j < inside.length; j++) {
            const pair = key(inside[i]!, inside[j]!);
            if (trace.has(pair)) continue;
            trace.set(pair, { from: -state - 1, letter });
            if (inside[i] === inside[j]) return finish(pair);
            queue.push(pair);
          }
        }
      }
    }
    for (const pair of queue) {
      const a = next[Math.floor(pair / total)]!;
      const b = next[pair % total]!;
      for (let letter = 0; letter < a.length; letter++) {
        for (const left of a[letter]!) {
          if (this.component[left] !== id) continue;
          for (const right of b[letter]!) {
            this.spend();
            if (this.component[right] !== id) continue;
            const other = key(left, right);
            if (trace.has(other)) continue;
            trace.set(other, { from: pair, letter });
            if (left === right) return finish(other);
            queue.push(other);
          }
        }
      }
    }
    return undefined;
  }

  /** En uzun döngü zinciri. Yoksa regex her girdide doğrusal sürer. */
  polynomial(): Ambiguity | undefined {
    const reach = this.reachable();
    const links = new Map<number, { to: number; p: number; q: number; pump: Pump }[]>();
    for (const a of this.loops) {
      for (const b of this.loops) {
        if (a === b || !reach[a]!.has(b)) continue;
        const link = this.link(a, b, reach);
        if (!link) continue;
        this.spots.add(`${this.graph.configs[link.p]!.pc} ${this.graph.configs[link.q]!.pc}`);
        this.pumps.push(link.pump);
        links.set(a, [...(links.get(a) ?? []), { to: b, ...link }]);
      }
    }
    interface Chain {
      size: number;
      first?: { p: number; q: number; pump: Pump };
      rest?: Chain;
    }
    const best = new Map<number, Chain>();
    /** `from` bileşeninden sonra kurulabilecek en uzun zincir. */
    const longest = (from: number): Chain => {
      const known = best.get(from);
      if (known) return known;
      let top: Chain = { size: 0 };
      for (const [start, list] of links) {
        if (start !== from && !reach[from]!.has(start)) continue;
        for (const link of list) {
          const rest = longest(link.to);
          if (rest.size + 1 > top.size) top = { size: rest.size + 1, first: link, rest };
        }
      }
      best.set(from, top);
      return top;
    };
    let chain: Chain | undefined = longest(this.component[0]!);
    if (chain.size === 0) return undefined;
    const degree = chain.size + 1;
    const pumps: Pump[] = [];
    let at = 0;
    while (chain?.first) {
      const { p, q, pump } = chain.first;
      pumps.push({ ...pump, lead: this.path(at, p) });
      at = q;
      chain = chain.rest;
    }
    return { exponential: false, degree, pumps, last: at };
  }

  private reachable(): Set<number>[] {
    // Tarjan bileşenleri ters topolojik sırada verir: çocuklar hep hazırdır.
    const out: Set<number>[] = [];
    this.members.forEach((states, id) => {
      const set = new Set<number>();
      for (const state of states) {
        for (const other of this.graph.next[state]!.flat()) {
          const target = this.component[other]!;
          if (target === id) continue;
          set.add(target);
          for (const far of out[target]!) set.add(far);
        }
      }
      this.spend(set.size);
      out.push(set);
    });
    return out;
  }

  /** p döngüde kalırken, p'den q'ya geçerken ve q döngüde kalırken aynı metin okunabiliyor mu. */
  private link(a: number, b: number, reach: Set<number>[]): { p: number; q: number; pump: Pump } | undefined {
    const { next } = this.graph;
    const total = next.length;
    const between = (state: number) => {
      const id = this.component[state]!;
      return id === a || id === b || (reach[a]!.has(id) && reach[id]!.has(b));
    };
    for (const p of this.members[a]!) {
      for (const q of this.members[b]!) {
        const key = (x: number, y: number, z: number) => (x * total + y) * total + z;
        const start = key(p, p, q);
        const goal = key(p, q, q);
        const trace = new Map<number, Trace>();
        const queue = [start];
        for (const state of queue) {
          const z = state % total;
          const xy = Math.floor(state / total);
          const nx = next[Math.floor(xy / total)]!;
          const ny = next[xy % total]!;
          const nz = next[z]!;
          for (let letter = 0; letter < nx.length; letter++) {
            for (const x2 of nx[letter]!) {
              if (this.component[x2] !== a) continue;
              for (const z2 of nz[letter]!) {
                if (this.component[z2] !== b) continue;
                for (const y2 of ny[letter]!) {
                  this.spend();
                  if (!between(y2)) continue;
                  const other = key(x2, y2, z2);
                  if (trace.has(other) || other === start) continue;
                  trace.set(other, { from: state, letter });
                  if (other !== goal) {
                    queue.push(other);
                    continue;
                  }
                  const word: number[] = [];
                  const left: number[] = [];
                  const right: number[] = [];
                  for (let at = goal; at !== start; ) {
                    const step = trace.get(at)!;
                    word.push(step.letter);
                    left.push(Math.floor(at / total / total));
                    right.push(Math.floor(at / total) % total);
                    at = step.from;
                  }
                  return { p, q, pump: { lead: [], word: word.reverse(), readings: [left.reverse(), right.reverse()] } };
                }
              }
            }
          }
        }
      }
    }
    return undefined;
  }
}
