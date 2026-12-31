import { type Reason, explain, systemLang } from './messages.ts';
import { type CharSet, DIGIT, EMPTY, LINE, SPACE, WORD, fold, intersect, invert, minus, property, ranges, union } from './set.ts';

/** Kaynaktaki yeri. Düzeltmede üretilen düğümlerin yeri yoktur. */
interface Placed {
  from?: number;
  to?: number;
}

export type Node = Placed &
  (
    | { t: 'empty' }
    | { t: 'set'; set: CharSet; raw: string }
    | { t: 'seq'; items: Node[] }
    | { t: 'alt'; options: Node[] }
    | { t: 'group'; index: number; name?: string | undefined; body: Node }
    | { t: 'scope'; open: string; body: Node }
    | { t: 'repeat'; body: Node; min: number; max: number; lazy: boolean }
    | { t: 'edge'; kind: 'start' | 'end' | 'word' | 'notword'; raw: string; lines: boolean; word: CharSet }
    | { t: 'look'; behind: boolean; negate: boolean; body: Node }
    | { t: 'back'; groups: number[]; raw: string; fold: boolean }
  );

export interface Pattern {
  source: string;
  flags: string;
  body: Node;
  groups: number;
  unicode: boolean;
  /** En büyük karakter kodu. */
  max: number;
}

export class Unsupported extends Error {
  readonly reason: Reason;

  constructor(reason: Reason) {
    super(explain(reason, systemLang()));
    this.reason = reason;
  }
}

interface Mode {
  i: boolean;
  m: boolean;
  s: boolean;
}

const HEX = /^[\da-f]+$/i;
const CONTROL: Record<string, number> = { t: 9, n: 10, v: 11, f: 12, r: 13 };

class Reader {
  at = 0;
  groups = 0;
  readonly text: string;
  readonly unicode: boolean;
  readonly sets: boolean;
  readonly max: number;
  readonly total: number;
  readonly names = new Map<string, number[]>();
  mode: Mode;

  constructor(text: string, flags: string) {
    this.text = text;
    this.sets = flags.includes('v');
    this.unicode = this.sets || flags.includes('u');
    this.max = this.unicode ? 0x10ffff : 0xffff;
    this.mode = { i: flags.includes('i'), m: flags.includes('m'), s: flags.includes('s') };
    this.total = this.countGroups();
  }

