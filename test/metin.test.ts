import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { words } from '../web/metin.ts';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('iki dilin anahtarları aynı ve boş yazı yok', () => {
  assert.deepEqual(Object.keys(words.tr).sort(), Object.keys(words.en).sort());
  for (const set of [words.en, words.tr]) for (const [key, value] of Object.entries(set)) assert.ok(value !== '', key);
});

test('sayfadaki her anahtarın çevirisi var, İngilizce sayfada Türkçe yazı yok', () => {
  const page = read('../web/index.html');
  const keys = [...page.matchAll(/data-t(?:-html)?="([^"]+)"/g)].map((m) => m[1]!);
  for (const [, list] of page.matchAll(/data-t-attr="([^"]+)"/g)) keys.push(...list!.split(';').map((pair) => pair.split(':')[1]!));
  for (const key of keys) assert.ok(key in words.en, key);
  // kordugum: ignore (girdi kendi kaynak dosyamız)
  const shown = page.replace(/<(script|style)[\s\S]*?<\/\1>|<button[^>]*class="dil"[^>]*>[^<]*<\/button>|data:image[^"]*|https:[^"]*/g, '');
  assert.doesNotMatch(shown, /[çğışöüÇĞİŞÖÜ]/);
});

test('arayüz kodunda Türkçe yazı yalnızca sözlükte', () => {
  for (const path of ['../web/sayfa.ts', '../web/yaris.ts', '../web/isci.ts', '../web/tema.ts']) {
    // kordugum: ignore (girdi kendi kaynak dosyamız)
    const code = read(path).replace(/\/\*[\s\S]*?\*\/|(^|\s)\/\/.*$/gm, '$1');
    // kordugum: ignore (girdi kendi kaynak dosyamız)
    assert.equal(code.match(/(['"`])(?:(?!\1)[^\\\n]|\\.)*?[çğışöüÇĞİŞÖÜ](?:(?!\1)[^\\\n]|\\.)*\1/g), null, path);
  }
});
