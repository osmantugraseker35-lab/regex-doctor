import type { Ambiguity } from './ambiguity.ts';
import type { Graph } from './explore.ts';
import { type Program, compile } from './program.ts';
import type { Pattern } from './parse.ts';
import { makeRunner } from './run.ts';

/** `head + pumps[0] × n + pumps[1].lead + pumps[1].word × n + ... + tail` */
export interface Attack {
  pumps: { lead: string; word: string }[];
  tail: string;
}

export interface Growth {
  exponential: boolean;
  /** Adım sayısının yineleme sayısına göre ölçülen derecesi. */
  degree: number;
  /** Ölçülen son nokta. */
  repeats: number;
  length: number;
  steps: number;
  /** Bir saniye süreceği tahmin edilen metnin boyu. */
  second: number;
}

/** V8'in masaüstünde saniyede attığı adım, kabaca. Tek karakterlik döngüler dallanandan hızlı döner. */
const SPEED = { exponential: 1e9, polynomial: 3e9 };
const LIMIT = 200_000;

export function build(attack: Attack, repeats: number): string {
  return attack.pumps.map(({ lead, word }) => lead + word.repeat(repeats)).join('') + attack.tail;
}

/** `abab` için `ab`. */
function root<T>(word: T[]): T[] {
  for (let size = 1; size <= word.length / 2; size++) {
    if (word.length % size === 0 && word.every((letter, i) => letter === word[i % size])) return word.slice(0, size);
  }
  return word;
}

/** Yineleme zaten içerdiği için başlangıçtaki kopyaları atar. */
function shorten(pump: { lead: number[]; word: number[] }): { lead: number[]; word: number[] } {
  const word = root(pump.word);
  let lead = pump.lead;
  while (lead.length >= word.length && word.every((letter, i) => lead[lead.length - word.length + i] === letter)) lead = lead.slice(0, -word.length);
  return { lead, word };
}

const textOf = (codes: number[]) => String.fromCodePoint(...codes);

/** `expected`: otomat üstel diyor. */
export function growth(
  steps: (repeats: number) => { steps: number; cut: boolean },
  length: (repeats: number) => number,
  expected = false,
): Growth | undefined {
  // Sınıra yaklaşana kadar ikiye katla, sonra aralığı daralt.
  let low = 1;
  let high = 2;
  while (high <= 60_000 && !steps(high).cut) {
    low = high;
    high *= 2;
  }
  if (high > 60_000 && !steps(low).cut) {
    if (steps(low).steps < 40 * low) return undefined;
  } else {
    while (high - low > Math.max(1, low / 8)) {
      const mid = (low + high) >> 1;
      if (steps(mid).cut) high = mid;
      else low = mid;
    }
  }
  if (low < 4) {
    // Birkaç yinelemede sınırı aşan regex'in büyümesine bakmaya gerek yok.
    if (length(high) > 100) return undefined;
    return { exponential: true, degree: Infinity, repeats: high, length: length(high), steps: LIMIT, second: length(high * 2) };
  }
  const half = Math.ceil(low / 2);
  const most = steps(low).steps;
  const degree = Math.log(most / steps(half).steps) / Math.log(low / half);
  if (degree < 1.5) return undefined;
  const quarter = Math.ceil(low / 4);
  const early = Math.log(steps(half).steps / steps(quarter).steps) / Math.log(half / quarter);
  // Üstelde derece boyla birlikte büyür, çok terimlide yerinde sayar.
  const exponential = expected ? degree > 3 && (degree > early * 1.2 || low < 60) : degree > 5 && ((degree > early * 1.4 && low < 1500) || low < 60);
  const more = SPEED[exponential ? 'exponential' : 'polynomial'] / most;
  const scale = exponential ? 1 + Math.log(more) / Math.log(most / steps(half).steps) / 2 : more ** (1 / degree);
  const second = Math.max(1, Math.round(low * scale));
  return { exponential, degree, repeats: low, length: length(low), steps: most, second: length(second) };
}

/** Koşullara bakmadan, regex'i baştan sona geçen en kısa metin. */
function shortest(program: Program): number[] {
  const { ops, alphabet } = program;
  const seen = new Set<number>();
  let level: { pc: number; word: number[] }[] = [{ pc: ops.findIndex((op) => op.op === 'save'), word: [] }];
  while (level.length) {
    const deeper: typeof level = [];
    for (let path = level.pop(); path; path = level.pop()) {
      const { pc, word } = path;
      if (seen.has(pc)) continue;
      seen.add(pc);
      const op = ops[pc]!;
      if (op.op === 'match') return word;
      if (op.op === 'split') level.push({ pc: op.a, word }, { pc: op.b, word });
      else if (op.op === 'jump') level.push({ pc: op.a, word });
      else if (op.op === 'look') level.push({ pc: op.next, word });
      else if (op.op === 'set') {
        const letter = alphabet.table(op.set).indexOf(1);
        if (letter >= 0) deeper.push({ pc: pc + 1, word: [...word, alphabet.sample(letter)] });
      } else level.push({ pc: pc + 1, word });
    }
    level = deeper;
  }
  return [];
}

