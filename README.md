# Regex Doctor

[Türkçe](#türkçe-kördüğüm)

Finds JavaScript regexes that hang on a hostile string (ReDoS), shows the string, and writes a replacement that is proven to match exactly the same way.

**[Try it in the browser](https://osmantugraseker35-lab.github.io/regex-doctor/)**: paste a regex, or open a source file.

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
| `--lang en` | Language of the output, the system language by default |

To skip a regex, write `kordugum: ignore` on its line or the line above.

ESLint, with `npm install -D github:osmantugraseker35-lab/regex-doctor`:

```js
import kordugum from 'kordugum/eslint';

export default [kordugum.configs.recommended];
```

`eslint --fix` applies the fixes. To change the limit: `'kordugum/slow-regex': ['error', { maxLength: 5000 }]`

**How it works.** The regex becomes an automaton and is checked for strings that can be read along many paths. A candidate fix is kept only after both engines are walked side by side through every state they can reach, including capture groups and match position. One differing state throws the candidate away.

In 23,704 regexes collected from popular npm packages it found 76 exponential ones, and all 76 really did hang Node.

## Download

If you use the old `kordugum.exe`, it cannot update itself: download `regex-doctor.exe` once by hand. Your saved data stays.

[regex-doctor.exe](https://github.com/osmantugraseker35-lab/regex-doctor/releases/latest/download/regex-doctor.exe) for Windows runs the same page as the browser demo, no installation. It is unsigned, so Windows warns on first launch: "More info", then "Run anyway". It needs WebView2, which Windows 11 includes, and checks GitHub for an update once at each launch.

## Türkçe: kördüğüm

JavaScript regex'lerinden hangisinin hangi metinle kilitlendiğini bulur. Yerine, her metinde aynı eşleştiğini kanıtladığı hızlı karşılığını yazar.

*[English below](#english)*

**[Tarayıcıda dene](https://osmantugraseker35-lab.github.io/regex-doctor/)**

![Deneme sayfası: /^(\w+\s?)*$/ 56 karakterle bir saniye kilitleniyor, aynı harfler döngünün üç turuna da dört turuna da bölünebiliyor, \w+ ardına (?!\w) eklenince çözülüyor](docs/sayfa.png)

`/^(\w+\s?)*$/` masum görünür, testlerden de geçer. Sonu tutmayan 55 karakterlik bir metin ise onu saniyelerce, 80 karakterlik bir metin saatlerce uğraştırır. Node tek iş parçacığında çalıştığı için o sırada sunucu kimseye yanıt veremez.

## İndir

Eski `kordugum.exe` dosyasını kullanıyorsan kendini güncelleyemez: `regex-doctor.exe` dosyasını bir kez elle indir. Kayıtların durur.

Windows için [regex-doctor.exe](https://github.com/osmantugraseker35-lab/regex-doctor/releases/latest/download/regex-doctor.exe): indirip çift tıkla, kurulum istemez. Deneme sayfasının aynısıdır.

Exe imzasız olduğu için Windows ilk açılışta uyarır: "Ek bilgi", sonra "Yine de çalıştır". WebView2 ister, Windows 11'de hazır gelir. Her açılışta bir kez yeni sürüm için GitHub'a bakar.

## Kullanım

```sh
npx github:osmantugraseker35-lab/regex-doctor src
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
| `--dil en` | Yazıları İngilizce verir, verilmezse sistemin dili kullanılır |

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
