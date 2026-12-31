/**
 * Dosyadaki regexleri tarayıcıda bulur. Komut satırı oxc ile çözümler, o burada çalışmaz;
 * regexi bölmeden ayırmak için önceki sözcüğe bakmak yeter. İkisi testte karşılaştırılır.
 */
export interface Spot {
  source: string;
  flags: string;
  start: number;
  end: number;
  literal: boolean;
}

interface Token {
  kind: 'word' | 'value' | 'text' | 'sign';
  text: string;
  start: number;
  end: number;
}

/** Bunlardan sonra değer gelir, yani eğik çizgi regex başlatır. */
const BEFORE_VALUE = new Set('return typeof instanceof in of new delete void throw case do else await yield'.split(' '));
const WORD = /[\p{ID_Start}$_#\\][\p{ID_Continue}$\u200c\u200d\\]*/uy;
const NUMBER = /\.?\d(?:[\w.]|(?<=[eE])[+-])*/y;
const REGEX = /\/(?![*/])((?:[^\\/[\n\r]|\\[^\n\r]|\[(?:[^\\\]\n\r]|\\[^\n\r])*\])+)\/([a-z]*)/y;
const STRING = /'(?:[^'\\\n]|\\[^])*'|"(?:[^"\\\n]|\\[^])*"/y;

function tokens(code: string): { tokens: Token[]; literals: Spot[] } {
  const out: Token[] = [];
  const literals: Spot[] = [];
  /** Açık ayraçlar: kapandıktan sonra değer mi bölme mi geleceğini söyler. */
  const open: { sign: string; valueAfter: boolean }[] = [];
  let valueNext = true;
  let at = 0;
  const take = (pattern: RegExp): RegExpExecArray | null => {
    pattern.lastIndex = at;
    return pattern.exec(code);
  };
  const push = (kind: Token['kind'], end: number, next: boolean) => {
    out.push({ kind, text: code.slice(at, end), start: at, end });
    valueNext = next;
    at = end;
  };
  /** Şablonun düz metnini geçer, `${` görürse içini okumaya bırakır. */
  const template = (from: number) => {
    let end = from;
    while (end < code.length && code[end] !== '`' && !(code[end] === '$' && code[end + 1] === '{')) end += code[end] === '\\' ? 2 : 1;
    if (code[end] === '$') {
      open.push({ sign: '`', valueAfter: false });
      push('sign', end + 2, true);
    } else push('text', end + 1, false);
  };

  while (at < code.length) {
    const char = code[at]!;
    const last = out.at(-1);
    if (/\s/.test(char)) at++;
    else if (code.startsWith('//', at) || (at === 0 && code.startsWith('#!'))) {
      const end = code.slice(at).search(/[\n\r\u2028\u2029]/);
      at = end < 0 ? code.length : at + end;
    } else if (code.startsWith('/*', at)) {
      const end = code.indexOf('*/', at + 2);
      at = end < 0 ? code.length : end + 2;
    } else if (char === '`') template(at + 1);
    else if (char === "'" || char === '"') push('text', take(STRING) ? STRING.lastIndex : at + 1, false);
    else if (take(NUMBER)) push('value', NUMBER.lastIndex, false);
    else if (take(WORD)) {
      const word = code.slice(at, WORD.lastIndex);
      push('word', WORD.lastIndex, BEFORE_VALUE.has(word) && last?.text !== '.' && last?.text !== '?.');
    } else if (char === '/' && valueNext && last?.text !== '<' && take(REGEX)) {
      const [, source, flags] = take(REGEX)!;
      literals.push({ source: source!, flags: flags!, start: at, end: REGEX.lastIndex, literal: true });
      push('value', REGEX.lastIndex, false);
    } else if (char === '(' || char === '[' || char === '{') {
      const control = char === '(' && last?.kind === 'word' && /^(?:if|while|for|with)$/.test(last.text) && out.at(-2)?.text !== '.';
      // `) {`, `=> {`, `else {` gövde açar, ötekiler nesne.
      const body = char === '{' && (!last || /^(?:[);{}]|=>|else|do|try|finally)$/.test(last.text) || (last?.kind === 'word' && !valueNext));
      open.push({ sign: char, valueAfter: control || body });
      push('sign', at + 1, true);
    } else if (char === ')' || char === ']' || char === '}') {
      const closed = open.pop();
      if (closed?.sign === '`' && char === '}') template(at + 1);
      else push('sign', at + 1, closed?.valueAfter ?? false);
    } else {
      const sign = /=>|\?\.(?!\d)|\+\+|--|[^]/y;
      sign.lastIndex = at;
      const [text] = sign.exec(code)!;
      // `i++ / 2` bölmedir, `++` önceki değere yapışır.
      push('sign', at + text.length, text === '++' || text === '--' ? valueNext : true);
    }
  }
  return { tokens: out, literals };
}

function textOf(token: Token | undefined): string | undefined {
  if (token?.kind !== 'text' || token.text.length < 2) return undefined;
  const escapes: Record<string, string> = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', 0: '\0' };
  return token.text.slice(1, -1).replace(/\\(?:u\{([\da-f]+)\}|u([\da-f]{4})|x([\da-f]{2})|(\r\n|[^]))/gi, (_, wide, four, two, one) => {
    const hex = wide ?? four ?? two;
    if (hex) return String.fromCodePoint(parseInt(hex, 16));
    return /[\r\n]/.test(one) ? '' : (escapes[one] ?? one);
  });
}

const valid = ({ source, flags }: Spot): boolean => {
  try {
    new RegExp(source, flags);
    return true;
  } catch {
    return false;
  }
};

export function scan(code: string): Spot[] {
  const { tokens: list, literals } = tokens(code);
  const found = [...literals];
  list.forEach((token, i) => {
    if (token.text !== 'RegExp' || token.kind !== 'word' || list[i + 1]?.text !== '(' || ['.', '?.', 'function', 'class'].includes(list[i - 1]?.text ?? '')) return;
    const source = textOf(list[i + 2]);
    if (source === undefined) return;
    const start = list[i - 1]?.text === 'new' ? list[i - 1]!.start : token.start;
    const [next, second, close] = [list[i + 3], list[i + 4], list[i + 5]];
    if (next?.text === ')') found.push({ source, flags: '', start, end: next.end, literal: false });
    else if (next?.text === ',' && close?.text === ')') {
      const flags = textOf(second);
      if (flags !== undefined) found.push({ source, flags, start, end: close.end, literal: false });
    }
  });
  return found.filter(valid).sort((a, b) => a.start - b.start);
}