/**
 * Bakınma ve geri başvuru otomata sığmaz, bulunan belirsizlik gerçekte işlemeyebilir.
 * O zaman kısa yinelemeler doğrudan makinede denenir.
 */
export function guess(pattern: Pattern): { attack: Attack; growth: Growth } | undefined {
  const program = compile(pattern, pattern.body, { limit: 200_000 });
  const { alphabet } = program;
  const run = makeRunner(program);
  const letters = Array.from({ length: Math.min(alphabet.size, 60) }, (_, letter) => alphabet.sample(letter));
  const measure = (word: number[], tail: number[]) => {
    const codes = (repeats: number) => [...new Array<number[]>(repeats).fill(word).flat(), ...tail];
    const measured = growth(
      (repeats) => run(codes(repeats), LIMIT),
      (repeats) => codes(repeats).length,
    );
    return measured && { attack: { pumps: [{ lead: '', word: textOf(word) }], tail: textOf(tail) }, growth: measured };
  };
  // Motor sabit harfleri önceden arar, onları içermeyen metni hiç denemeden geçebilir.
  const whole = shortest(program);
  if (whole.length > 1) {
    for (const tail of [[], [letters[0]!], [0x0a]]) {
      const found = measure(whole, tail);
      if (found) return found;
    }
  }
  let best: { word: number[]; tail: number[]; steps: number } | undefined;
  const pairs = letters.length <= 12 ? letters.flatMap((a) => letters.filter((b) => b !== a).map((b) => [a, b])) : [];
  for (const word of [...letters.map((letter) => [letter]), ...pairs]) {
    for (const tail of [[], [letters[0]!], [0x0a]]) {
      const { steps } = run([...new Array<number[]>(60).fill(word).flat(), ...tail], 20_000);
      const cost = steps / word.length;
      if (!best || cost > best.steps * 1.2) best = { word, tail, steps: cost };
    }
  }
  return best && measure(best.word, best.tail);
}

/** Otomatın bulduğu belirsizliği gerçekten yavaşlatan bir metne çevirir. Yavaşlatamıyorsa `undefined`. */
export function attackFor(pattern: Pattern, graph: Graph, ambiguity: Ambiguity): { attack: Attack; growth: Growth } | undefined {
  const { alphabet } = graph.walker.program;
  const word = (letters: number[]) => letters.map((letter) => alphabet.sample(letter));
  const long = ambiguity.pumps.map((pump) => ({ lead: word(pump.lead), word: word(pump.word) }));
  const run = makeRunner(compile(pattern, pattern.body, { limit: 200_000 }));
  return attempt(long.map(shorten)) ?? attempt(long);

  function attempt(pumps: { lead: number[]; word: number[] }[]): { attack: Attack; growth: Growth } | undefined {
  const codes = (repeats: number, tail: number[]) => {
    const out: number[] = [];
    for (const { lead, word } of pumps) {
      out.push(...lead);
      for (let i = 0; i < repeats; i++) out.push(...word);
    }
    out.push(...tail);
    return out;
  };

  const last = graph.configs[ambiguity.last]!;
  const planned = graph.failWord([...new Set([...last.rivals, ...(last.certain ? [last.pc] : [])])].sort((a, b) => a - b), last.before);
  const singles = Array.from({ length: Math.min(alphabet.size, 40) }, (_, letter) => word([letter]));
  const tails = [...(planned ? [word(planned)] : []), [], ...singles, ...singles.map((one) => [0x0a, ...one]), ...singles.map((one) => [...one, 0x0a])];
  const trial = ambiguity.exponential ? 12 : 30;
  let best: { tail: number[]; steps: number } | undefined;
  for (const tail of tails) {
    const { steps } = run(codes(trial, tail), 50_000);
    // Kısa kuyruk ancak belirgin biçimde yavaşsa yerini bırakır.
    if (!best || steps > best.steps * 1.5) best = { tail, steps };
  }
  const { tail } = best!;
  const measured = growth(
    (repeats) => run(codes(repeats, tail), LIMIT),
    (repeats) => codes(repeats, tail).length,
    ambiguity.exponential,
  );
  if (!measured) return undefined;
  return {
    attack: { pumps: pumps.map(({ lead, word }) => ({ lead: textOf(lead), word: textOf(word) })), tail: textOf(tail) },
    growth: measured,
  };
  }
}
