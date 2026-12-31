#!/usr/bin/env node
import { existsSync, globSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { parseArgs, styleText } from 'node:util';
import type { Attack } from './attack.ts';
import { type Found, extract } from './extract.ts';
import { type Report, inspect } from './index.ts';
import { type Lang, explain, systemLang } from './messages.ts';

const tr = {
  help: `kordugum [seçenekler] [dosya, klasör ya da /regex/ ...]

  --duzelt        kanıtlı düzeltmeleri dosyaya yazar
  --uzunluk <n>   bir saniyelik kilitlenme bundan uzun metin istiyorsa bildirme (100000)
  --hepsi         karar verilemeyenleri de yaz
  --json          sonucu JSON olarak yaz
  --dil <tr|en>   yazıların dili, verilmezse sistemin dili

Bir satırı atlamak için o satıra ya da üstüne "kordugum: yoksay" yaz.
Bulgu varsa çıkış kodu 1, kullanım hatasında 2.`,
  linear: 'doğrusal',
  unknown: 'belirsiz',
  exponential: 'üstel',
  second: (n: number, recipe: string) => `~${n} karakter bir saniye sürer: ${recipe}`,
  same: (speed: string) => `aynı eşleşir, ${speed}`,
  badLength: '--uzunluk pozitif bir sayı olmalı',
  missing: (path: string) => `${path}: böyle bir dosya yok, regex ise /.../ biçiminde yaz`,
  total: (regex: number, stuck: number, slow: number, unknown: number) => `${regex} regex, ${stuck} üstel, ${slow} yavaş, ${unknown} belirsiz`,
  fixed: (n: number) => `${n} düzeltildi`,
};

const en: typeof tr = {
  help: `kordugum [options] [file, folder or /regex/ ...]

  --fix             write the proven fixes to the files
  --max-length <n>  do not report if hanging for a second takes a longer string (100000)
  --all             also list the ones it could not decide
  --json            print the result as JSON
  --lang <tr|en>    language of the output, the system language by default

To skip a line, write "kordugum: ignore" on it or above it.
Exit code is 1 when something is found, 2 on wrong usage.`,
  linear: 'linear',
  unknown: 'undecided',
  exponential: 'exponential',
  second: (n, recipe) => `~${n} characters take one second: ${recipe}`,
  same: (speed) => `matches the same, ${speed}`,
  badLength: '--max-length must be a positive number',
  missing: (path) => `${path}: no such file, write a regex as /.../`,
  total: (regex, stuck, slow, unknown) => `${regex} regex${regex === 1 ? '' : 'es'}, ${stuck} exponential, ${slow} slow, ${unknown} undecided`,
  fixed: (n) => `${n} fixed`,
};

const texts = { tr, en };
let lang: Lang = systemLang();

const SOURCES = '**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}';
const SKIP = /^(?:node_modules|\.git|dist.*|build|coverage)$|\.min\.|\.d\.[cm]?ts$/;

function quoted(text: string): string {
  return JSON.stringify(text.length > 40 ? `${text.slice(0, 40)}…` : text).replace(/[\u0080-\uffff]/g, (c) =>
    /[\p{L}\p{P}\p{S}]/u.test(c) ? c : `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}

function recipe({ pumps, tail }: Attack): string {
  const parts = pumps.flatMap(({ lead, word }) => [...(lead ? [quoted(lead)] : []), `${quoted(word)} × n`]);
  return [...parts, ...(tail ? [quoted(tail)] : [])].join(' + ');
}

function describe(place: string, regex: { source: string; flags: string }, report: Report): string {
  const text = `/${regex.source}/${regex.flags}`;
  const t = texts[lang];
  if (report.kind === 'safe') return `${place}${styleText('green', t.linear)}  ${text}`;
  if (report.kind === 'unknown') return `${place}${styleText('dim', t.unknown)}  ${text}\n  ${explain(report.reason, lang)}`;
  const label = report.kind === 'stuck' ? styleText('red', t.exponential) : styleText('yellow', `n^${Math.round(report.growth.degree)}`);
  const lines = [`${place}${label}  ${text}`, `  ${t.second(report.growth.second, recipe(report.attack))}`];
  if (report.fix) {
    const speed = report.fix.degree === 1 ? t.linear : `n^${report.fix.degree}`;
    lines.push(`  ${styleText('green', `/${report.fix.source}/${regex.flags}`)}  ${t.same(speed)}`);
  }
  return lines.join('\n');
}

function filesIn(path: string): string[] {
  if (!statSync(path).isDirectory()) return [path];
  return globSync(SOURCES, { cwd: path, exclude: (name) => SKIP.test(basename(String(name))) }).map((file) => join(path, file));
}

function options() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      fix: { type: 'boolean' },
      duzelt: { type: 'boolean' },
      'max-length': { type: 'string' },
      uzunluk: { type: 'string' },
      all: { type: 'boolean' },
      hepsi: { type: 'boolean' },
      json: { type: 'boolean' },
      lang: { type: 'string' },
      dil: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
      yardim: { type: 'boolean' },
    },
  });
  const wanted = values.lang ?? values.dil;
  if (wanted === 'tr' || wanted === 'en') lang = wanted;
  else if (wanted !== undefined) throw new Error(`${wanted}: tr, en`);
  return {
    fix: values.fix ?? values.duzelt,
    all: values.all ?? values.hepsi,
    json: values.json,
    help: values.help ?? values.yardim,
    longest: Number(values['max-length'] ?? values.uzunluk ?? 100_000),
    paths: positionals,
  };
}

function stop(message: string): never {
  console.error(message);
  process.exit(2);
}

let chosen: ReturnType<typeof options>;
try {
  chosen = options();
} catch (error) {
  stop(`${(error as Error).message}\n\n${texts[lang].help}`);
}
const { fix, all, json, help, longest, paths } = chosen;
const t = texts[lang];
if (help) {
  console.log(t.help);
  process.exit(0);
}
if (!(longest > 0)) stop(t.badLength);

const known = new Map<string, Report>();
const look = (regex: { source: string; flags: string }): Report => {
  const key = `/${regex.source}/${regex.flags}`;
  let report = known.get(key);
  if (!report) known.set(key, (report = inspect(regex)));
  return report;
};
const matters = (report: Report) => (report.kind === 'slow' || report.kind === 'stuck') && report.growth.second <= longest;

interface Finding {
  file?: string;
  line?: number;
  column?: number;
  regex: string;
  report: Report;
}

const findings: Finding[] = [];
const counts = { regex: 0, stuck: 0, slow: 0, unknown: 0, fixed: 0 };
const tally = (report: Report) => {
  counts.regex++;
  if (report.kind === 'unknown') counts.unknown++;
  else if (matters(report)) counts[report.kind as 'slow' | 'stuck']++;
};

function scan(file: string): void {
  let code: string;
  let regexes: Found[];
  try {
    code = readFileSync(file, 'utf8');
    regexes = extract(file, code);
  } catch (error) {
    console.error(`${file}: ${(error as Error).message}`);
    return;
  }
  const lines = code.split('\n');
  const edits: { start: number; end: number; text: string }[] = [];
  for (const regex of regexes) {
    const before = code.slice(0, regex.start);
    const line = before.split('\n').length;
    if ([lines[line - 1], lines[line - 2]].some((text) => text && /kordugum: (?:yoksay|ignore)/.test(text))) continue;
    const report = look(regex);
    tally(report);
    if (!matters(report) && !(all && report.kind === 'unknown')) continue;
    if (fix && regex.literal && 'fix' in report && report.fix) {
      edits.push({ start: regex.start, end: regex.end, text: `/${report.fix.source}/${regex.flags}` });
      counts.fixed++;
    }
    const column = before.length - before.lastIndexOf('\n');
    findings.push({ file: relative('.', file) || file, line, column, regex: `/${regex.source}/${regex.flags}`, report });
  }
  if (edits.length) {
    for (const { start, end, text } of edits.toReversed()) code = code.slice(0, start) + text + code.slice(end);
    writeFileSync(file, code);
  }
}

for (const path of paths.length ? paths : ['.']) {
  if (existsSync(path)) {
    for (const file of filesIn(path)) scan(file);
    continue;
  }
  const direct = /^\/(.+)\/([a-z]*)$/s.exec(path);
  if (!direct) stop(t.missing(path));
  const regex = { source: direct[1]!, flags: direct[2]! };
  try {
    const report = look(regex);
    tally(report);
    findings.push({ regex: path, report });
  } catch (error) {
    stop((error as Error).message);
  }
}

if (json) console.log(JSON.stringify({ counts, findings }, null, 2));
else {
  for (const { file, line, column, regex, report } of findings) {
    const [, source, flags] = /^\/(.*)\/([a-z]*)$/s.exec(regex)!;
    console.log(describe(file ? `${file}:${line}:${column}  ` : '', { source: source!, flags: flags! }, report));
  }
  const total = t.total(counts.regex, counts.stuck, counts.slow, counts.unknown);
  console.error(fix ? `${total}, ${t.fixed(counts.fixed)}` : total);
}
process.exitCode = counts.stuck + counts.slow > counts.fixed ? 1 : 0;
