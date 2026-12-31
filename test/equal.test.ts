import assert from 'node:assert/strict';
import { test } from 'node:test';
import { equal } from '../src/equal.ts';
import { parse } from '../src/parse.ts';
import { randomPattern, rng, seed } from './random.ts';

const compare = (a: string, b: string, flags = '') => equal(parse(a, flags), parse(b, flags));

test('bilinen çiftler', () => {
  const pairs: [string, string, 'equal' | 'different'][] = [
    ['(a+)+', '(a+)', 'equal'],
    ['(a*)*', '(a*)', 'different'],
    ['(a*)*', '(a+)?', 'equal'],
    ['(?:a|a)*', 'a*', 'equal'],
    ['(a)+', '(a+)', 'different'],
    ['a|ab', 'ab|a', 'different'],
    ['^(?:a|ab)$', '^(?:ab|a)$', 'equal'],
    ['\\s+$', '(?<!\\s)\\s+$', 'equal'],
    ['\\s*$', '(?:(?<!\\s)\\s+)?$', 'equal'],
    // Boşlukları alan eşleşmeden sonra ilki metnin sonunda bir de boş eşleşir.
    ['\\s*$', '(?<!\\s)\\s*$', 'different'],
    ['a+?', 'a', 'equal'],
    ['a+', 'a+?', 'different'],
    ['^(.*?),(.*)$', '^([^,\\n\\r\\u2028\\u2029]*),(.*)$', 'equal'],
    ['^(.*),(.*)$', '^([^,\\n\\r\\u2028\\u2029]*),(.*)$', 'different'],
    ['(\\w+\\s?)*$', '(\\w+\\s?)*$', 'equal'],
    ['[a-z]+', '[a-zA-Z]+', 'different'],
  ];
  for (const [a, b, kind] of pairs) assert.equal(compare(a, b).kind, kind, `${a}  ${b}`);
  assert.equal(compare('[a-z]+', '[a-zA-Z]+', 'i').kind, 'equal');
  // Uzun bakınma: aynıysa kanıt yürür, değişmişse karar verilmez.
  assert.equal(compare('^(?!.*xx)(?:a+)+$', '^(?!.*xx)a+$').kind, 'equal');
  assert.equal(compare('^(?!.*xx)a+$', '^(?!.*x)a+$').kind, 'unknown');
  assert.equal(compare('^\\s+|\\s+$', '^\\s+|(?<!\\s)\\s+$').kind, 'equal');
  // Tek eşleşmede aynı, ikinci eşleşmede ayrı.
  assert.deepEqual(compare('a', '(?<!a)a'), { kind: 'different', text: 'aa' });
});

const LETTERS = ['a', 'b', ' ', '\n'];
const texts = [''];
for (let i = 0; texts[i]!.length < 5; i++) for (const letter of LETTERS) texts.push(texts[i]! + letter);

const result = (regex: RegExp, text: string) => JSON.stringify(Array.from(text.matchAll(regex), (match) => match.indices));

test('eşit denenler gerçek motorda hep aynı, farklı denenler verilen metinde ayrı eşleşir', () => {
  const counts: Record<string, number> = {};
  for (let i = 0; i < 20_000; i++) {
    const random = rng(seed + i);
    const pattern = randomPattern(random, { looks: i % 3 === 0 });
    const { source, flags } = pattern;
    const other = mutate(source, flags, random);
    if (!other) continue;
    const found = compare(source, other, flags);
    counts[found.kind] = (counts[found.kind] ?? 0) + 1;
    const a = new RegExp(source, `${flags}dg`);
    const b = new RegExp(other, `${flags}dg`);
    const name = `/${source}/${flags} /${other}/ (${seed + i})`;
    if (found.kind === 'different') assert.notEqual(result(a, found.text), result(b, found.text), `${name} ${JSON.stringify(found)}`);
    if (found.kind === 'equal') {
      for (const text of texts) if (result(a, text) !== result(b, text)) assert.fail(`${name} ${JSON.stringify(text)}`);
    }
  }
  assert.ok(counts['equal']! > 1000 && counts['different']! > 1000, JSON.stringify(counts));
});

/** Bazen aynı kalan küçük değişiklikler. */
function mutate(source: string, flags: string, random: (below: number) => number): string | undefined {
  const changes: [RegExp, string][] = [
    [/\*(?!\?)/g, '+'], [/\+(?!\?)/g, '*'], [/\*(?!\?)/g, '*?'], [/\(\?:([^()]*)\)/g, '$1'], [/a/g, '(?:a|a)'], [/a\*/g, '(?:a+)*'],
    [/a\+/g, 'aa*'], [/\{2\}/g, '{1,2}'], [/\^/g, ''], [/\\w/g, '[a-zA-Z0-9_]'], [/([a-c.])\?/g, '(?:$1|)'], [/a/g, '(?=a)a'], [/\+(?!\?)/g, '{1,}'],
    [/([ab])\*(?!\?)/g, '$1*(?!$1)'], [/\|/g, '||'], [/\)\*(?!\?)/g, ')*(?:)'], [/b/g, 'b{1}'],
  ];
  const [from, to] = changes[random(changes.length)]!;
  const places = [...source.matchAll(from)];
  const place = places[random(Math.max(1, places.length))];
  if (!place) return undefined;
  const start = place.index;
  const next = source.slice(0, start) + place[0].replace(new RegExp(from.source), to) + source.slice(start + place[0].length);
  try {
    new RegExp(next, flags);
    return next;
  } catch {
    return undefined;
  }
}
