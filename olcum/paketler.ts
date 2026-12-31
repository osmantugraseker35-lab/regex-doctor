/**
 * node olcum/paketler.ts <node_modules ...> [--ornek 4000] [--recheck]
 *
 * Paketlerdeki regexleri toplar, bakar, düzeltir; bulunan her saldırıyı gerçek motorda dener.
 */
import { globSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { extract } from '../src/extract.ts';
import { build, inspect } from '../src/index.ts';

interface Item {
  source: string;
  flags: string;
}

interface Row extends Item {
  kind: string;
  fixed: number | undefined;
  ms: number;
  fixMs: number;
  /** Saldırı metni 200 ms'yi geçene kadar uzatılınca. */
  real?: { length: number; ms: number };
  recheck?: { status: string; ms: number };
}

function onEngine(regex: RegExp, text: (repeats: number) => string, step: number): { length: number; ms: number } {
  let last = { length: 0, ms: 0 };
  for (let repeats = 4; repeats < 150_000; repeats = Math.ceil(repeats * step)) {
    const input = text(repeats);
    regex.lastIndex = 0;
    const start = performance.now();
    regex.exec(input);
    last = { length: input.length, ms: performance.now() - start };
    if (last.ms > 200) break;
  }
  return last;
}

async function work(items: Item[], compare: boolean, seconds: number): Promise<void> {
  const recheck = compare ? (createRequire(import.meta.url)('recheck') as { check(source: string, flags: string, options: object): Promise<{ status: string }> }) : undefined;
  const until = performance.now() + seconds * 1000;
  for (const { source, flags } of items) {
    if (performance.now() > until) break;
    const start = performance.now();
    const quick = inspect({ source, flags }, { fix: false });
    const ms = performance.now() - start;
    const row: Row = { source, flags, kind: quick.kind, fixed: undefined, ms, fixMs: 0 };
    if (quick.kind === 'slow' || quick.kind === 'stuck') {
      const again = performance.now();
      const full = inspect({ source, flags });
      row.fixMs = performance.now() - again;
      if ('fix' in full) row.fixed = full.fix?.degree;
      row.real = onEngine(new RegExp(source, flags), (repeats) => build(quick.attack, repeats), quick.kind === 'stuck' ? 1.06 : 1.4);
    }
    if (recheck) {
      const other = performance.now();
      const { status } = await recheck.check(source, flags, { timeout: 1500 });
      row.recheck = { status, ms: performance.now() - other };
    }
    parentPort!.postMessage(row);
  }
  process.exit(0);
}

function collect(roots: string[]): { items: Item[]; files: number } {
  const items = new Map<string, Item>();
  let files = 0;
  for (const root of roots) {
    for (const file of globSync('**/*.{js,mjs,cjs}', { cwd: root })) {
      if (/\.min\.|[\\/](?:tests?|__tests__)[\\/]/.test(file)) continue;
      try {
        const code = readFileSync(join(root, file), 'utf8');
        if (code.length > 3_000_000) continue;
        files++;
        for (const { source, flags } of extract(file, code)) items.set(`/${source}/${flags}`, { source, flags });
      } catch {
        // Okunamayan ya da JavaScript olmayan dosya.
      }
    }
  }
  return { items: [...items.values()], files };
}

/** Aynı tohumla hep aynı örneklem. */
function sample<T>(items: T[], size: number): T[] {
  let state = 7;
  const next = () => (state = (state * 48271) % 2147483647);
  return items.map((item) => [next(), item] as const).sort((a, b) => a[0] - b[0]).slice(0, size).map(([, item]) => item);
}

if (!isMainThread) await work(workerData.items, workerData.compare, workerData.seconds);
else {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { ornek: { type: 'string', default: '4000' }, recheck: { type: 'boolean', default: false }, saniye: { type: 'string', default: '600' } },
  });
  const { items, files } = collect(positionals);
  const picked = sample(items, Number(values.ornek));
  console.log(`${files} dosyada ${items.length} ayrı regex, ${picked.length} tanesine bakılıyor`);
  const rows: Row[] = [];
  const count = Math.max(1, availableParallelism() >> 1);
  await Promise.all(
    Array.from({ length: count }, (_, i) => {
      const worker = new Worker(new URL(import.meta.url), {
        workerData: { items: picked.filter((_, k) => k % count === i), compare: values.recheck, seconds: Number(values.saniye) },
      });
      worker.on('message', (row: Row) => rows.push(row));
      return new Promise((done) => worker.on('exit', done));
    }),
  );
  const tally = (list: Row[], name: (row: Row) => string) => {
    const out: Record<string, number> = {};
    for (const row of list) out[name(row)] = (out[name(row)] ?? 0) + 1;
    return out;
  };
  const bad = rows.filter((row) => row.real);
  const fixes = bad.map((row) => row.fixMs).sort((a, b) => a - b);
  const times = rows.map((row) => row.ms).sort((a, b) => a - b);
  console.log(`bakılan: ${rows.length}`, tally(rows, (row) => row.kind));
  console.log('düzeltme:', tally(bad, (row) => `${row.kind} ${row.fixed === undefined ? 'yok' : row.fixed === 1 ? 'doğrusal' : 'daha az'}`));
  console.log('gerçek motorda 200 ms aşan:', tally(bad, (row) => `${row.kind} ${row.real!.ms > 200 ? 'evet' : 'hayır'}`));
  console.log(`bakma süresi: ortanca ${times[times.length >> 1]!.toFixed(1)} ms, %99 ${times[Math.floor(times.length * 0.99)]!.toFixed(0)} ms; düzeltme arama: ortanca ${fixes[fixes.length >> 1]!.toFixed(0)} ms`);
  for (const row of bad.filter(({ real }) => real!.ms <= 200)) console.log(`  ${row.kind} ${row.real!.ms.toFixed(0)} ms @${row.real!.length}  /${row.source.slice(0, 120)}/${row.flags}`);
  if (values.recheck) {
    console.log('kordugum / recheck:', tally(rows, (row) => `${row.kind} / ${row.recheck!.status}`));
    const apart = rows.filter((row) => (row.kind === 'safe' && row.recheck!.status === 'vulnerable') || (row.real && row.recheck!.status === 'safe'));
    for (const row of apart) console.log(`  ${row.kind} / ${row.recheck!.status}, gerçekte ${row.real ? `${row.real.ms.toFixed(0)} ms @${row.real.length}` : '-'}  /${row.source.slice(0, 120)}/${row.flags}`);
    console.log(`süre: kordugum ${(rows.reduce((sum, row) => sum + row.ms, 0) / 1000).toFixed(0)} sn, recheck ${(rows.reduce((sum, row) => sum + row.recheck!.ms, 0) / 1000).toFixed(0)} sn`);
  }
}
