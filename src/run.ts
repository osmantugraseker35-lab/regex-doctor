import type { Op, Program } from './program.ts';
import { type CharSet, LINE, canonical, has, twinsOf } from './set.ts';

export interface Outcome {
  steps: number;
  /** Adım sınırına takıldı, eşleşme bilinmiyor. */
  cut: boolean;
  /** `[başlangıç, bitiş]` çiftleri, yakalanmayan grup -1. */
  caps: number[] | undefined;
}

export function codesOf(text: string, unicode: boolean): number[] {
  return unicode ? Array.from(text, (c) => c.codePointAt(0)!) : Array.from({ length: text.length }, (_, i) => text.charCodeAt(i));
}

/** Geri izleyen motoru adım adım taklit eder ve adımlarını sayar. */
export function makeRunner(program: Program): (codes: number[], limit?: number, start?: number) => Outcome {
  const { ops, alphabet, unicode } = program;
  // Açılmış yinelemeler aynı kümeyi binlerce kez taşır.
  const known = new Map<CharSet, Uint8Array>();
  const tableOf = (set: CharSet) => {
    let table = known.get(set);
    if (!table) known.set(set, (table = alphabet.table(set)));
    return table;
  };
  const tables = ops.map((op) => (op.op === 'set' || op.op === 'near' ? tableOf(op.set) : undefined));
  const words = ops.map((op) => (op.op === 'edge' && op.word.length ? tableOf(op.word) : undefined));
  const captureSlots = (program.groups + 1) * 2;

  const folded = (code: number) => (unicode ? Math.min(...(twinsOf(true).get(code) ?? [code])) : canonical(code));

  return (codes, limit = Infinity, start = 0) => {
    const letters = Uint16Array.from(codes, (code) => alphabet.letter(code));
    const length = codes.length;
    const slots = new Int32Array(captureSlots + program.loops).fill(-1);
    const stack: number[] = [];
    const trail: number[] = [];
    let steps = 0;
    let cut = false;

    const undo = (size: number) => {
      while (trail.length > size) {
        const value = trail.pop()!;
        slots[trail.pop()!] = value;
      }
    };
    const put = (slot: number, value: number) => {
      trail.push(slot, slots[slot]!);
      slots[slot] = value;
    };
    const line = (at: number) => at >= 0 && at < length && has(LINE, codes[at]!);

    const attempt = (from: number, at: number): number => {
      const base = stack.length;
      let pc = from;
      for (;;) {
        if (++steps > limit) {
          cut = true;
          return -1;
        }
        const op: Op = ops[pc]!;
        let ok = true;
        switch (op.op) {
          case 'set':
            if (op.step === 1) {
              if (at < length && tables[pc]![letters[at]!]) at++;
              else ok = false;
            } else if (at > 0 && tables[pc]![letters[at - 1]!]) at--;
            else ok = false;
            pc++;
            break;
          case 'split':
            stack.push(op.b, at, trail.length);
            pc = op.a;
            break;
          case 'jump':
            pc = op.a;
            break;
          case 'save':
            put(op.slot, at);
            pc++;
            break;
          case 'clear':
            for (const group of op.groups) {
              if (slots[group * 2] !== -1) put(group * 2, -1);
              if (slots[group * 2 + 1] !== -1) put(group * 2 + 1, -1);
            }
            pc++;
            break;
          case 'mark':
            put(captureSlots + op.loop, at);
            pc++;
            break;
          case 'moved':
            ok = slots[captureSlots + op.loop] !== at;
            pc++;
            break;
          case 'edge':
            if (op.kind === 'start') ok = at === 0 || (op.lines && line(at - 1));
            else if (op.kind === 'end') ok = at === length || (op.lines && line(at));
            else {
              const word = words[pc]!;
              const before = at > 0 && word[letters[at - 1]!] === 1;
              const after = at < length && word[letters[at]!] === 1;
              ok = (before !== after) === (op.kind === 'word');
            }
            pc++;
            break;
          case 'near': {
            const other = op.behind ? at - 1 : at;
            const found = other >= 0 && other < length && tables[pc]![letters[other]!] === 1;
            ok = found !== op.negate;
            pc++;
            break;
          }
          case 'look': {
            const size = trail.length;
            const found = attempt(pc + 1, at) !== -1;
            if (cut) return -1;
            if (op.negate || !found) undo(size);
            ok = found !== op.negate;
            pc = op.next;
            break;
          }
          case 'back': {
            pc++;
            const group = op.groups.find((index) => slots[index * 2] !== -1 && slots[index * 2 + 1] !== -1);
            if (group === undefined) break;
            const low = slots[group * 2]!;
            const size = slots[group * 2 + 1]! - low;
            const begin = op.step === 1 ? at : at - size;
            if (begin < 0 || begin + size > length) {
              ok = false;
              break;
            }
            for (let i = 0; i < size && ok; i++) {
              steps++;
              const a = codes[low + i]!;
              const b = codes[begin + i]!;
              if (a !== b && !(op.fold && folded(a) === folded(b))) ok = false;
            }
            at += op.step * size;
            break;
          }
          case 'doubt':
            pc++;
            break;
          case 'done':
          case 'match':
            stack.length = base;
            return at;
        }
        if (ok) continue;
        if (stack.length === base) return -1;
        undo(stack.pop()!);
        at = stack.pop()!;
        pc = stack.pop()!;
      }
    };

    const end = attempt(0, start);
    return { steps, cut, caps: end === -1 ? undefined : Array.from(slots.subarray(0, captureSlots)) };
  };
}
