# Regex Doctor

Finds JavaScript regexes that hang on certain strings and writes a fast replacement that matches the same.

**[Open in the browser](https://osmantugraseker35-lab.github.io/regex-doctor/?lang=en)** · **[Download for Windows](https://github.com/osmantugraseker35-lab/regex-doctor/releases/latest/download/regex-doctor.exe)**

English · [Türkçe](#türkçe-kördüğüm)

![Regex Doctor](docs/screenshot-en.webp)

It finds which JavaScript regex hangs on which string (ReDoS) and writes in its place a fast one that is proven to match the same on every string. In Turkish the app is called kördüğüm.

`/^(\w+\s?)*$/` looks harmless and passes the tests. A 55-character string that fails at the end keeps it busy for seconds, an 80-character one for hours. Node runs on a single thread, so the server can answer no one meanwhile.

## Download

For Windows: [regex-doctor.exe](https://github.com/osmantugraseker35-lab/regex-doctor/releases/latest/download/regex-doctor.exe). Download and double-click; no installation. It is the same page as the browser demo.

It is unsigned, so Windows warns on first launch: "More info", then "Run anyway". It needs WebView2, which Windows 11 includes, and checks GitHub for a new version once at each launch.

If you use the old `kordugum.exe`, it cannot update itself: download `regex-doctor.exe` once by hand. Your saved data stays.

## Usage

```sh
npx github:osmantugraseker35-lab/regex-doctor src
```

```
src/a.js:1:11  exponential  /^(\w+\s?)*$/
  ~56 characters take one second: "aaa" + "a aa" × n + "!"
  /^(\w+(?!\w)\s?)*$/  matches the same, linear
1 regex, 1 exponential, 0 slow, 0 undecided
```

It takes files, folders or a single `'/regex/'`. The exit code is 1 when something is found.

| Option | |
| --- | --- |
| `--fix` | Writes the proven fixes to the files |
| `--max-length 5000` | Leaves out regexes that need a longer string than this to hang for a second, 100000 by default |
| `--all` | Lists the undecided ones too |
| `--json` | Prints the result as JSON |
| `--lang tr` | Language of the output, English by default |

To skip a regex, write `kordugum: ignore` on its line or the line above.

### ESLint

```sh
npm install -D github:osmantugraseker35-lab/regex-doctor
```

```js
import kordugum from 'kordugum/eslint';

export default [kordugum.configs.recommended];
```

`eslint --fix` applies the fixes. To change the limit: `'kordugum/slow-regex': ['error', { maxLength: 5000 }]`

### From code

```js
import { build, equal, inspect, parse } from 'kordugum';

const found = inspect(/(a+)+$/);
found.kind;                  // 'stuck'
found.fix.source;            // '(?<!a)(a+)$'
build(found.attack, 5);      // 'aaaaa0'

equal(parse('a|ab'), parse('ab|a'));  // { kind: 'different', text: 'ab' }
```

## How it works

**Finding.** A backtracking engine tries every way of reading a string. The regex is turned into an automaton and examined for how many different ways the same string can be read: if there are two paths from a state back to itself on the same letters, the count grows exponentially; if loops reading the same letters follow one another, it grows with the square or cube of the length. The engine stops at the first match, so the paths tried earlier are part of the state too, and `/^(a+)+/` is not blamed for nothing. The string found is run in an engine that counts steps, and nothing is reported unless the time is seen to grow.

**Fixing.** Small changes that stop a string being read two ways are tried: adding `(?!\w)` or `(?<!\s)`, excluding the next letter instead of `.*?`, leaving the backslash to one branch in `\\.|[^"]`, dropping a redundant branch, unrolling a nested loop and so on. This step only produces candidates; the proof decides whether they are right.

**Proof.** The old and new regex are walked side by side. Each state holds the next paths of both engines in priority order, with where each capture group starts. The number of reachable states is finite, so all are visited. If even one matches differently, the fix is thrown away and you keep the string on which they differ. Match position, groups and the following matches are compared, so `replace` and `split` give the same result too.

The reasoning behind the proof is in [docs/design.md](docs/design.md).

## Measurements

On 23,704 distinct regexes collected from popular npm packages, totals only:

| Verdict | Regexes | |
| --- | ---: | --- |
| Linear | 20,639 | proven |
| Slow (n² and above) | 2,692 | 654 became linear, 87 got lighter |
| Exponential | 76 | 38 became linear, 8 got lighter |
| Undecided | 297 | |

The strings found were also tried in Node 26's own engine: all 76 exponential ones and 2,677 of the 2,692 slow ones really did slow down. In the other 15 the engine looks at fixed letters and skips most of the string. Looking at one regex takes 0.2 ms at the median.

Against [recheck](https://github.com/makenowjust-labs/recheck), which does the same job, the verdicts agreed on 3,875 of a sample of 4000 regexes. No regex recheck found slow was called safe here. Six regexes it called safe did slow down in Node. With a 1.5 second limit per regex recheck was undecided on 71, this tool without a limit on 60. Total time was 332 seconds for recheck and 78 here.

Most slow ones have no fix, because a linear regex matching the same as `/\?.*$/` usually cannot be written. The remedy there is to limit the string length before the regex.

`node olcum/paketler.ts node_modules --recheck` repeats the measurement on a given folder.

The tests generate random regexes and compare the results with Node's own engine: matches on 6000 regexes, the "same" or "different" verdict on 20,000 pairs, and the matching of the fixed version of every slow regex found. The generated regexes change on every CI run.

## Limits

- Regexes with backreferences (`\1`) are examined but no fix is proposed. Where lookarounds are longer than one character, a fix cannot touch the lookaround itself.
- If `lastIndex` is set by hand, the added `(?<!…)` can change the result.
- The time given is an estimate from the engine's average speed. New Chrome speeds up some regexes that start with a loop, such as `/a+b/`, on its own; Node 26 does not yet.
- `new RegExp(…)` is seen only when called with a constant string. Those are reported but not changed in the file.

## Development

```sh
npm ci
npm test
npm run sayfa   # demo page, into dist-sayfa
```

Needs Node 24 or newer. The ambiguity criterion comes from Weber and Seidl, "On the degree of ambiguity of finite automata", 1991.

[MIT](LICENSE)

---

# Türkçe: kördüğüm

Belirli metinlerde kilitlenen JavaScript regexlerini bulup aynı eşleşen hızlı karşılığını yazar.

**[Tarayıcıda aç](https://osmantugraseker35-lab.github.io/regex-doctor/?lang=tr)** · **[Windows için indir](https://github.com/osmantugraseker35-lab/regex-doctor/releases/latest/download/regex-doctor.exe)**

[English](#regex-doctor) · Türkçe

![Regex Doctor, Türkçe arayüz](docs/screenshot-tr.webp)

JavaScript regex'lerinden hangisinin hangi metinle kilitlendiğini bulur. Yerine, her metinde aynı eşleştiğini kanıtladığı hızlı karşılığını yazar.

`/^(\w+\s?)*$/` masum görünür, testlerden de geçer. Sonu tutmayan 55 karakterlik bir metin ise onu saniyelerce, 80 karakterlik bir metin saatlerce uğraştırır. Node tek iş parçacığında çalıştığı için o sırada sunucu kimseye yanıt veremez.

## İndir

Eski `kordugum.exe` dosyasını kullanıyorsan kendini güncelleyemez: `regex-doctor.exe` dosyasını bir kez elle indir. Kayıtların durur.

Windows için [regex-doctor.exe](https://github.com/osmantugraseker35-lab/regex-doctor/releases/latest/download/regex-doctor.exe): indirip çift tıkla, kurulum istemez. Deneme sayfasının aynısıdır.

Exe imzasız olduğu için Windows ilk açılışta uyarır: "Ek bilgi", sonra "Yine de çalıştır". WebView2 ister, Windows 11'de hazır gelir. Her açılışta bir kez yeni sürüm için GitHub'a bakar.

## Kullanım

```sh
npx github:osmantugraseker35-lab/regex-doctor src --lang tr
```

```
src/a.js:1:22  üstel  /^(\w+\s?)*$/
  ~56 karakter bir saniye sürer: "aaa" + "a aa" × n + "!"
  /^(\w+(?!\w)\s?)*$/  aynı eşleşir, doğrusal
src/a.js:2:44  n^2  /\s+$/
  ~39984 karakter bir saniye sürer: " " × n + "a"
  /(?<!\s)\s+$/  aynı eşleşir, doğrusal
2 regex, 1 üstel, 1 yavaş, 0 belirsiz
```

Dosya, klasör ya da tek bir `'/regex/'` verilebilir. Bulgu varsa çıkış kodu 1 olur.

| Seçenek | |
| --- | --- |
| `--duzelt` | Kanıtlı düzeltmeleri dosyaya yazar |
| `--uzunluk 5000` | Bir saniye sürmesi için bundan uzun metin gerekiyorsa bildirmez, varsayılanı 100000 |
| `--hepsi` | Karar verilemeyenleri de yazar |
| `--json` | Sonucu JSON olarak yazar |
| `--lang tr` | Yazıları Türkçe verir, verilmezse İngilizce |

Bir regex'i atlamak için aynı satıra ya da üstüne `kordugum: yoksay` yaz.

### ESLint

```sh
npm install -D github:osmantugraseker35-lab/regex-doctor
```

```js
import kordugum from 'kordugum/eslint';

export default [kordugum.configs.onerilen];
```

Düzeltmeleri `eslint --fix` uygular. Eşiği değiştirmek için: `'kordugum/yavas-regex': ['error', { uzunluk: 5000 }]`

### Kod içinden

```js
import { build, equal, inspect, parse } from 'kordugum';

const found = inspect(/(a+)+$/);
found.kind;                  // 'stuck'
found.fix.source;            // '(?<!a)(a+)$'
build(found.attack, 5);      // 'aaaaa0'

equal(parse('a|ab'), parse('ab|a'));  // { kind: 'different', text: 'ab' }
```

## Nasıl çalışıyor

**Bulma.** Geri izleyen motor bir metni okumanın bütün yollarını dener. Regex bir otomata çevrilir ve aynı metnin kaç ayrı yoldan okunabildiğine bakılır: bir durumdan kendisine aynı harflerle iki yol varsa sayı katlanarak, aynı harfleri okuyan döngüler art arda diziliyse metnin karesi ya da küpüyle büyür. Motor ilk eşleşmede durduğu için daha önce denenen yollar da durumun parçasıdır, böylece `/^(a+)+/` boş yere suçlanmaz. Bulunan metin adım sayan bir motorda çalıştırılır, süreyi büyüttüğü görülmeden hiçbir şey bildirilmez.

**Düzeltme.** Aynı metni iki yoldan okutmayan küçük değişiklikler denenir: `(?!\w)` ya da `(?<!\s)` eklemek, `.*?` yerine sıradaki harfi dışlamak, `\\.|[^"]` içinde ters bölüyü tek seçeneğe bırakmak, gereksiz seçeneği atmak, iç içe döngüyü açmak gibi. Bu adım yalnızca aday üretir, doğruluğuna kanıt karar verir.

**Kanıt.** Eski ve yeni regex yan yana yürütülür. Her durum, iki motorun sıradaki yollarını öncelik sırasıyla ve hangi grubun nerede başladığıyla birlikte tutar. Ulaşılabilen durumların sayısı sonlu olduğundan hepsi gezilir. Biri bile farklı eşleşirse düzeltme atılır, elde ayrıldıkları metin kalır. Eşleşmenin yeri, grupları ve ardından gelen eşleşmeler karşılaştırılır, `replace` ve `split` de aynı sonucu verir.

## Ölçümler

npm'deki popüler paketlerden toplanan 23.704 ayrı regex'te, yalnızca toplam sayılar:

| Karar | Regex | |
| --- | ---: | --- |
| Doğrusal | 20.639 | kanıtlı |
| Yavaş (n² ve üstü) | 2.692 | 654'ü doğrusala indi, 87'si hafifledi |
| Üstel | 76 | 38'i doğrusala indi, 8'i hafifledi |
| Belirsiz | 297 | |

Bulunan metinler Node 26'nın kendi motorunda da denendi: 76 üstelin hepsi, 2.692 yavaşın 2.677'si gerçekten yavaşladı. Kalan 15'inde motor, sabit harflere bakıp metnin çoğunu atlıyor. Bir regex'e bakmak ortanca 0,2 ms sürüyor.

Aynı işi yapan [recheck](https://github.com/makenowjust-labs/recheck) ile 4000 regex'lik örneklemde kararlar 3.875 regex'te aynı çıktı. recheck'in yavaş bulduğu hiçbir regex'e burada güvenli denmedi. Onun güvenli dediği 6 regex ise Node'da gerçekten yavaşladı. Regex başına 1,5 saniye sınırla recheck 71, bu araç sınırsız 60 regex'te kararsız kaldı. Toplam süre recheck'te 332, burada 78 saniye.

Yavaşların çoğunun düzeltmesi yok, çünkü `/\?.*$/` gibi bir regex'in aynı eşleşen doğrusal karşılığı çoğu zaman yazılamıyor. Onlarda çare metnin boyunu regex'ten önce sınırlamak.

`node olcum/paketler.ts node_modules --recheck` aynı ölçümü verilen klasörde yapar.

Testler rastgele regex üretip sonuçları Node'un kendi motoruyla karşılaştırıyor: 6000 regex'te eşleşmeler, 20.000 çiftte "aynı" ya da "ayrı" kararı, bulunan yavaş regexlerde düzeltilmişin eşleşmesi. Üretilen regexler CI'da her çalışmada değişiyor.

## Sınırlar

- Geri başvurulu (`\1`) regexlere bakılır ama düzeltme önerilmez. Bakınması birden çok karakter olanlarda düzeltme bakınmanın kendisine dokunamaz.
- `lastIndex` elle ayarlanıyorsa eklenen `(?<!…)` sonucu değiştirebilir.
- Yazılan süre motorun ortalama hızına göre tahmindir. Yeni Chrome `/a+b/` gibi döngüyle başlayan regexlerin bir kısmını kendisi hızlandırıyor, Node 26 henüz yapmıyor.
- `new RegExp(…)` yalnızca sabit metinle çağrılmışsa görülür. Sabit metinle çağrılanlar bildirilir ama dosyada değiştirilmez.

## Geliştirme

```sh
npm ci
npm test
npm run sayfa   # deneme sayfası, dist-sayfa klasörüne
```

Node 24 ya da yenisi gerekir. Belirsizlik ölçütü Weber ve Seidl'in 1991 tarihli "On the degree of ambiguity of finite automata" makalesinden.

[MIT](LICENSE)
