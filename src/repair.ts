import { type Rank, rank } from './check.ts';
import { equal } from './equal.ts';
import { type Node, type Pattern, Unsupported, children, nullable, parse, withChildren } from './parse.ts';
import { print, setSource } from './print.ts';
import { type CharSet, EMPTY, intersect, invert, minus, same, union } from './set.ts';

export interface Repair {
  source: string;
  /** Düzeltilmişinin derecesi, 1 ise süre girdiyle doğru orantılı. */
  degree: number;
  /** Eşdeğerlik kanıtında gezilen durum sayısı. */
  states: number;
}

type Loop = Node & { t: 'repeat' };

const isLoop = (node: Node | undefined): node is Loop => node?.t === 'repeat' && node.max === Infinity;
const seq = (...items: Node[]): Node => tidy({ t: 'seq', items });
const alt = (...options: Node[]): Node => ({ t: 'alt', options });
const repeat = (body: Node, min: number, max: number, lazy = false): Node => ({ t: 'repeat', body, min, max, lazy });
const optional = (body: Node, lazy = false): Node => repeat(body, 0, 1, lazy);

/** Yakalamayan parantezler atılır, yazdırırken gerektiği yere geri konur. */
function tidy(node: Node): Node {
  const inner = withChildren(node, children(node).map(tidy));
  if (inner.t === 'scope' && inner.open === '(?:') return inner.body;
  if (inner.t === 'seq') {
    const items = inner.items.flatMap((item) => (item.t === 'seq' ? item.items : item.t === 'empty' ? [] : [item]));
    if (items.length === 0) return { t: 'empty' };
    return items.length === 1 ? items[0]! : { t: 'seq', items };
  }
  if (inner.t === 'alt') {
    const options = inner.options.flatMap((option) => (option.t === 'alt' ? option.options : [option]));
    return options.length === 1 ? options[0]! : { t: 'alt', options };
  }
  if (inner.t === 'repeat' && inner.max === 0) return { t: 'empty' };
  if (inner.t === 'repeat' && inner.min === 1 && inner.max === 1) return inner.body;
  return inner;
}

/** Düğüm tek karakterlikse kümesi. */
function charsOf(node: Node | undefined): CharSet | undefined {
  if (node?.t === 'set') return node.set;
  if (node?.t === 'group') return charsOf(node.body);
  if (node?.t !== 'alt') return undefined;
  const sets = node.options.map(charsOf);
  return sets.every((set) => set !== undefined) ? union(...sets) : undefined;
}

/** Düğümün okuyabileceği ilk karakterler. */
function firstOf(node: Node): CharSet {
  switch (node.t) {
    case 'set':
      return node.set;
    case 'group':
    case 'scope':
    case 'repeat':
      return firstOf(node.body);
    case 'alt':
      return union(...node.options.map(firstOf));
    case 'seq': {
      const end = node.items.findIndex((item) => !nullable(item));
      return union(EMPTY, ...node.items.slice(0, end < 0 ? undefined : end + 1).map(firstOf));
    }
    default:
      return EMPTY;
  }
}

class Rules {
  readonly pattern: Pattern;
  /** Yalnızca bu yerlerdeki kümelere dokunan parçalar değiştirilir. */
  private hot: Set<number> | undefined;
  /** Yazarın kümeleri kendi yazdığı gibi kalır. */
  private readonly written: { set: CharSet; raw: string }[] = [];

  constructor(pattern: Pattern) {
    this.pattern = pattern;
    const collect = (node: Node) => {
      if (node.t === 'set') this.written.push(node);
      children(node).forEach(collect);
    };
    collect(pattern.body);
  }

  set(set: CharSet): Node {
    const raw = this.written.find((other) => same(other.set, set))?.raw ?? setSource(set, this.pattern);
    return { t: 'set', set, raw };
  }

  near(set: CharSet, behind: boolean): Node {
    return { t: 'look', behind, negate: true, body: this.set(set) };
  }

