import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it, test } from 'node:test';
import { RuleTester } from 'eslint';
import plugin from '../src/eslint.ts';
import { extract } from '../src/extract.ts';

const folder = mkdtempSync(join(tmpdir(), 'kordugum-'));
after(() => rmSync(folder, { recursive: true }));

const cli = join(import.meta.dirname, '../src/cli.ts');
const run = (...args: string[]) => {
  const { status, stdout, stderr } = spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });
  return { status, stdout, stderr };
};

test('kaynaktaki regexler bulunur', () => {
  const code = "const a: RegExp = /a+/g; const b = 6 / 2 / 1; new RegExp('b\\\\d', 'i'); RegExp(`c`); new RegExp(name); new RegExp('(');";
  assert.deepEqual(
    extract('x.ts', code).map(({ source, flags, literal }) => [source, flags, literal]),
    [['a+', 'g', true], ['b\\d', 'i', false], ['c', '', false]],
  );
});

test('komut satırı bildirir, düzeltir ve çıkış kodu verir', () => {
  const file = join(folder, 'a.js');
  writeFileSync(file, 'const x = /^(\\w+\\s?)*$/;\nconst y = /\\d+/g; // Ünlü\nconst z = /\\s+$/;\n// kordugum: yoksay\nconst w = /(a+)+$/;\n');
  const first = run('--json', folder);
  assert.equal(first.status, 1);
  const { counts, findings } = JSON.parse(first.stdout);
  assert.deepEqual(counts, { regex: 3, stuck: 1, slow: 1, unknown: 0, fixed: 0 });
  assert.deepEqual(findings.map((finding: { line: number; column: number }) => [finding.line, finding.column]), [[1, 11], [3, 11]]);

  assert.equal(run('--uzunluk', '1000', folder).stdout.match(/a\.js/g)?.length, 1);

  assert.equal(run('--duzelt', folder).status, 0);
  assert.equal(readFileSync(file, 'utf8'), 'const x = /^(\\w+(?!\\w)\\s?)*$/;\nconst y = /\\d+/g; // Ünlü\nconst z = /(?<!\\s)\\s+$/;\n// kordugum: yoksay\nconst w = /(a+)+$/;\n');
  assert.equal(run(folder).status, 0);

  assert.equal(run('/^a+$/').status, 0);
  assert.equal(run('/(/').status, 2);
  assert.equal(run('yok').status, 2);
  assert.equal(run('--olmayan').status, 2);
});

test('iki dilde yazar, İngilizce seçenekler de geçer', () => {
  const file = join(folder, 'b.js');
  writeFileSync(file, 'const x = /^(\\w+\\s?)*$/;\n// kordugum: ignore\nconst w = /(a+)+$/;\n');
  const english = run('--lang', 'en', file);
  assert.match(english.stdout, /exponential .*\n  ~\d+ characters take one second: .*\n .* matches the same, linear\n$/);
  assert.equal(english.stderr, '1 regex, 1 exponential, 0 slow, 0 undecided\n');
  assert.match(run('--dil', 'tr', file).stdout, /~\d+ karakter bir saniye sürer/);
  assert.match(run('--lang', 'en', '/\\p{RGI_Emoji}+/v').stdout, /undecided .*\n .*holds strings longer/);
  assert.equal(run('--lang', 'de', file).status, 2);
  assert.match(run('--lang', 'en', '--help').stdout, /--max-length/);
  assert.equal(run('--fix', '--lang', 'en', file).stderr, '1 regex, 1 exponential, 0 slow, 0 undecided, 1 fixed\n');
});

RuleTester.describe = describe as typeof RuleTester.describe;
RuleTester.it = it as typeof RuleTester.it;
assert.equal(plugin.configs.recommended.rules['kordugum/slow-regex'], 'error');
new RuleTester().run('yavas-regex', plugin.rules['yavas-regex'], {
  valid: ['/^a+$/', 'a / b / c', { code: '/\\s+$/', options: [{ uzunluk: 1000 }] }, { code: '/\\s+$/', options: [{ maxLength: 1000 }] }, 'new RegExp(x)'],
  invalid: [
    { code: 'x = /^(a+)+$/i', output: 'x = /^(a+)$/i', errors: [{ messageId: 'stuck' }] },
    { code: "new RegExp('a+b')", output: null, errors: [{ messageId: 'slow' }] },
  ],
});

test('sistem Türkçe olsa da varsayılan İngilizce, --lang tr ile Türkçe', () => {
  const env = { ...process.env, NO_COLOR: '1', LC_ALL: 'tr_TR.UTF-8', LANG: 'tr_TR.UTF-8' };
  const turkish = (...args: string[]) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', env });
  assert.match(turkish('--help').stdout, /^kordugum \[options\][^]*--lang <tr\|en> +language of the output, English by default/);
  assert.equal(turkish('/^a+$/').stderr, '1 regex, 0 exponential, 0 slow, 0 undecided\n');
  assert.match(turkish('--lang', 'tr', '--help').stdout, /^kordugum \[seçenekler\]/);
  const [en, tr] = ['en', 'tr'].map((lang) => turkish('--json', '--lang', lang, '/^(a+)+$/', '/\\p{RGI_Emoji}+/v'));
  assert.deepEqual([en!.status, en!.stdout], [tr!.status, tr!.stdout]);
});
