import type { Node, Pattern } from './parse.ts';
import { type CharSet, DIGIT, LINE, SPACE, WORD, fold, has, invert, minus, ranges, same, within } from './set.ts';

type Dialect = Pick<Pattern, 'flags' | 'unicode' | 'max'>;

function letter(code: number, flags: string): string {
  const known: Record<number, string> = { 9: '\\t', 10: '\\n', 11: '\\v', 12: '\\f', 13: '\\r' };
  if (known[code]) return known[code];
  if (code < 0x20 || (code >= 0x7f && code <= 0xa0)) return `\\x${code.toString(16).padStart(2, '0')}`;
  const text = String.fromCodePoint(code);
  if (code > 0xa0 && !/^[\p{L}\p{N}\p{P}\p{S}]$/u.test(text)) {
    return code > 0xffff ? `\\u{${code.toString(16)}}` : `\\u${code.toString(16).padStart(4, '0')}`;
  }
  const special = flags.includes('v') ? /[\\\]^\-/()[{}|&!#$%*+,.:;<=>?@`~]/ : /[\\\]^\-/]/;
  return special.test(text) ? `\\${text}` : text;
}

function members(set: CharSet, { flags, unicode }: Dialect): string {
  let rest = set;
  let text = '';
  const word = flags.includes('i') && unicode ? fold(WORD, true) : WORD;
  for (const [known, raw] of [[word, '\\w'], [DIGIT, '\\d'], [SPACE, '\\s']] as const) {
    if (within(known, set) && !within(known, minus(set, rest))) {
      text += raw;
      rest = minus(rest, known);
    }
  }
  if (flags.includes('i')) {
    const lower: number[] = [];
    for (let i = 0; i < rest.length; i += 2) {
      if (rest[i + 1]! - rest[i]! > 0x400) lower.push(rest[i]!, rest[i + 1]!);
      else {
        for (let code = rest[i]!; code <= rest[i + 1]!; code++) {
          const small = String.fromCodePoint(code).toLowerCase();
          if ([...small].length !== 1 || small.codePointAt(0) === code || !has(set, small.codePointAt(0)!)) lower.push(code, code);
        }
      }
    }
    const short = ranges(...lower);
    if (same(fold(minus(set, minus(rest, short)), unicode), set)) rest = short;
  }
  for (let i = 0; i < rest.length; i += 2) {
    const low = rest[i]!;
    const high = rest[i + 1]!;
    text += letter(low, flags);
    if (high > low) text += (high > low + 1 ? '-' : '') + letter(high, flags);
  }
  return text;
}

/** Kümenin en kısa yazılışı. */
export function setSource(set: CharSet, dialect: Dialect): string {
  const { flags, max } = dialect;
  const rest = invert(set, max);
  if (rest.length === 0) return flags.includes('s') ? '.' : '[^]';
  if (same(rest, LINE) && !flags.includes('s')) return '.';
  if (set.length === 0) return '[]';
  const inside = members(set, dialect);
  if (/^\\[wds]$/.test(inside)) return inside;
  const outside = members(rest, dialect);
  if (/^\\[wds]$/.test(outside)) return outside.toUpperCase();
  if (set.length === 2 && set[0] === set[1]) {
    const text = String.fromCodePoint(set[0]!);
    if (/[$()*+.?[\\\]^{|}/]/.test(text)) return `\\${text}`;
    return /^[-&!#%,:;<=>@`~]$/.test(text) ? text : inside;
  }
  return outside.length + 1 < inside.length ? `[^${outside}]` : `[${inside}]`;
}

function count(min: number, max: number): string {
  if (min === 0 && max === Infinity) return '*';
  if (min === 1 && max === Infinity) return '+';
  if (min === 0 && max === 1) return '?';
  if (min === max) return `{${min}}`;
  return max === Infinity ? `{${min},}` : `{${min},${max}}`;
}

export function print(node: Node): string {
  switch (node.t) {
    case 'empty':
      return '';
    case 'set':
    case 'edge':
    case 'back':
      return node.raw;
    case 'seq': {
      let text = '';
      for (const item of node.items) {
        const next = item.t === 'alt' ? `(?:${print(item)})` : print(item);
        text += /\\\d+$/.test(text) && /^\d/.test(next) ? `(?:${next})` : next;
      }
      return text;
    }
    case 'alt':
      return node.options.map(print).join('|');
    case 'group':
      return `(${node.name === undefined ? '' : `?<${node.name}>`}${print(node.body)})`;
    case 'scope':
      return `${node.open}${print(node.body)})`;
    case 'look':
      return `(?${node.behind ? '<' : ''}${node.negate ? '!' : '='}${print(node.body)})`;
    case 'repeat': {
      const body = print(node.body);
      const whole = ['set', 'group', 'scope', 'look', 'back'].includes(node.body.t);
      return `${whole ? body : `(?:${body})`}${count(node.min, node.max)}${node.lazy ? '?' : ''}`;
    }
  }
}