  countGroups(): number {
    let count = 0;
    let depth = 0;
    for (let i = 0; i < this.text.length; i++) {
      const c = this.text[i];
      if (c === '\\') i++;
      else if (c === '[' && (depth === 0 || this.sets)) depth++;
      else if (c === ']' && depth > 0) depth--;
      else if (c === '(' && depth === 0) {
        const name = /^\(\?<([^=!>][^>]*)>/.exec(this.text.slice(i))?.[1];
        if (this.text[i + 1] === '?' && name === undefined) continue;
        count++;
        if (name !== undefined) this.names.set(name, [...(this.names.get(name) ?? []), count]);
      }
    }
    return count;
  }

  peek(what: string): boolean {
    return this.text.startsWith(what, this.at);
  }

  eat(what: string): boolean {
    if (!this.peek(what)) return false;
    this.at += what.length;
    return true;
  }

  code(): number {
    const code = this.unicode ? this.text.codePointAt(this.at)! : this.text.charCodeAt(this.at);
    this.at += code > 0xffff ? 2 : 1;
    return code;
  }

  alternatives(): Node {
    const from = this.at;
    const options = [this.sequence()];
    while (this.eat('|')) options.push(this.sequence());
    return options.length === 1 ? options[0]! : { t: 'alt', options, from, to: this.at };
  }

  sequence(): Node {
    const from = this.at;
    const items: Node[] = [];
    while (this.at < this.text.length && !this.peek('|') && !this.peek(')')) items.push(this.term());
    if (items.length === 1) return items[0]!;
    return items.length ? { t: 'seq', items, from, to: this.at } : { t: 'empty', from, to: from };
  }

  term(): Node {
    const from = this.at;
    const atom = this.atom();
    atom.from ??= from;
    atom.to ??= this.at;
    const count = /^(?:[*+?]|\{(\d+(?!\d))(,?)(\d*)\})/.exec(this.text.slice(this.at, this.at + 40));
    if (!count) return atom;
    this.at += count[0].length;
    const lazy = this.eat('?');
    const [whole, low, comma, high] = count;
    let min = whole === '+' ? 1 : 0;
    let max = whole === '?' ? 1 : Infinity;
    if (low !== undefined) {
      min = Number(low);
      max = high ? Number(high) : comma ? Infinity : min;
    }
    return { t: 'repeat', body: atom, min, max, lazy, from, to: this.at };
  }

  atom(): Node {
    const from = this.at;
    if (this.eat('(')) return this.parens();
    if (this.eat('^')) return { t: 'edge', kind: 'start', raw: '^', lines: this.mode.m, word: EMPTY };
    if (this.eat('$')) return { t: 'edge', kind: 'end', raw: '$', lines: this.mode.m, word: EMPTY };
    if (this.eat('.')) return { t: 'set', set: this.mode.s ? ranges(0, this.max) : invert(LINE, this.max), raw: '.' };
    if (this.eat('[')) {
      const set = this.charClass();
      return { t: 'set', set, raw: this.text.slice(from, this.at) };
    }
    if (this.eat('\\')) {
      if (this.peek('b') || this.peek('B')) {
        const kind = this.peek('b') ? 'word' : 'notword';
        this.at++;
        return { t: 'edge', kind, raw: kind === 'word' ? '\\b' : '\\B', lines: false, word: this.word() };
      }
      const back = this.reference();
      if (back) return { t: 'back', groups: back, raw: this.text.slice(from, this.at), fold: this.mode.i };
      const set = this.folded(this.escape(false));
      return { t: 'set', set, raw: this.text.slice(from, this.at) };
    }
    const code = this.code();
    return { t: 'set', set: this.folded(ranges(code, code)), raw: this.text.slice(from, this.at) };
  }

  word(): CharSet {
    return this.unicode && this.mode.i ? fold(WORD, true) : WORD;
  }

  folded(set: CharSet): CharSet {
    return this.mode.i ? fold(set, this.unicode) : set;
  }

  parens(): Node {
    const inside = (): Node => {
      const mode = this.mode;
      const body = this.alternatives();
      this.at++;
      this.mode = mode;
      return body;
    };
    if (this.eat('?:')) return { t: 'scope', open: '(?:', body: inside() };
    if (this.eat('?=')) return { t: 'look', behind: false, negate: false, body: inside() };
    if (this.eat('?!')) return { t: 'look', behind: false, negate: true, body: inside() };
    if (this.eat('?<=')) return { t: 'look', behind: true, negate: false, body: inside() };
    if (this.eat('?<!')) return { t: 'look', behind: true, negate: true, body: inside() };
    if (this.eat('?<')) {
      const end = this.text.indexOf('>', this.at);
      const name = this.text.slice(this.at, end);
      this.at = end + 1;
      const index = ++this.groups;
      return { t: 'group', index, name, body: inside() };
    }
    const change = /^\?([ims]*)(?:-([ims]*))?:/.exec(this.text.slice(this.at, this.at + 12));
    if (change) {
      this.at += change[0].length;
      const outer = this.mode;
      const mode = { ...outer };
      for (const flag of change[1]!) mode[flag as keyof Mode] = true;
      for (const flag of change[2] ?? '') mode[flag as keyof Mode] = false;
      this.mode = mode;
      const body = inside();
      this.mode = outer;
      return { t: 'scope', open: `(${change[0]}`, body };
    }
    const index = ++this.groups;
    return { t: 'group', index, body: inside() };
  }

  /** `\1` ve `\k<ad>`; değilse yerinden oynamaz. */
  reference(): number[] | undefined {
    const digits = /^[1-9]\d*/.exec(this.text.slice(this.at, this.at + 12))?.[0];
    if (digits && (this.unicode || Number(digits) <= this.total)) {
      this.at += digits.length;
      return [Number(digits)];
    }
    if (this.peek('k<') && (this.unicode || this.names.size > 0)) {
      const end = this.text.indexOf('>', this.at);
      const name = this.text.slice(this.at + 2, end);
      this.at = end + 1;
      return this.names.get(name) ?? [];
    }
    return undefined;
  }

  hex(length: number): number | undefined {
    const digits = this.text.slice(this.at, this.at + length);
    if (digits.length !== length || !HEX.test(digits)) return undefined;
    this.at += length;
    return Number.parseInt(digits, 16);
  }

  /** Ters bölüden sonrası. */
  escape(inClass: boolean): CharSet {
    const c = this.text[this.at]!;
    const one = (code: number): CharSet => ranges(code, code);
    const all = (set: CharSet): CharSet => invert(set, this.max);
    if ('dDsSwW'.includes(c)) {
      this.at++;
      if (c === 'd') return DIGIT;
      if (c === 'D') return all(DIGIT);
      if (c === 's') return SPACE;
      if (c === 'S') return all(SPACE);
      return c === 'w' ? this.word() : all(this.word());
    }
    if (this.unicode && (c === 'p' || c === 'P')) {
      const end = this.text.indexOf('}', this.at);
      const name = this.text.slice(this.at + 2, end);
      this.at = end + 1;
      try {
        const set = property(name);
        return c === 'p' ? set : all(set);
      } catch {
        throw new Unsupported('string-sets');
      }
    }
    this.at++;
    if (c in CONTROL) return one(CONTROL[c]!);
    if (c === 'b' && inClass) return one(8);
    if (c === '-' && inClass) return one(0x2d);
    if (c === 'c') {
      const letter = this.text[this.at] ?? '';
      if (/[a-z]/i.test(letter) || (inClass && !this.unicode && /[\d_]/.test(letter))) {
        this.at++;
        return one(letter.charCodeAt(0) % 32);
      }
      this.at--;
      return one(0x5c);
    }
    if (c === 'x') return one(this.hex(2) ?? 0x78);
    if (c === 'u') {
      if (this.unicode && this.eat('{')) {
        const end = this.text.indexOf('}', this.at);
        const code = Number.parseInt(this.text.slice(this.at, end), 16);
        this.at = end + 1;
        return one(code);
      }
      const high = this.hex(4);
      if (high === undefined) return one(0x75);
      if (this.unicode && high >= 0xd800 && high <= 0xdbff && this.peek('\\u')) {
        const back = this.at;
        this.at += 2;
        const low = this.hex(4);
        if (low !== undefined && low >= 0xdc00 && low <= 0xdfff) return one((high - 0xd800) * 0x400 + low - 0xdc00 + 0x10000);
        this.at = back;
      }
      return one(high);
    }
    if (c >= '0' && c <= '7') {
      const digits = /^(?:[0-3][0-7]{0,2}|[4-7][0-7]?)/.exec(this.text.slice(this.at - 1, this.at + 2))![0];
      this.at += digits.length - 1;
      return one(Number.parseInt(digits, 8));
    }
    this.at--;
    return one(this.code());
  }

  charClass(): CharSet {
    const negate = this.eat('^');
    const set = this.folded(this.sets ? this.setExpression() : this.plainClass());
    return negate ? invert(set, this.max) : set;
  }

  plainClass(): CharSet {
    const parts: CharSet[] = [];
    const member = (): CharSet => {
      if (this.eat('\\')) return this.escape(true);
      const code = this.code();
      return ranges(code, code);
    };
    const single = (set: CharSet) => set.length === 2 && set[0] === set[1];
    while (!this.eat(']')) {
      const low = member();
      if (this.peek('-') && this.text[this.at + 1] !== ']') {
        const dash = this.at++;
        const high = member();
        if (single(low) && single(high)) parts.push(ranges(low[0]!, high[0]!));
        else {
          // `[\w-a]`: tire aralık kurmaz, kendisidir.
          this.at = dash;
          parts.push(low);
        }
      } else parts.push(low);
      if (this.peek('-') && !single(low)) {
        this.at++;
        parts.push(ranges(0x2d, 0x2d));
      }
    }
    return parts.length ? union(...parts) : EMPTY;
  }

  setExpression(): CharSet {
    let set: CharSet = EMPTY;
    let first = true;
    const operand = (): CharSet => {
      if (this.eat('[')) {
        const negate = this.eat('^');
        const inner = this.folded(this.setExpression());
        return negate ? invert(inner, this.max) : inner;
      }
      if (this.eat('\\q{')) {
        const end = this.text.indexOf('}', this.at);
        const words = this.text.slice(this.at, end).split('|');
        this.at = end + 1;
        if (words.some((word) => [...word].length !== 1)) throw new Unsupported('string-sets');
        return this.folded(union(...words.map((word) => ranges(word.codePointAt(0)!, word.codePointAt(0)!))));
      }
      if (this.eat('\\')) return this.escape(true);
      const code = this.code();
      return ranges(code, code);
    };
    while (!this.eat(']')) {
      if (!first && this.eat('--')) {
        set = minus(this.folded(set), this.folded(operand()));
        continue;
      }
      if (!first && this.eat('&&')) {
        set = intersect(this.folded(set), this.folded(operand()));
        continue;
      }
      const low = operand();
      if (this.peek('-') && !this.peek('--') && low.length === 2 && low[0] === low[1]) {
        this.at++;
        const high = operand();
        set = union(set, ranges(low[0]!, high[0]!));
      } else set = union(set, low);
      first = false;
    }
    return set;
  }
}

/** Geçersiz regex'te motorun kendi SyntaxError'ı atılır. */
export function parse(source: string, flags = ''): Pattern {
  new RegExp(source, flags);
  const reader = new Reader(source, flags);
  const body = reader.alternatives();
  return { source, flags, body, groups: reader.total, unicode: reader.unicode, max: reader.max };
}

export function children(node: Node): Node[] {
  switch (node.t) {
    case 'seq':
      return node.items;
    case 'alt':
      return node.options;
    case 'group':
    case 'scope':
    case 'repeat':
    case 'look':
      return [node.body];
    default:
      return [];
  }
}

export function withChildren(node: Node, next: Node[]): Node {
  switch (node.t) {
    case 'seq':
      return { ...node, items: next };
    case 'alt':
      return { ...node, options: next };
    case 'group':
    case 'scope':
    case 'repeat':
    case 'look':
      return { ...node, body: next[0]! };
    default:
      return node;
  }
}

/** Boş metni de tutabilir mi. */
export function nullable(node: Node): boolean {
  switch (node.t) {
    case 'set':
      return false;
    case 'seq':
      return node.items.every(nullable);
    case 'alt':
      return node.options.some(nullable);
    case 'group':
    case 'scope':
      return nullable(node.body);
    case 'repeat':
      return node.min === 0 || nullable(node.body);
    default:
      return true;
  }
}

export function groupsIn(node: Node): number[] {
  const inner = children(node).flatMap(groupsIn);
  return node.t === 'group' ? [node.index, ...inner] : inner;
}
