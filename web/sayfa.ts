import type { Danger, Equality, Report } from '../src/index.ts';
import { type Attack, build } from '../src/attack.ts';
import type { Answer, Ask } from './isci.ts';
import { type Spot, scan } from './tara.ts';
import type { Lap, RaceJob } from './yaris.ts';

type Child = Node | string;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, string> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) node.setAttribute(name, value);
  node.append(...children);
  return node;
}

function svg(tag: string, props: Record<string, string | number>, ...children: Child[]): SVGElement {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(props)) node.setAttribute(name, String(value));
  node.append(...children);
  return node;
}

const $ = <T extends Element>(selector: string) => document.querySelector<T>(selector)!;
const number = new Intl.NumberFormat('tr');

function read(text: string): { source: string; flags: string } | undefined {
  const parts = /^\/(.+)\/([a-z]*)$/s.exec(text.trim());
  if (parts) return { source: parts[1]!, flags: parts[2]! };
  return text.trim() ? { source: text.trim(), flags: '' } : undefined;
}

/** Görünmeyen karakterler de seçilsin. */
const visible = (text: string) => text.replaceAll(' ', '␣').replaceAll('\n', '↵').replaceAll('\t', '⇥');

const power = (degree: number) => ['', '', 'karesiyle', 'küpüyle'][Math.round(degree)] ?? `${Math.round(degree)}. kuvvetiyle`;

function textOfLength(attack: Attack, length: number): string {
  const [one, two] = [build(attack, 1).length, build(attack, 2).length];
  return build(attack, Math.max(1, Math.ceil((length - one) / (two - one)) + 1));
}

function attackText({ pumps, tail }: Attack): HTMLElement {
  const line = el('code', { class: 'metin' });
  for (const { lead, word } of pumps) {
    if (lead) line.append(visible(lead));
    line.append(el('mark', {}, visible(word)), el('sub', {}, '× n'));
  }
  if (tail) line.append(visible(tail));
  return line;
}

