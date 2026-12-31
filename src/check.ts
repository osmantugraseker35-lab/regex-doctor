import { Ambiguities, type Ambiguity } from './ambiguity.ts';
import { type Attack, type Growth, attackFor, guess } from './attack.ts';
import { Graph } from './explore.ts';
import { type Pattern, Unsupported, parse } from './parse.ts';
import { TooBig, compile } from './program.ts';

export interface Danger {
  attack: Attack;
  growth: Growth;
  /** Yinelenen metnin iki ayrı okunuşu, her harf için kaynakta onu okuyan yer. Denenerek bulunduysa yok. */
  readings?: { word: string; places: [Place[], Place[]] };
}

export interface Place {
  from: number;
  to: number;
}

export type Verdict =
  /** Süre girdinin boyuyla doğru orantılı, kanıtlı. */
  | { kind: 'safe' }
  | ({ kind: 'slow' | 'stuck' } & Danger)
  /** Belirsizlik var ama yavaşlatan metin bulunamadı ya da analiz bitmedi. */
  | { kind: 'unknown'; reason: string };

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

/** Ölçmeden, yalnızca otomattan: kaçıncı dereceden, kaç yerde. */
export function rank(pattern: Pattern): { degree: number; spots: number } {
  for (const [loose, prune, limit] of PLANS) {
    try {
      const graph = new Graph(compile(pattern, pattern.body, { loose, limit: 10_000 }), { prune, limit });
      const search = new Ambiguities(graph, 1_000_000);
      const exponential = search.exponential().length > 0;
      const degree = search.polynomial()?.degree ?? 1;
      return { degree: exponential ? Infinity : degree, spots: search.spots.size };
    } catch (error) {
      if (!(error instanceof TooBig)) throw error;
    }
  }
  return { degree: Infinity, spots: Infinity };
}

export function judge(pattern: Pattern): Verdict {
  let reason = '';
  let doubt = false;
  // Önce tam, sığmazsa giderek gevşetilmiş analiz. Gevşeği de temiz çıkıyorsa regex temizdir.
  for (const [loose, prune, limit] of PLANS) {
    let result: Attempt;
    try {
      result = attempt(pattern, loose, prune, limit);
    } catch (error) {
      if (!(error instanceof TooBig)) throw error;
      reason = error.message;
      continue;
    }
    const { graph, found } = result;
    const { ops } = graph.walker.program;
    if (found.length === 0) {
      if (!ops.some((op) => op.op === 'look' && op.behind && op.endless)) return { kind: 'safe' };
      reason = 'döngülü geriye bakış çözümlenmiyor';
      break;
    }
    doubt = true;
    let worst: Danger | undefined;
    for (const ambiguity of found.slice(0, 6)) {
      const proven = attackFor(pattern, graph, ambiguity);
      if (!proven) continue;
      if (worst && !(proven.growth.exponential && !worst.growth.exponential)) continue;
      const pump = ambiguity.pumps[0]!;
      const places = (states: number[]) =>
        states.map((state) => {
          const op = ops[graph.configs[state]!.pc - 1]!;
          const node = op.op === 'set' ? op.node : undefined;
          return { from: node?.from ?? 0, to: node?.to ?? 0 };
        });
      worst = {
        ...proven,
        readings: {
          word: proven.attack.pumps[0]!.word,
          places: [places(pump.readings[0]), places(pump.readings[1])],
        },
      };
      if (proven.growth.exponential) break;
    }
    if (worst) return { kind: worst.growth.exponential ? 'stuck' : 'slow', ...worst };
  }
  const tried = guess(pattern);
  if (tried) return { kind: tried.growth.exponential ? 'stuck' : 'slow', ...tried };
  return { kind: 'unknown', reason: doubt ? 'belirsizlik var, yavaşlatan bir metin bulunamadı' : reason };
}

export function check(source: string, flags = ''): Verdict {
  try {
    return judge(parse(source, flags));
  } catch (error) {
    if (error instanceof Unsupported || error instanceof TooBig) return { kind: 'unknown', reason: error.message };
    throw error;
  }
}
