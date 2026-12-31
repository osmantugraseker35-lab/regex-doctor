import { Ambiguities, type Ambiguity, type Pump } from './ambiguity.ts';
import { type Attack, type Growth, attackFor, guess } from './attack.ts';
import { Graph } from './explore.ts';
import type { Reason } from './messages.ts';
import { type Pattern, Unsupported, parse } from './parse.ts';
import { TooBig, compile } from './program.ts';

export interface Danger {
  attack: Attack;
  growth: Growth;
  /** Aynı metnin iki ayrı okunuşu, her harf için kaynakta onu okuyan yer. Denenerek bulunduysa yok. */
  readings?: {
    word: string;
    places: [Reading, Reading];
    /** Her harf dış döngünün kaçıncı turunda okunuyor. */
    rounds: [number[], number[]];
  };
}

/** Eşleşme henüz başlamadıysa yer boştur: arama o harfin ötesinden başlamayı deneyecek. */
export type Reading = (Place | undefined)[];

export interface Place {
  from: number;
  to: number;
}

export type Verdict =
  /** Süre girdinin boyuyla doğru orantılı, kanıtlı. */
  | { kind: 'safe' }
  | ({ kind: 'slow' | 'stuck' } & Danger)
  /** Belirsizlik var ama yavaşlatan metin bulunamadı ya da analiz bitmedi. */
  | { kind: 'unknown'; reason: Reason };

interface Attempt {
  graph: Graph;
  found: Ambiguity[];
}

function attempt(pattern: Pattern, loose: number, prune: boolean, limit: number): Attempt {
  const program = compile(pattern, pattern.body, { loose, limit: 10_000 });
  const graph = new Graph(program, { prune, limit });
  const search = new Ambiguities(graph);
  const exponential = search.exponential();
  if (exponential.length) return { graph, found: exponential };
  const polynomial = search.polynomial();
  return { graph, found: polynomial ? [polynomial] : [] };
}

const PLANS: [loose: number, prune: boolean, limit: number][] = [[64, true, 4000], [3, true, 2000], [2, false, 2000]];

export interface Rank {
  degree: number;
  /** Kaç döngü çifti sorumlu. */
  spots: number;
  /** Sorumlu okunuşların geçtiği kümelerin kaynaktaki yerleri, bilinmiyorsa yok. */
  hot?: Set<number>;
}

/** Ölçmeden, yalnızca otomattan. */
export function rank(pattern: Pattern): Rank {
  for (const [loose, prune, limit] of PLANS) {
    try {
      const graph = new Graph(compile(pattern, pattern.body, { loose, limit: 10_000 }), { prune, limit });
      const search = new Ambiguities(graph, 1_000_000);
      const exponential = search.exponential().length > 0;
      const degree = search.polynomial()?.degree ?? 1;
      const { ops } = graph.walker.program;
      const states = search.pumps.flatMap(({ readings }) => readings.flat());
      const hot = new Set(
        states.flatMap((state) => {
          const op = ops[graph.configs[state]!.pc - 1]!;
          return op.op === 'set' && op.node?.from !== undefined ? [op.node.from] : [];
        }),
      );
      return { degree: exponential ? Infinity : degree, spots: search.spots.size, hot };
    } catch (error) {
      if (!(error instanceof TooBig)) throw error;
    }
  }
  return { degree: Infinity, spots: Infinity };
}

function readingsOf({ configs, walker }: Graph, { word, readings }: Pump): NonNullable<Danger['readings']> {
  const { ops, alphabet } = walker.program;
  const letters = word.map((letter) => String.fromCodePoint(alphabet.sample(letter)));
  // Yineleme başladığı duruma döner, ilk harften önceki durum da sonuncusudur.
  const origin = readings[0].at(-1)!;
  const merges = origin === readings[1].at(-1);
  const place = (state: number) => {
    const op = ops[configs[state]!.pc - 1]!;
    const node = op.op === 'set' ? op.node : undefined;
    return node?.to === undefined ? undefined : { from: node.from!, to: node.to };
  };
  const rounds = readings.map((states, which) => {
    let round = 1;
    return states.map((state, i) => {
      const [from, to] = [configs[states[i - 1] ?? origin]!, configs[state]!];
      const paths = walker.crossings(from.pc, to.pc - 1, from.before, to.before);
      const other = readings[0][i]!;
      // Aynı komuta iki yoldan varıldıysa ikinci okunuş ikinci yoldandır.
      const second = which === 1 && to.pc === configs[other]!.pc && (state !== other || (i === 0 && merges));
      if (paths[second && paths.length > 1 ? 1 : 0]) round++;
      return round;
    });
  }) as [number[], number[]];
  const places = readings.map((states) => states.map(place)) as [Reading, Reading];
  if (rounds[0][0] === rounds[1][0]) {
    if (rounds[0][0] === 2) for (const list of rounds) list.forEach((round, i) => (list[i] = round - 1));
  } else {
    // Yollar ilk harfte ayrılıyor: ondan önceki harf de görünmeli.
    letters.unshift(letters.at(-1)!);
    for (const list of places) list.unshift(place(origin));
    for (const list of rounds) list.unshift(1);
  }
  return { word: letters.join(''), places, rounds };
}

export function judge(pattern: Pattern): Verdict {
  let reason: Reason = 'no-attack';
  let doubt = false;
  // Önce tam, sığmazsa giderek gevşetilmiş analiz. Gevşeği de temiz çıkıyorsa regex temizdir.
  for (const [loose, prune, limit] of PLANS) {
    let result: Attempt;
    try {
      result = attempt(pattern, loose, prune, limit);
    } catch (error) {
      if (!(error instanceof TooBig)) throw error;
      reason = error.reason;
      continue;
    }
    const { graph, found } = result;
    if (found.length === 0) {
      if (!graph.walker.program.ops.some((op) => op.op === 'look' && op.behind && op.endless)) return { kind: 'safe' };
      reason = 'looping-lookbehind';
      break;
    }
    doubt = true;
    let worst: Danger | undefined;
    for (const ambiguity of found.slice(0, 6)) {
      const proven = attackFor(pattern, graph, ambiguity);
      if (!proven) continue;
      if (worst && !(proven.growth.exponential && !worst.growth.exponential)) continue;
      worst = { ...proven, readings: readingsOf(graph, ambiguity.pumps[0]!) };
      if (proven.growth.exponential) break;
    }
    if (worst) return { kind: worst.growth.exponential ? 'stuck' : 'slow', ...worst };
  }
  const tried = guess(pattern);
  if (tried) return { kind: tried.growth.exponential ? 'stuck' : 'slow', ...tried };
  return { kind: 'unknown', reason: doubt ? 'no-attack' : reason };
}

export function check(source: string, flags = ''): Verdict {
  try {
    return judge(parse(source, flags));
  } catch (error) {
    if (error instanceof Unsupported || error instanceof TooBig) return { kind: 'unknown', reason: error.reason };
    throw error;
  }
}