/** Aynı harfleri regex'in hangi parçasının okuduğu: her okunuş ayrı bir ip. */
function cords(source: string, readings: NonNullable<Danger['readings']>): HTMLElement {
  const [wide, letterY] = [13.2, 156];
  const [first, second] = readings.places;
  const all = [...readings.word];
  const parts = all.findIndex((_, i) => first[i]?.from !== second[i]?.from || readings.rounds[0][i] !== readings.rounds[1][i]);
  const start = Math.max(0, Math.min(parts - 2, all.length - 6));
  const letters = all.slice(start, start + 6);
  const shown = readings.places.map((reading) => reading.slice(start, start + 6));
  const sameWay = shown[0]!.every((place, i) => place?.from === shown[1]![i]?.from);
  const high = letterY + (sameWay ? 62 : 34);
  const before = shown.flat().some((place) => !place);
  const left = before ? 92 : 8;
  const width = Math.max(left + source.length * wide + 8, sameWay ? 330 : 260);
  const spacing = Math.min(90, (width - 60) / letters.length);
  const middle = Math.min(left + (source.length * wide) / 2, width / 2);
  const letterX = (i: number) => Math.max(40, middle - ((letters.length - 1) * spacing) / 2) + i * spacing;
  const placeX = (place: { from: number; to: number } | undefined, side: number) =>
    place ? left + ((place.from + place.to) / 2) * wide + side : 40 + side;

  const drawing = svg('svg', { viewBox: `0 0 ${width} ${high}`, width, height: high, role: 'img', 'aria-label': `${readings.word} metninin iki ayrı okunuşu` });
  const names = ['bir', 'iki'];
  const used = shown.map((reading) => new Map(reading.map((place) => [`${place?.from}`, place])));
  used.forEach((places, side) => {
    for (const place of places.values()) {
      const [from, to] = place ? [left + place.from * wide, left + place.to * wide] : [4, 78];
      drawing.append(svg('line', { x1: from + 1, x2: to - 1, y1: 34 + side * 5, y2: 34 + side * 5, class: `alt ${names[side]}` }));
    }
  });
  if (before) drawing.append(svg('text', { x: 41, y: 24, class: 'basla' }, 'başlamadı'));
  const text = svg('text', { x: left, y: 25, class: 'kaynak', textLength: source.length * wide, 'xml:space': 'preserve' });
  text.textContent = source;
  drawing.append(text);

  letters.forEach((letter, i) => {
    const places = shown.map((reading) => reading[i]);
    const parted = places[0]?.from !== places[1]?.from;
    places.forEach((place, side) => {
      const shift = side ? 4 : -4;
      const [x1, x2] = [placeX(place, shift), letterX(i) + shift];
      const path = `M${x1} 44 C${x1} 106, ${x2} 94, ${x2} ${letterY}`;
      const state = parted ? 'ayri' : 'ayni';
      drawing.append(svg('path', { d: path, class: `ip ${names[side]} ${state}` }), svg('path', { d: path, class: `iplik ${state}` }));
    });
    drawing.append(
      svg('rect', { x: letterX(i) - 13, y: letterY + 1, width: 26, height: 28, rx: 3, class: 'harf' }),
      svg('text', { x: letterX(i), y: letterY + 21, class: 'harf-yazi' }, visible(letter)),
    );
  });
  if (sameWay) {
    // Aynı parçalardan geçiyorlar, ayrıldıkları yer döngünün turu.
    readings.rounds.forEach((rounds, side) => {
      const y = letterY + 39 + side * 14;
      const mine = rounds.slice(start, start + 6);
      mine.forEach((round, i) => {
        if (round === mine[i - 1]) return;
        const last = mine.lastIndexOf(round);
        drawing.append(svg('line', { x1: letterX(i) - 12, x2: letterX(last) + 12, y1: y, y2: y, class: `tur ${names[side]}` }));
      });
      drawing.append(svg('text', { x: letterX(letters.length - 1) + 22, y: y + 5, class: `tur-yazi ${names[side]}` }, `${new Set(mine).size} tur`));
    });
  }
  return el('div', { class: 'dugum', tabindex: '0' }, drawing);
}

/** Eklenen yerleri işaretler. */
function marked(source: string, fixed: string): HTMLElement {
  const parts = (text: string): string[] => text.match(/\\u....|\\.|[^]/g) ?? [];
  const [before, after] = [parts(source), parts(fixed)];
  const size = before.length + 1;
  const table = Array.from({ length: after.length + 1 }, () => new Uint16Array(size));
  for (let i = after.length - 1; i >= 0; i--) {
    for (let j = before.length - 1; j >= 0; j--) {
      table[i]![j] = after[i] === before[j] ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
    }
  }
  const code = el('code');
  let fresh = '';
  const flush = () => {
    if (fresh) code.append(el('ins', {}, fresh));
    fresh = '';
  };
  for (let i = 0, j = 0; i < after.length; ) {
    // Eklenen parça bölünmesin: aynı uzunlukta eşleşme varsa sonraki harfe bırak.
    if (after[i] === before[j] && !(fresh && table[i + 1]![j] === table[i]![j])) {
      flush();
      code.append(after[i]!);
      i++;
      j++;
    } else if (j < before.length && table[i]![j + 1]! >= table[i + 1]![j]!) j++;
    else fresh += after[i++];
  }
  flush();
  return code;
}

let racer: Worker | undefined;