  /** İki kümenin birleşimi, yazarın yazdığı parçalarla. */
  private join(a: Node & { t: 'set' }, b: Node & { t: 'set' }): Node {
    const set = union(a.set, b.set);
    const plain = this.set(set) as Node & { t: 'set' };
    const inside = [a.raw, b.raw].map((raw) => (/^\[(?!\^)/.test(raw) ? raw.slice(1, -1) : /^(?:\w|\\.+)$/s.test(raw) ? raw : undefined));
    if (this.pattern.flags.includes('v') || inside.includes(undefined)) return plain;
    const raw = `[${inside.join('')}]`;
    return raw.length < plain.raw.length ? { t: 'set', set, raw } : plain;
  }

  private touches(node: Node): boolean {
    if (!this.hot) return true;
    return node.t === 'set' ? node.from !== undefined && this.hot.has(node.from) : children(node).some((child) => this.touches(child));
  }

  /** Regex'in tek değişiklikle varılan hâlleri. Doğru olmaları gerekmez, kanıtlayıcı eler. */
  candidates(body: Node, hot: Set<number> | undefined): Node[] {
    this.hot = hot;
    return [...this.everywhere(body, EMPTY), ...this.atStart(body)];
  }

  /** `follow`: içinde bulunulan döngüden sonra gelebilecek karakterler. */
  private at(node: Node, follow: CharSet): Node[] {
    if (node.t === 'repeat') return this.atRepeat(node);
    if (node.t === 'seq') return this.atSequence(node.items);
    if (node.t === 'alt') return this.atChoice(node.options, follow);
    return [];
  }

  private atRepeat(node: Loop): Node[] {
    const out: Node[] = [];
    const { body, min, max, lazy } = node;
    const set = charsOf(body);
    if (set && max === Infinity && !lazy) out.push(seq(node, this.near(set, false)));
    if (max !== Infinity) {
      // X{1,6} yerine (?:X{6}|X{1,5}(?!X))
      if (set && !lazy && max > min) out.push(alt(repeat(body, max, max), seq(repeat(body, min, max - 1), this.near(set, false))));
      return out;
    }
    // Bir turu her şeyi okuyabiliyorsa ikincisi gereksizdir
    if (!set && min <= 1) out.push(repeat(body, min, 1, lazy));

    const inner = body.t === 'group' ? body.body : body;
    const wrap = (next: Node): Node => (body.t === 'group' ? { ...body, body: next } : next);

    // (X+)+ yerine (X+)
    if (isLoop(inner) && inner.min <= 1) {
      const once = { ...inner, min: 1 };
      if (body.t === 'group') out.push(wrap(inner), wrap(once), optional(wrap(once), lazy));
      else out.push({ ...inner, min: Math.min(min, inner.min) });
    }
    // (?:X+|Y)* yerine (?:X|Y)*
    if (inner.t === 'alt' && inner.options.some((option) => isLoop(option) && option.min <= 1)) {
      const options = inner.options.map((option) => (isLoop(option) && option.min <= 1 ? option.body : option));
      out.push({ ...node, body: wrap(alt(...options)) });
    }
    if (inner.t !== 'seq') return out;
    const { items } = inner;
    // (?:A*B*)* yerine (?:A|B)*
    if (items.every((item) => nullable(item) && item.t === 'repeat')) {
      out.push({ ...node, body: wrap(alt(...items.map((item) => (item as Loop).body))) });
    }
    // (?:A+B*)* yerine (?:A(?:A|B)*)?
    if (isLoop(items[0]) && items.slice(1).every((item) => nullable(item) && item.t === 'repeat')) {
      const bodies = items.map((item) => (item as Loop).body);
      const rest = seq(bodies[0]!, repeat(alt(...bodies), 0, Infinity));
      out.push(min ? wrap(rest) : optional(wrap(rest)));
    }
    // (?:P T?)* yerine (?:P(?:T P)*T?)?, grup varsa (?:(?:P T)*(P T?))?
    const full = (item: Node): Node | undefined => {
      if (item.t === 'group') {
        const next = full(item.body);
        return next && { ...item, body: next };
      }
      if (item.t !== 'repeat' || item.min > 0) return undefined;
      return tidy({ ...item, min: 1 });
    };
    const plain = (item: Node): Node => (item.t === 'group' ? plain(item.body) : withChildren(item, children(item).map(plain)));
    const last = items.at(-1)!;
    const lastFull = full(last);
    const finish = (whole: Node) => out.push(min ? whole : optional(whole, lazy));
    if (lastFull) {
      const head = seq(...items.slice(0, -1));
      if (body.t === 'group') finish(seq(repeat(seq(plain(head), plain(lastFull)), 0, Infinity), body));
      else finish(seq(head, repeat(seq(lastFull, head), 0, Infinity), last));
    }
    const firstFull = full(items[0]!);
    if (firstFull && body.t !== 'group') {
      const tail = seq(...items.slice(1));
      finish(seq(items[0]!, tail, repeat(seq(firstFull, tail), 0, Infinity)));
      if (lastFull && items.length > 2) {
        // (?:S*X+S*)* yerine S*(?:X+(?:S+X+)*S*)?
        const middle = seq(...items.slice(1, -1));
        const whole = seq(middle, repeat(seq(lastFull, middle), 0, Infinity), last);
        out.push(seq(items[0]!, min ? whole : optional(whole)));
        finish(seq(items[0]!, whole));
      }
    }
    return out;
  }

  private atSequence(items: Node[]): Node[] {
    const out: Node[] = [];
    const swap = (at: number, remove: number, ...next: Node[]) => out.push(seq(...items.slice(0, at), ...next, ...items.slice(at + remove)));
    items.forEach((item, i) => {
      if (!items.slice(i, i + 3).some((near) => this.touches(near))) return;
      const next = items[i + 1];
      const loop = this.loopIn(item);
      if (!loop || !next) return;
      const set = charsOf(loop.node.body)!;
      const after = firstOf(seq(...items.slice(i + 1)));

      // X*F içinde X, F'yi okumasın: .*?, yerine [^,]*,
      if (intersect(set, after).length) {
        const rest = minus(set, after);
        if (rest.length) swap(i, 1, loop.put({ ...loop.node, lazy: false, body: this.set(rest) }));
        for (const code of [0x0a, 0x20]) {
          const less = minus(set, [code, code]);
          if (less.length && !same(less, set)) swap(i, 1, loop.put({ ...loop.node, body: this.set(less) }));
        }
      }
      const other = this.loopIn(next);
      if (other) {
        const second = charsOf(other.node.body)!;
        const min = loop.node.min + other.node.min;
        // (X*?)S*$ yerine ((?:X*[X\S])?)S*$: sondan geriye bakınca S dizisi bir kez taranır
        const solid = minus(set, second);
        if (loop.node.lazy && solid.length) {
          const upTo = seq({ ...loop.node, min: 0, lazy: false }, this.set(solid));
          if (loop.node.min === 0) swap(i, 1, loop.put(optional(upTo)));
          else swap(i, 1, loop.put(seq(loop.node.body, optional(upTo))));
        }
        // X*X* yerine X*
        if (same(set, second) && item.t !== 'group' && next.t !== 'group') swap(i, 2, { ...loop.node, min });
        // X*Y* içinde Y, X'in bıraktığı yerden başlar
        const start = minus(second, set);
        if (start.length && !same(start, second)) {
          const rest = seq(this.set(start), { ...other.node, min: Math.max(0, other.node.min - 1) });
          swap(i + 1, 1, other.put(other.node.min ? rest : optional(rest)));
          if (other.node.min === 0) swap(i + 1, 1, optional(other.put(rest)));
        } else if (!start.length && other.node.min === 0) swap(i + 1, 1);
      }
      // X*Q?X* yerine X*(?:QX*)?
      const third = items[i + 2] && this.loopIn(items[i + 2]!);
      if (third && next.t === 'repeat' && next.min === 0) {
        const middle: Node = next.max === 1 ? next.body : { ...next, min: 1 };
        swap(i + 1, 2, optional(seq(middle, items[i + 2]!)));
        // X*Q?X+ yerine (?:X+(?:QX+)?|QX+)
        if (item === loop.node && items[i + 2] === third.node && third.node.min === 1 && loop.node.min <= 1) {
          const tail = seq(middle, third.node);
          const whole = alt(seq({ ...loop.node, min: 1 }, optional(tail)), tail);
          swap(i, 3, ...(loop.node.min ? [loop.node.body, whole] : [whole]));
        }
      }
    });
    return out;
  }

  /** `X*` ya da `(X*)`; `put` değişeni aynı kaba koyar. */
  private loopIn(node: Node): { node: Loop; put: (next: Node) => Node } | undefined {
    if (isLoop(node) && node.body.t !== 'group' && charsOf(node.body)) return { node, put: (next) => next };
    if (node.t !== 'group') return undefined;
    const inner = this.loopIn(node.body);
    return inner && { node: inner.node, put: (next) => ({ ...node, body: inner.put(next) }) };
  }

  private atChoice(options: Node[], follow: CharSet): Node[] {
    const out: Node[] = [];
    options.forEach((option, i) => {
      if (!this.touches(option)) return;
      // [^()]|<<x>> yerine [^()]
      out.push(alt(...options.filter((_, k) => k !== i)));
      if (option.t === 'set') out.push(...this.apart(options, i, option.set, follow));
      const last = option.t === 'seq' ? option.items.at(-1)! : option;
      // \r\n?|[^] yerine \r\n|[^]
      if (last.t === 'repeat' && last.min === 0) {
        const full = { ...last, min: 1 };
        out.push(alt(...options.with(i, option.t === 'seq' ? seq(...option.items.with(-1, full)) : full)));
      }
      for (let k = i + 1; k < options.length; k++) {
        const [a, b] = [option, options[k]!];
        const rest = options.filter((_, j) => j !== k);
        if (a.t === 'set' && b.t === 'set') {
          rest[i] = this.join(a, b);
          out.push(alt(...rest));
        }
        // ab|ac yerine a(?:b|c)
        const [left, right] = [a.t === 'seq' ? a.items : [a], b.t === 'seq' ? b.items : [b]];
        if (k === i + 1 && print(left[0]!) === print(right[0]!) && left.length + right.length > 2) {
          rest[i] = seq(left[0]!, alt(seq(...left.slice(1)), seq(...right.slice(1))));
          out.push(alt(...rest));
        }
      }
    });
    return out;
  }

  /**
   * Aynı karakterle başlayan uzun seçenek varsa tek karakterlik seçenek onu bırakır: \\.|[^"] yerine \\.|[^"\\]
   * Uzunu okunamadığında ya da döngü hemen ardından bitecekse karakter yine tek başına okunur: \\(?![^"])
   */
  private apart(options: Node[], at: number, set: CharSet, follow: CharSet): Node[] {
    const out: Node[] = [];
    const without = (shared: CharSet, extra: Node[]) => {
      const kept = minus(set, shared);
      out.push(alt(...options.flatMap((option, i) => (i !== at ? [option] : kept.length ? [this.set(kept)] : [])), ...extra));
    };
    let all = EMPTY;
    const alone: Node[] = [];
    options.forEach((option, i) => {
      if (i === at) return;
      const [first, ...rest] = option.t === 'seq' ? option.items : [option];
      const shared = first!.t === 'set' ? intersect(set, first!.set) : EMPTY;
      if (!shared.length) return;
      const more = minus(firstOf(seq(...rest)), follow);
      const extra = rest.length ? [more.length ? seq(this.set(shared), this.near(more, false)) : this.set(shared)] : [];
      without(shared, []);
      if (extra.length) without(shared, extra);
      all = union(all, shared);
      alone.push(...extra);
    });
    if (alone.length > 1) without(all, alone);
    return out;
  }

  /**
   * Aramanın aynı dizinin ortasından yeniden başlamasını önler: \s+$ yerine (?<!\s)\s+$
   * Dizi boş da olabiliyorsa yalnızca kendisi korunur, çünkü önceki eşleşme boşlukta bitmiş olabilir:
   * \s*, yerine (?:(?<!\s)\s+)?,
   */
  private atStart(body: Node): Node[] {
    if (this.pattern.flags.includes('y')) return [];
    const guard = (option: Node): Node[] => {
      const items = option.t === 'seq' ? option.items : [option];
      if (items[0]!.t === 'look' || items[0]!.t === 'edge') return [];
      const sets: CharSet[] = [];
      const collect = (node: Node) => {
        const set = isLoop(node) ? charsOf(node.body) : undefined;
        if (set && !sets.some((other) => same(other, set))) sets.push(set);
        children(node).forEach(collect);
      };
      for (const item of items.slice(0, 3)) collect(item);
      const lead = this.loopIn(items[0]!);
      const skip: Node[] = [];
      if (lead?.node.min === 0 && !lead.node.lazy) {
        const run = seq(this.near(charsOf(lead.node.body)!, true), { ...lead.node, min: 1 });
        skip.push(seq(lead.put(optional(run)), ...items.slice(1)));
      }
      return skip.concat(sets.filter((set) => invert(set, this.pattern.max).length).map((set) => seq(this.near(set, true), option)));
    };
    if (body.t !== 'alt') return guard(body);
    return body.options.flatMap((option, i) => guard(option).map((next) => alt(...body.options.with(i, next))));
  }

  private everywhere(node: Node, follow: CharSet): Node[] {
    // Bakınmanın içi değişirse kanıt yapılamaz.
    if (node.t === 'look' || !this.touches(node)) return [];
    const parts = children(node);
    const after = (i: number): CharSet => {
      if (node.t !== 'seq') return follow;
      const rest = seq(...parts.slice(i + 1));
      return nullable(rest) ? union(firstOf(rest), follow) : firstOf(rest);
    };
    return [
      ...this.at(node, follow),
      ...parts.flatMap((part, i) => this.everywhere(part, after(i)).map((next) => withChildren(node, parts.with(i, next)))),
    ];
  }
}

interface Candidate extends Rank {
  source: string;
  pattern: Pattern;
  states: number;
}

const better = (a: Candidate, b: Candidate) => a.degree - b.degree || a.spots - b.spots || a.source.length - b.source.length;

/**
 * Kuralları art arda uygular. Her aday özgün regex'le karşılaştırılır, eşdeğerliği kanıtlanamayan atılır.
 * Doğrusal bir karşılık bulunamazsa derecesi en çok düşen döner.
 */
export function repair(pattern: Pattern, { time = 5000, tries = 600, depth = 5 } = {}): Repair | undefined {
  const until = performance.now() + time;
  // Süre yalnızca emniyet payı: sonuç makinenin hızına değil deneme sayısına bağlı olsun.
  const over = () => tries <= 0 || performance.now() > until;
  if (equal(pattern, pattern).kind !== 'equal') return undefined;
  const rules = new Rules(pattern);
  const first: Candidate = { source: pattern.source, pattern, states: 0, ...rank(pattern) };
  const seen = new Set([pattern.source, print(tidy(pattern.body))]);
  let level = [first];
  let best = first;
  for (let round = 0; round < depth && level.length && best.degree > 1; round++) {
    const ranked: Candidate[] = [];
    for (const parent of level) {
      for (const next of rules.candidates(tidy(parent.pattern.body), parent.hot)) {
        if (over()) break;
        const source = print(tidy(next));
        if (seen.has(source) || source.length > pattern.source.length * 3 + 40) continue;
        seen.add(source);
        tries--;
        let changed: Pattern;
        try {
          changed = parse(source, pattern.flags);
        } catch (error) {
          if (error instanceof SyntaxError || error instanceof Unsupported) continue;
          throw error;
        }
        const now = rank(changed);
        // İç içe döngüler tek yer sayılır, biri çözülünce sayı bir artabilir.
        const slack = now.degree === Infinity ? 1 : 0;
        if (now.degree < parent.degree || (now.degree === parent.degree && now.spots <= parent.spots + slack)) ranked.push({ source, pattern: changed, states: 0, ...now });
      }
    }
    // Kanıt pahalı: umut verenlerden başlanır, yeterince bulununca durulur.
    ranked.sort(better);
    const short = ranked.toSorted((a, b) => a.source.length - b.source.length);
    level = [];
    for (const candidate of new Set(ranked.flatMap((one, i) => [one, short[i]!]))) {
      if (level.length === 8 || over()) break;
      const proof = equal(pattern, candidate.pattern);
      if (proof.kind !== 'equal') continue;
      candidate.states = proof.states;
      level.push(candidate);
      if (candidate.degree === 1) break;
    }
    const top = level.toSorted(better)[0];
    if (top && top.degree < first.degree && better(top, best) < 0) best = top;
  }
  return best === first ? undefined : { source: best.source, degree: best.degree, states: best.states };
}
