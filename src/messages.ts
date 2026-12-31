export type Lang = 'tr' | 'en';

export const systemLang = (): Lang => (Intl.DateTimeFormat().resolvedOptions().locale.startsWith('tr') ? 'tr' : 'en');

const REASONS = {
  'search-limit': ['belirsizlik araması sınırı aştı', 'the search for ambiguity hit its limit'],
  'looping-lookbehind': ['döngülü geriye bakış çözümlenmiyor', 'a lookbehind with a loop in it is not analysed'],
  'no-attack': ['belirsizlik var, yavaşlatan bir metin bulunamadı', 'it is ambiguous, but no string that slows it down was found'],
  'too-many-states': ['durum sayısı sınırı aştı', 'it has too many states'],
  'too-large': ['regex açılınca çok büyüyor', 'it grows too large when its repeats are unrolled'],
  'too-many-sets': ['regex çok fazla karakter kümesi ayırıyor', 'it tells too many character sets apart'],
  'string-sets': ['\\p{…} ya da \\q{…} birden çok karakterlik diziler tutuyor', '\\p{…} or \\q{…} holds strings longer than one character'],
  'group-count': ['grup sayıları farklı', 'they have different numbers of groups'],
  'proof-backreference': ['geri başvuru için kanıt yapılamıyor', 'there is no proof for backreferences'],
  'proof-group-in-lookaround': ['bakınma içinde grup varken kanıt yapılamıyor', 'there is no proof when a lookaround has a group in it'],
  'proof-many-lookarounds': ['kanıt için çok fazla bakınma var', 'it has too many lookarounds for a proof'],
  'proof-long-lookaround': ['uzun bakınma yüzünden fark kesinleştirilemiyor', 'a long lookaround leaves the difference uncertain'],
  'proof-many-states': ['kanıt için gezilecek durum çok fazla', 'the proof has too many states to walk'],
} as const;

export type Reason = keyof typeof REASONS;

export const explain = (reason: Reason, lang: Lang): string => REASONS[reason][lang === 'tr' ? 0 : 1];