function race(job: RaceJob): HTMLElement {
  racer?.terminate();
  const high = 220;
  const drawing = svg('svg', { role: 'img', 'aria-label': 'Metin boyuna göre süre' });
  const caption = el('p', { class: 'olcum' }, 'Ölçülüyor…');
  const laps: Exclude<Lap, 'bitti'>[] = [];

  const draw = (done: boolean) => {
    const last = laps.at(-1);
    const width = drawing.clientWidth;
    if (!last || !width) return;
    drawing.setAttribute('viewBox', `0 0 ${width} ${high}`);
    const top = Math.max(50, ...laps.map((lap) => lap.before));
    const x = (length: number) => 12 + (length / last.length) * (width - 30);
    const y = (ms: number) => high - 26 - (ms / top) * (high - 52);
    const line = (pick: (lap: Exclude<Lap, 'bitti'>) => number) => laps.map((lap) => `${x(lap.length).toFixed(1)},${y(pick(lap)).toFixed(1)}`).join(' ');
    drawing.replaceChildren(
      svg('line', { x1: 12, x2: width - 18, y1: high - 26, y2: high - 26, class: 'eksen' }),
      svg('text', { x: 12, y: high - 8, class: 'eksen-yazi' }, '0'),
      svg('text', { x: width - 18, y: high - 8, class: 'eksen-yazi son' }, `${number.format(last.length)} karakter`),
      ...(job.fixed === undefined ? [] : [svg('polyline', { points: line((lap) => lap.after!), class: 'cizgi yeni' })]),
      svg('polyline', { points: line((lap) => lap.before), class: 'cizgi eski' }),
      svg('text', { x: x(last.length) - 12, y: 16, class: 'eksen-yazi son' }, `${number.format(Math.round(last.before))} ms`),
      ...(job.fixed === undefined ? [] : [svg('text', { x: 12, y: high - 36, class: 'eksen-yazi yeni' }, 'çözülmüş hâli')]),
    );
    observer.observe(drawing);
    if (!done) return;
    if (last.before < 50) {
      caption.textContent = `Bu tarayıcının motoru bu regex’i kendisi hızlandırıyor, ${number.format(last.length)} karakter ${number.format(Number(last.before.toFixed(1)))} ms sürdü. Node ve başka tarayıcılar aynısını yapmayabilir.`;
      return;
    }
    const after = last.after === undefined ? '' : ` Düzeltilmişi ${number.format(Math.max(0.01, Number(last.after.toFixed(2))))} ms.`;
    caption.textContent = `Bu tarayıcıda ${number.format(last.length)} karakter ${number.format(Math.round(last.before))} ms sürdü.${after}`;
  };

  let done = false;
  const observer = new ResizeObserver(() => draw(done));
  racer = new Worker('yaris.js', { type: 'module' });
  racer.onmessage = ({ data }: MessageEvent<Lap>) => {
    if (data === 'bitti') done = true;
    else laps.push(data);
    draw(done);
  };
  racer.postMessage(job);
  return el('figure', { class: 'yaris' }, drawing, caption);
}

function copyButton(text: string, label = 'Kopyala'): HTMLButtonElement {
  const button = el('button', { type: 'button', class: 'kopyala' }, label);
  button.onclick = async () => {
    await navigator.clipboard.writeText(text);
    button.textContent = 'Kopyalandı';
    setTimeout(() => (button.textContent = label), 1500);
  };
  return button;
}

