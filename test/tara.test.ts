import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { extract } from '../src/extract.ts';
import { scan } from '../web/tara.ts';

const sources = (code: string) => scan(code).map(({ source, flags }) => `${source}/${flags}`);

test('bölme ile regexi ayırır', () => {
  assert.deepEqual(sources('a = b / c / d; x = /e/g; y = (1) / 2 / 3; if (z) /f/.test(z)'), ['e/g', 'f/']);
  assert.deepEqual(sources('`${/a/.test(`${1 / 2}`)} /b/` // /c/\n/* /d/ */ "/e/"; i++ / 2 / i'), ['a/']);
  assert.deepEqual(sources('function f() { return /[/]a/ }\n/b/.exec(x); o = { a: 1 } / 2 / 3'), ['[/]a/', 'b/']);
  assert.deepEqual(sources('const a = <b>don\'t</b>;\nconst c = /d/;'), ['d/']);
});

test('RegExp çağrısındaki metni okur', () => {
  assert.deepEqual(sources(String.raw`new RegExp("\\d+", 'g'); RegExp('\u0061'); RegExp(x); new RegExp('a' + b); y.RegExp('c')`), ['\\d+/g', 'a/']);
});

test('gerçek paketlerde oxc ile aynı regexleri bulur', () => {
  const files = globSync('node_modules/**/*.{js,cjs,mjs,ts}').filter((file) => !file.endsWith('.d.ts')).sort();
  let [total, missed, extra] = [0, 0, 0];
  for (const file of files) {
    const code = readFileSync(file, 'utf8');
    if (code.length > 1_500_000) continue;
    let expected;
    try {
      expected = extract(file, code);
    } catch {
      continue;
    }
    const key = ({ start, end }: { start: number; end: number }) => `${start}-${end}`;
    const [right, mine] = [new Set(expected.map(key)), new Set(scan(code).map(key))];
    total += right.size;
    missed += [...right].filter((each) => !mine.has(each)).length;
    extra += [...mine].filter((each) => !right.has(each)).length;
    if (process.env['AYRINTI'] && (missed || extra)) console.log(file, [...right].filter((each) => !mine.has(each)), [...mine].filter((each) => !right.has(each)));
  }
  assert.ok(total > 500, `${total} regex`);
  assert.ok(missed + extra <= total / 200, `${total} regexin ${missed} tanesi kaçtı, ${extra} fazla`);
  console.log(`${total} regex, ${missed} kaçan, ${extra} fazla`);
});
