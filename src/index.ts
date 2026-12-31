import { type Verdict, judge } from './check.ts';
import { Unsupported, parse } from './parse.ts';
import { TooBig } from './program.ts';
import { type Repair, repair } from './repair.ts';

export { type Attack, type Growth, build } from './attack.ts';
export type { Danger, Place, Reading, Verdict } from './check.ts';
export { type Equality, equal } from './equal.ts';
export { type Lang, type Reason, explain } from './messages.ts';
export { type Pattern, parse } from './parse.ts';
export type { Repair } from './repair.ts';

export type Report = Verdict & { fix?: Repair };

/** `fix: false` ile yalnızca bakar, düzeltme aramaz. */
export function inspect(regex: RegExp | { source: string; flags: string }, { fix = true, time = 5000 } = {}): Report {
  try {
    const pattern = parse(regex.source, regex.flags);
    const verdict = judge(pattern);
    if (!fix || (verdict.kind !== 'slow' && verdict.kind !== 'stuck')) return verdict;
    const found = repair(pattern, { time });
    return found ? { ...verdict, fix: found } : verdict;
  } catch (error) {
    if (error instanceof Unsupported || error instanceof TooBig) return { kind: 'unknown', reason: error.reason };
    throw error;
  }
}
