import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parse } from '../src/parse.ts';
import { print } from '../src/print.ts';
import { compile } from '../src/program.ts';
import { codesOf, makeRunner } from '../src/run.ts';
import { randomPattern, randomText, rng, seed } from './random.ts';

function ours(source: string, flags: string, text: string): (string | undefined)[] | null {
  const pattern = parse(source, flags);
  const { caps } = makeRunner(compile(pattern, pattern.body))(codesOf(text, pattern.unicode));
  if (!caps) return null;
  const letters = pattern.unicode ? [...text] : text.split('');
  return Array.from({ length: caps.length / 2 }, (_, i) => (caps[i * 2]! < 0 || caps[i * 2 + 1]! < 0 ? undefined : letters.slice(caps[i * 2], caps[i * 2 + 1]).join('')));
}

function check(source: string, flags: string, text: string) {
  const real = new RegExp(source, flags).exec(text);
  assert.deepEqual(ours(source, flags, text), real && [...real], `/${source}/${flags} ${JSON.stringify(text)}`);
}

test('elle yazılmış regexler motorla aynı eşleşir', () => {
  const cases: [string, string, string[]][] = [
    ['(a*)*', '', ['', 'aaa', 'b']],
    ['(?:(a)|b)*', '', ['ab', 'ba', 'aab']],
    ['(z)((a+)?(b+)?(c))*', '', ['zaacbbbcac']],
    ['(?=(a+))a*b\\1', '', ['baaabac']],
    ['(?<=(\\d+)(\\d+))$', '', ['1053']],
    ['(?<=\\1(a))b', '', ['aab', 'ab']],
    ['(?<!a)b', '', ['ab', 'cb', 'b']],
    ['(?:a*?){2,3}b', '', ['aaab', 'b']],
    ['\\bfoo\\B', '', ['foo', 'foob', ' foobar']],
    ['^b$', 'm', ['a\nb\nc', 'ab']],
    ['[^]', '', ['\n']],
    ['[\\w-a]+', '', ['x-a']],
    ['[a-\\d]+', '', ['a-9b']],
    ['\\101\\x41\\u0041\\cA\\0', '', ['AAA\x01\0']],
    ['\\c', '', ['\\c']],
    ['a{,2}b{', '', ['a{,2}b{']],
    ['(?<yil>\\d{4})-\\k<yil>', '', ['2024-2024', '2024-2023']],
    ['\\k<a>', '', ['k<a>']],
    ['ſ', 'i', ['s', 'S', 'ſ']],
    ['ſ', 'iu', ['s', 'S', 'ſ']],
    ['\\w', 'iu', ['ſ', '\u212a']],
    ['\\W', 'iu', ['s', 'ſ', '-']],
    ['[^\\W]', 'iu', ['s', 'ſ', '-']],
    ['İ|ı', 'i', ['i', 'I', 'İ', 'ı']],
    ['\\p{Lu}+', 'u', ['aÇŞĞb', '𐐀']],
    ['[\\p{L}--[a-z]]+', 'v', ['abcÇD']],
    ['[\\w&&[^\\d]]+', 'v', ['12ab']],
    ['\\ud83d\\ude00', 'u', ['😀']],
    ['^.$', 'u', ['😀']],
    ['^.$', '', ['😀', 'a']],
    ['(?i:a)b', '', ['Ab', 'AB']],
    ['(?-i:a)b', 'i', ['aB', 'AB']],
    ['(a)|(b)\\1', '', ['b', 'a']],
    ['(?:(?=(a))a)+b', '', ['aab']],
    ['(?=a)*b', '', ['b', 'ab']],
    ['(?<a>x)|(?<a>y)\\k<a>', '', ['yy', 'x']],
  ];
  for (const [source, flags, texts] of cases) for (const text of texts) check(source, flags, text);
});

test('rastgele regexler motorla aynı eşleşir', () => {
  for (let i = 0; i < 6000; i++) {
    const random = rng(seed + i);
    const { source, flags } = randomPattern(random, { looks: true, backs: true });
    for (let k = 0; k < 8; k++) check(source, flags, randomText(random, 9));
  }
});

test('yazdırılan regex kendisidir', () => {
  for (let i = 0; i < 3000; i++) {
    const { source, flags } = randomPattern(rng(seed + i), { looks: true, backs: true });
    assert.equal(print(parse(source, flags).body), source);
  }
});
