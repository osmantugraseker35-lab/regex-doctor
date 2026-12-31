import { type Attack, build } from '../src/attack.ts';

export interface RaceJob {
  source: string;
  fixed: string | undefined;
  flags: string;
  attack: Attack;
  exponential: boolean;
  /** Bir saniye sürmesi beklenen boy. */
  second: number;
}
export type Lap = { length: number; before: number; after: number | undefined } | 'bitti';

const CAP = 400;

self.onmessage = ({ data }: MessageEvent<RaceJob>) => {
  const time = (regex: RegExp, text: string) => {
    regex.lastIndex = 0;
    const start = performance.now();
    regex.exec(text);
    return performance.now() - start;
  };
  const before = new RegExp(data.source, data.flags);
  const after = data.fixed === undefined ? undefined : new RegExp(data.fixed, data.flags);
  const step = data.exponential ? 1 : Math.max(1, Math.round(data.second / 25 / (build(data.attack, 2).length - build(data.attack, 1).length)));
  for (let repeats = step; repeats <= 50 * step; repeats += step) {
    const text = build(data.attack, repeats);
    const lap = { length: text.length, before: time(before, text), after: after && time(after, text) };
    self.postMessage(lap satisfies Lap);
    if (lap.before > CAP) break;
  }
  self.postMessage('bitti' satisfies Lap);
};