function show({ source, flags }: { source: string; flags: string }, report: Report): Child[] {
  racer?.terminate();
  if (report.kind === 'safe') {
    return [el('p', { class: 'karar iyi' }, 'Düğüm yok.'), el('p', {}, 'Hangi metin gelirse gelsin süre metnin boyuyla orantılı. Bu bir deneme sonucu değil, otomat üzerinde kanıt.')];
  }
  if (report.kind === 'unknown') {
    return [el('p', { class: 'karar' }, 'Karar verilemedi.'), el('p', {}, `${report.reason[0]!.toLocaleUpperCase('tr')}${report.reason.slice(1)}.`)];
  }
  const { growth, attack, readings, fix } = report;
  const stuck = report.kind === 'stuck';
  const out: Child[] = [
    el('p', { class: 'karar kotu' }, `${number.format(growth.second)} karakter bir saniye kilitler.`),
    el('p', {}, stuck ? 'Metne eklenen her tekrar süreyi katlıyor.' : `Süre metnin boyunun ${power(growth.degree)} büyüyor.`),
    el('p', { class: 'saldiri' }, 'Kilitleyen metin: ', attackText(attack), ' ', copyButton(textOfLength(attack, growth.second), 'Metni kopyala')),
  ];
  if (readings) {
    const starts = readings.places.flat().some((place) => !place);
    const turns = readings.places[0].every((place, i) => place?.from === readings.places[1][i]?.from);
    const why = stuck
      ? turns
        ? 'Aynı harfler döngünün farklı sayıda turuna bölünebiliyor. Eşleşme tutmayınca motor bütün bölüşümleri tek tek dener.'
        : 'Aynı harfleri regex’in iki ayrı parçası okuyabiliyor. Eşleşme tutmayınca motor bütün birleşimleri tek tek dener.'
      : starts
        ? 'Arama her harften yeniden başlıyor ve aynı diziyi her seferinde baştan okuyor.'
        : 'Aynı harfleri iki ayrı döngü okuyabiliyor. Motor aradaki sınırı her yere koyup dener.';
    out.push(el('section', {}, el('h2', {}, 'Düğüm nerede'), el('p', {}, why), cords(source, readings)));
  }
  if (fix) {
    const text = `/${fix.source}/${flags}`;
    const speed = fix.degree === 1 ? 'Süresi metnin boyuyla orantılı.' : `Süresi artık metnin boyunun ${power(fix.degree)} büyüyor, doğrusalı bulunamadı.`;
    out.push(
      el('section', {}, el('h2', {}, 'Çözülmüş hâli'), el('div', { class: 'cozum' }, marked(source, fix.source), copyButton(text)),
        el('p', {}, `${speed} İki regex yan yana yürütüldü, ulaşılabilen ${number.format(fix.states)} ortak durumun hepsinde aynı yeri aynı gruplarla yakaladı.`)),
    );
  } else {
    out.push(el('section', {}, el('h2', {}, 'Çözülmüş hâli yok'), el('p', {}, 'Aynı eşleşen hızlı bir karşılığı kanıtlanamadı. Metnin boyunu regex’ten önce sınırla.')));
  }
  out.push(el('section', {}, el('h2', {}, 'Gerçek süre'), race({ source, fixed: fix?.source, flags, attack, exponential: stuck, second: growth.second })));
  return out;
}

function matches(regex: { source: string; flags: string }, text: string): HTMLElement {
  const flags = regex.flags.includes('g') ? regex.flags : `${regex.flags}g`;
  const found = [...text.matchAll(new RegExp(regex.source, flags))];
  if (!found.length) return el('span', {}, 'eşleşmez');
  const list = el('span');
  found.forEach((match, i) => {
    if (i) list.append(', ');
    list.append(el('code', {}, visible(match[0]) || 'boş'));
    if (match.length > 1) list.append(' (gruplar: ', ...match.slice(1).flatMap((group, k) => [k ? ', ' : '', el('code', {}, group === undefined ? 'yok' : visible(group) || 'boş')]), ')');
  });
  return list;
}

function showEqual(left: { source: string; flags: string }, right: { source: string; flags: string }, result: Equality): Child[] {
  if (result.kind === 'equal') return [el('p', { class: 'karar iyi' }, 'Aynı.'), el('p', {}, `Ulaşılabilen ${number.format(result.states)} ortak durumun hepsinde aynı.`)];
  if (result.kind === 'unknown') return [el('p', { class: 'karar' }, 'Karar verilemedi.'), el('p', {}, `${result.reason[0]!.toLocaleUpperCase('tr')}${result.reason.slice(1)}.`)];
  return [
    el('p', { class: 'karar kotu' }, 'Ayrı.'),
    el('p', {}, 'Ayrıldıkları metin: ', el('code', { class: 'metin' }, visible(result.text) || 'boş metin')),
    el('p', {}, 'İlki: ', matches(left, result.text)),
    el('p', {}, 'İkincisi: ', matches(right, result.text)),
  ];
}

/** Uzun süren soru işçisiyle birlikte atılır, yeni soru temiz işçiyle başlar. */
class Asker {
  private worker: Worker | undefined;
  private last = 0;
  private timer = 0;

