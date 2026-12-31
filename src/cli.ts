#!/usr/bin/env node
import { existsSync, globSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { parseArgs, styleText } from 'node:util';
import type { Attack } from './attack.ts';
import { type Found, extract } from './extract.ts';
import { type Report, inspect } from './index.ts';

const HELP = `kordugum [seçenekler] [dosya, klasör ya da /regex/ ...]

  --duzelt        kanıtlı düzeltmeleri dosyaya yazar
  --uzunluk <n>   bir saniyelik kilitlenme bundan uzun metin istiyorsa bildirme (100000)
  --hepsi         karar verilemeyenleri de yaz
  --json          sonucu JSON olarak yaz

Bir satırı atlamak için o satıra ya da üstüne "kordugum: yoksay" yaz.
Bulgu varsa çıkış kodu 1, kullanım hatasında 2.`;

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
  if (report.kind === 'safe') return `${place}${styleText('green', 'doğrusal')}  ${text}`;
  if (report.kind === 'unknown') return `${place}${styleText('dim', 'belirsiz')}  ${text}\n  ${report.reason}`;
  const label = report.kind === 'stuck' ? styleText('red', 'üstel') : styleText('yellow', `n^${Math.round(report.growth.degree)}`);
  const lines = [`${place}${label}  ${text}`, `  ~${report.growth.second} karakter bir saniye sürer: ${recipe(report.attack)}`];
  if (report.fix) {
    const note = report.fix.degree === 1 ? 'aynı eşleşir, doğrusal' : `aynı eşleşir, n^${report.fix.degree}`;
    lines.push(`  ${styleText('green', `/${report.fix.source}/${regex.flags}`)}  ${note}`);
  }
  return lines.join('\n');
}

function filesIn(path: string): string[] {
  if (!statSync(path).isDirectory()) return [path];
  return globSync(SOURCES, { cwd: path, exclude: (name) => SKIP.test(basename(String(name))) }).map((file) => join(path, file));
}

function options() {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        duzelt: { type: 'boolean', default: false },
        uzunluk: { type: 'string', default: '100000' },
        hepsi: { type: 'boolean', default: false },
        json: { type: 'boolean', default: false },
        yardim: { type: 'boolean', short: 'h', default: false },
      },
    });
  } catch (error) {
    console.error(`${(error as Error).message}\n\n${HELP}`);
    process.exit(2);
  }
}

const { values, positionals } = options();
if (values.yardim) {
  console.log(HELP);
  process.exit(0);
}
const longest = Number(values.uzunluk);
if (!(longest > 0)) {
  console.error('--uzunluk pozitif bir sayı olmalı');
  process.exit(2);
}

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
    if ([lines[line - 1], lines[line - 2]].some((text) => text?.includes('kordugum: yoksay'))) continue;
    const report = look(regex);
    tally(report);
    if (!matters(report) && !(values.hepsi && report.kind === 'unknown')) continue;
    if (values.duzelt && regex.literal && 'fix' in report && report.fix) {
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

for (const path of positionals.length ? positionals : ['.']) {
  if (existsSync(path)) {
    for (const file of filesIn(path)) scan(file);
    continue;
  }
  const direct = /^\/(.+)\/([a-z]*)$/s.exec(path);
  if (!direct) {
    console.error(`${path}: böyle bir dosya yok, regex ise /.../ biçiminde yaz`);
    process.exit(2);
  }
  const regex = { source: direct[1]!, flags: direct[2]! };
  try {
    const report = look(regex);
    tally(report);
    findings.push({ regex: path, report });
  } catch (error) {
    console.error((error as Error).message);
    process.exit(2);
  }
}

if (values.json) console.log(JSON.stringify({ counts, findings }, null, 2));
else {
  for (const { file, line, column, regex, report } of findings) {
    const [, source, flags] = /^\/(.*)\/([a-z]*)$/s.exec(regex)!;
    console.log(describe(file ? `${file}:${line}:${column}  ` : '', { source: source!, flags: flags! }, report));
  }
  const parts = [`${counts.regex} regex`, `${counts.stuck} üstel`, `${counts.slow} yavaş`, `${counts.unknown} belirsiz`];
  if (values.duzelt) parts.push(`${counts.fixed} düzeltildi`);
  console.error(parts.join(', '));
}
process.exitCode = counts.stuck + counts.slow > counts.fixed ? 1 : 0;
