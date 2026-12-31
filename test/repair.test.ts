import assert from 'node:assert/strict';
import { test } from 'node:test';
import { check } from '../src/check.ts';
import { parse } from '../src/parse.ts';
import { repair } from '../src/repair.ts';
import { randomPattern, rng, seed } from './random.ts';

test('bilinen düzeltmeler', () => {
  const cases: [string, string, string][] = [
    ['^(a+)+$', '', '^(a+)$'],
    ['^(\\w+\\s?)*$', '', '^(\\w+(?!\\w)\\s?)*$'],
    ['^(?:\\s*\\w+\\s*)*$', '', '^(?:\\s*\\w+(?:\\s+\\w+)*\\s*)?$'],
    ['\\s+$', '', '(?<!\\s)\\s+$'],
    ['^\\s+|\\s+$', 'g', '^\\s+|(?<!\\s)\\s+$'],
    ['\\s*[+,]\\s*', '', '(?:(?<!\\s)\\s+)?[+,]\\s*'],
    ['^\\d*\\.?\\d+$', '', '^(?:\\d+(?:\\.\\d+)?|\\.\\d+)$'],
    ['\\((?:[^()]|<x>)*\\)', '', '\\([^()]*\\)'],
    ["^'((?:\\\\.|[^'])*)'", 's', "^'((?:\\\\.|[^'\\\\]|\\\\(?![^']))*)'"],
    ['^(?:\\w|#[a-f]{1,6})+;', '', '^(?:\\w|#(?:[a-f]{6}|[a-f]{1,5}(?![a-f])))+;'],
    ['.*.*=.*', '', '(?<!.).*=.*'],
    ['\\p{L}+\\d', 'u', '(?<!\\p{L})\\p{L}+\\d'],
    ['^(.*?)\\s*$', '', '^((?:.*\\S)?)\\s*$'],
  ];
  for (const [source, flags, fixed] of cases) {
    const found = repair(parse(source, flags));
    assert.equal(found?.source, fixed);
    assert.equal(check(fixed, flags).kind, 'safe');
  }
});

test('düzeltmesi olmayana dokunulmaz', () => {
  // Her <!-- satır sonuna kadar tarar, regex ile kaçışı yok.
  assert.equal(repair(parse('<!--(.*?)-->')), undefined);
  assert.equal(repair(parse('(\\d+)\\s*\\1$')), undefined);
});

const LETTERS = ['a', 'b', ' ', '1'];
const texts = [''];
for (let i = 0; texts[i]!.length < 5; i++) for (const letter of LETTERS) texts.push(texts[i]! + letter);

test('düzeltilen regex gerçek motorda aynı eşleşir ve yavaşlatılamaz', () => {
  let [broken, fixed] = [0, 0];
  for (let i = 0; i < 500; i++) {
    const { source } = randomPattern(rng(seed + i), { tangled: true });
    const before = check(source);
    if (before.kind === 'safe') continue;
    broken++;
    const found = repair(parse(source), { tries: 150 });
    if (!found) continue;
    const name = `/${source}/ -> /${found.source}/ (${seed + i})`;
    const after = check(found.source);
    if (found.degree === 1) {
      fixed++;
      assert.equal(after.kind, 'safe', name);
    }
    const [a, b] = [new RegExp(source, 'dg'), new RegExp(found.source, 'dg')];
    const run = (regex: RegExp, text: string) => JSON.stringify(Array.from(text.matchAll(regex), (match) => match.indices));
    for (const text of texts) if (run(a, text) !== run(b, text)) assert.fail(`${name} ${JSON.stringify(text)}`);
  }
  assert.ok(broken > 100 && fixed > broken / 3, `${broken} bozuk, ${fixed} düzeldi`);
});