  ask(question: Ask extends infer T ? (T extends Ask ? Omit<T, 'id'> : never) : never, done: (answer: Answer) => void): void {
    clearTimeout(this.timer);
    if (this.worker && this.worker.onmessage) {
      this.worker.terminate();
      this.worker = undefined;
    }
    const worker = (this.worker ??= new Worker('isci.js', { type: 'module' }));
    const id = ++this.last;
    const finish = (answer: Answer) => {
      clearTimeout(this.timer);
      worker.onmessage = null;
      done(answer);
    };
    worker.onmessage = ({ data }: MessageEvent<Answer>) => data.id === id && finish(data);
    this.timer = window.setTimeout(() => {
      worker.terminate();
      this.worker = undefined;
      finish({ id, error: 'On saniyede bitmedi, vazgeçildi.' });
    }, 10_000);
    worker.postMessage({ ...question, id } as Ask);
  }
}

const input = $<HTMLInputElement>('#regex');
const output = $('#sonuc');
const main = new Asker();

function run(): void {
  const regex = read(input.value);
  racer?.terminate();
  if (!regex) return output.replaceChildren();
  history.replaceState(null, '', `#${encodeURIComponent(input.value.trim())}`);
  output.classList.add('bekliyor');
  main.ask({ kind: 'inspect', ...regex }, (answer) => {
    output.classList.remove('bekliyor');
    if ('report' in answer) output.replaceChildren(...show(regex, answer.report));
    else if ('error' in answer) output.replaceChildren(el('p', { class: 'hata' }, answer.error));
  });
}

let waiting = 0;
input.addEventListener('input', () => {
  clearTimeout(waiting);
  waiting = window.setTimeout(run, 350);
});
$('#giris').addEventListener('submit', (event) => {
  event.preventDefault();
  run();
});
for (const button of document.querySelectorAll<HTMLButtonElement>('[data-regex]')) {
  button.onclick = () => {
    input.value = button.dataset['regex']!;
    run();
  };
}

const [left, right] = [$<HTMLInputElement>('#sol'), $<HTMLInputElement>('#sag')];
const pair = new Asker();
function runEqual(): void {
  const [a, b] = [read(left.value), read(right.value)];
  const place = $('#esit-sonuc');
  if (!a || !b) return place.replaceChildren();
  pair.ask({ kind: 'equal', left: a, right: b }, (answer) => {
    if ('equality' in answer) place.replaceChildren(...showEqual(a, b, answer.equality));
    else if ('error' in answer) place.replaceChildren(el('p', { class: 'hata' }, answer.error));
  });
}
let waitingPair = 0;
for (const box of [left, right]) {
  box.addEventListener('input', () => {
    clearTimeout(waitingPair);
    waitingPair = window.setTimeout(runEqual, 350);
  });
}
$('#esit form').addEventListener('submit', (event) => event.preventDefault());

const [code, files] = [$<HTMLTextAreaElement>('#kod'), $<HTMLInputElement>('#dosyalar')];
const scanner = new Asker();
let scanning = 0;

const inspectSpot = ({ source, flags }: Spot) => new Promise<Report | string>((resolve) => {
  scanner.ask({ kind: 'inspect', source, flags }, (answer) => resolve('report' in answer ? answer.report : 'error' in answer ? answer.error : ''));
});

function verdict(report: Report | string): [string, string] {
  if (typeof report === 'string') return ['', report];
  if (report.kind === 'safe') return ['iyi', 'Düğüm yok'];
  if (report.kind === 'unknown') return ['', 'Karar verilemedi'];
  return ['kotu', `${number.format(report.growth.second)} karakter bir saniye kilitler${report.fix ? ', çözümü var' : ''}`];
}

