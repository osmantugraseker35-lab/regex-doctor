import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from '../src/attack.ts';
import { check } from '../src/check.ts';
import { parse } from '../src/parse.ts';
import { compile } from '../src/program.ts';
import { codesOf, makeRunner } from '../src/run.ts';
import { randomPattern, rng, seed } from './random.ts';

test('bilinen regexler', () => {
  const cases: [string, string][] = [
    ['^(a+)+$', 'stuck'],
    ['(a*)*b', 'stuck'],
    ['^(\\w+\\s?)*$', 'stuck'],
    ['(x+x+)+y', 'stuck'],
    ['^(\\w{1,100}\\s?){1,100}$', 'stuck'],
    ['(a?){30}a{30}', 'stuck'],
    ['<([a-z]+)([^<]+)*(?:>(.*)<\\/\\1>|\\s+\\/>)', 'stuck'],
    ['\\s+$', 'slow'],
    ['a+b', 'slow'],
    ['(\\d+)\\s*\\1$', 'slow'],
    ['^a+b', 'safe'],
    ['\\s+', 'safe'],
    ['(?<!\\s)\\s+$', 'safe'],
    // Tehlikeli görünürler ama öndeki seçenek hep tuttuğu için gerisi denenmez.
    ['^(a+)+', 'safe'],
    ['^(a+)+[^]*$', 'safe'],
    ['^(?:[^]*|(a+)+b)', 'safe'],
    ['^(?:(?:a|b)c?)+$', 'safe'],
  ];
  for (const [source, kind] of cases) assert.equal(check(source).kind, kind, source);
});

const LETTERS = ['a', 'b', ' '];
const words = (longest: number): string[] => {
  const out = [''];
  for (let i = 0; i < out.length; i++) if (out[i]!.length < longest) for (const letter of LETTERS) out.push(out[i]! + letter);
  return out;
};

/** Kısa parçalardan kurulan bütün yinelemeleri dener, adımı en hızlı büyüyeni döndürür. */
function steepest(source: string, flags: string): { ratio: number; text: string } {
  const pattern = parse(source, flags);
  const run = makeRunner(compile(pattern, pattern.body));
  const steps = (text: string) => run(codesOf(text, pattern.unicode), 20_000).steps;
  let best = { ratio: 0, text: '' };
  for (const lead of words(1)) {
    for (const pump of words(3).slice(1)) {
      if (pump.length > 1 && new Set(pump).size === 1) continue;
      for (const tail of ['', 'a', ' ', '\n']) {
        const at = (n: number) => steps(lead + pump.repeat(n) + tail);
        const [low, mid, high] = [at(12), at(24), at(48)];
        const ratio = (high - mid) / Math.max(24, mid - low);
        if (ratio > best.ratio) best = { ratio, text: `${lead}(${pump})${tail} ${low} ${mid} ${high}` };
      }
    }
  }
  return best;
}

test('doğrusal denen regex hiçbir yinelemede doğrusaldan hızlı büyümez, büyüyen de kaçmaz', () => {
  const counts: Record<string, number> = {};
  for (let i = 0; i < 240; i++) {
    const { source, flags } = randomPattern(rng(seed + i), { tangled: i % 4 !== 0 });
    const verdict = check(source, flags);
    counts[verdict.kind] = (counts[verdict.kind] ?? 0) + 1;
    const { ratio, text } = steepest(source, flags);
    const name = `/${source}/${flags} (${seed + i}) ${JSON.stringify(text)}`;
    if (verdict.kind === 'safe') assert.ok(ratio < 2.6, `doğrusal denmişti: ${name}`);
    else if (verdict.kind === 'unknown') assert.fail(`${verdict.reason}: ${name}`);
    else {
      const pattern = parse(source, flags);
      const run = makeRunner(compile(pattern, pattern.body));
      const at = (n: number) => run(codesOf(build(verdict.attack, n), pattern.unicode), 200_000).steps;
      assert.ok(at(48) - at(24) > 2.6 * (at(24) - at(12)) || at(48) >= 200_000, `yavaş denmişti: ${name}`);
    }
  }
  assert.ok(counts['safe']! > 10 && counts['slow']! > 10 && counts['stuck']! > 10, JSON.stringify(counts));
});

test('iki okunuş aynı metni ayrı yollardan geçirir', () => {
  const readings = (source: string) => {
    const verdict = check(source);
    assert.ok('readings' in verdict && verdict.readings, source);
    const { word, places, rounds } = verdict.readings;
    return { word, parts: places.map((reading) => reading.map((place) => place && source.slice(place.from, place.to))), rounds };
  };
  assert.deepEqual(readings('^(\\w+\\s?)*$'), {
    word: 'aa aa',
    parts: [['\\w', '\\w', '\\s', '\\w', '\\w'], ['\\w', '\\w', '\\s', '\\w', '\\w']],
    rounds: [[1, 1, 1, 2, 3], [1, 2, 2, 3, 4]],
  });
  // Başlamamış okunuşun yeri yoktur.
  assert.deepEqual(readings('\\s+$').parts, [[undefined, undefined], ['\\s', '\\s']]);

  for (const source of ['(a+)+$', '(?:a|a)*b', '(x+x+)+y', '^(?:(?:ab)*)*c$', '(a*)*b', '^(.*?),(.*?),x$', '(?:a|b|ab)*c']) {
    const { word, parts, rounds } = readings(source);
    const verdict = check(source);
    const places = 'readings' in verdict ? verdict.readings!.places : [];
    assert.notDeepEqual([places[0], rounds[0]], [places[1], rounds[1]], source);
    for (const reading of parts) {
      [...word].forEach((letter, i) => reading[i] && assert.match(letter, new RegExp(`^${reading[i]}$`), source));
    }
  }
});