function saveFile(name: string, text: string): void {
  const link = el('a', { href: URL.createObjectURL(new Blob([text], { type: 'text/plain' })), download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

/** Aynı regex birkaç yerde geçebilir, bir kez bakılır. */
async function scanFiles(sources: { name: string; text: string }[]): Promise<void> {
  const mine = ++scanning;
  const place = $('#dosya-sonuc');
  const all = sources.flatMap(({ name, text }) => scan(text).map((spot) => ({ ...spot, name, text })));
  if (all.length === 0) return place.replaceChildren(...(sources.some(({ text }) => text.trim()) ? [el('p', {}, 'Bu kodda regex yok.')] : []));
  const status = el('p', { class: 'karar' });
  const list = el('ul', { class: 'bulunanlar' });
  const actions = el('p');
  place.replaceChildren(status, actions, list);
  const known = new Map<string, Report | string>();
  const fixes = new Map<string, { start: number; end: number; text: string }[]>();
  let bad = 0;
  for (const [i, spot] of all.entries()) {
    status.textContent = `${number.format(i + 1)} / ${number.format(all.length)} regexe bakılıyor`;
    const text = `/${spot.source}/${spot.flags}`;
    const report = known.get(text) ?? (await inspectSpot(spot));
    if (mine !== scanning) return;
    known.set(text, report);
    const [kind, words] = verdict(report);
    if (kind === 'iyi') continue;
    if (kind === 'kotu') bad++;
    if (typeof report !== 'string' && 'fix' in report && report.fix && spot.literal) {
      fixes.set(spot.name, [...(fixes.get(spot.name) ?? []), { start: spot.start, end: spot.end, text: `/${report.fix.source}/${spot.flags}` }]);
    }
    const show = el('button', { type: 'button' }, text);
    show.onclick = () => {
      input.value = text;
      run();
      input.scrollIntoView({ block: 'center' });
      input.focus();
    };
    const line = spot.text.slice(0, spot.start).split('\n').length;
    const item = el('li', {}, show, el('span', { class: kind }, words), el('span', {}, `${spot.name}${spot.name ? ', ' : ''}${number.format(line)}. satır`));
    // Kilitlenenler üstte durur.
    if (kind === 'kotu') list.insertBefore(item, list.children[bad - 1] ?? null);
    else list.append(item);
  }
  status.className = `karar ${bad ? 'kotu' : 'iyi'}`;
  status.textContent = bad ? `${number.format(all.length)} regexten ${number.format(bad)} tanesi kilitlenebilir.` : `${number.format(all.length)} regex var, kilitlenen yok.`;
  for (const [name, changes] of fixes) {
    const label = `${name ? `${name}: ` : ''}çözülmüş hâlini indir (${number.format(changes.length)} regex)`;
    const button = el('button', { type: 'button', class: 'kopyala' }, label);
    button.onclick = () => {
      let text = sources.find((each) => each.name === name)!.text;
      for (const change of changes.toReversed()) text = text.slice(0, change.start) + change.text + text.slice(change.end);
      saveFile(name || 'kod.js', text);
    };
    actions.append(button, ' ');
  }
}

async function openFiles(chosen: Iterable<File>): Promise<void> {
  const read = await Promise.all([...chosen].map(async (file) => ({ name: file.name, text: await file.text() })));
  if (read.length === 0) return;
  code.value = '';
  await scanFiles(read);
}

let waitingCode = 0;
code.addEventListener('input', () => {
  clearTimeout(waitingCode);
  waitingCode = window.setTimeout(() => void scanFiles([{ name: '', text: code.value }]), 350);
});
$<HTMLButtonElement>('#dosya-ac').onclick = () => files.click();
files.addEventListener('change', () => {
  void openFiles(files.files!);
  files.value = '';
});
document.addEventListener('dragover', (event) => {
  if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
});
document.addEventListener('drop', (event) => {
  if (!event.dataTransfer?.files.length) return;
  event.preventDefault();
  $('#dosya').scrollIntoView();
  void openFiles(event.dataTransfer.files);
});

const shared = () => {
  try {
    return decodeURIComponent(location.hash.slice(1));
  } catch {
    return '';
  }
};
input.value = shared() || '/^(\\w+\\s?)*$/';
addEventListener('hashchange', () => {
  if (shared() && shared() !== input.value.trim()) {
    input.value = shared();
    run();
  }
});
run();
runEqual();
