import { Visitor, parseSync } from 'oxc-parser';

export interface Found {
  source: string;
  flags: string;
  /** Dosyadaki yeri. */
  start: number;
  end: number;
  /** `/.../` ise yerinde düzeltilebilir, `new RegExp('...')` ise metin kaçışları yüzünden yalnızca bildirilir. */
  literal: boolean;
}

const valid = (source: string, flags: string) => {
  try {
    new RegExp(source, flags);
    return true;
  } catch {
    return false;
  }
};

interface Argument {
  type: string;
  value?: unknown;
  quasis?: { value: { cooked: string | null } }[];
}

function textOf(node: Argument | undefined): string | undefined {
  if (node?.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node?.type === 'TemplateLiteral' && node.quasis?.length === 1) return node.quasis[0]!.value.cooked ?? undefined;
  return undefined;
}

/** Dosyada açıkça yazılmış regexler. Çözümlenemeyen dosyada hata atar. */
export function extract(file: string, code: string): Found[] {
  const result = parseSync(file, code);
  if (result.program.body.length === 0 && result.errors.length) throw new Error(result.errors[0]!.message);
  const found: Found[] = [];
  const call = (node: { start: number; end: number; callee: { type: string; name?: string }; arguments: Argument[] }) => {
    if (node.callee.type !== 'Identifier' || node.callee.name !== 'RegExp') return;
    const source = textOf(node.arguments[0]);
    const flags = node.arguments.length > 1 ? textOf(node.arguments[1]) : '';
    if (source !== undefined && flags !== undefined && valid(source, flags)) {
      found.push({ source, flags, start: node.start, end: node.end, literal: false });
    }
  };
  new Visitor({
    Literal(node) {
      if (!('regex' in node) || !node.regex) return;
      const { pattern, flags } = node.regex;
      if (valid(pattern, flags)) found.push({ source: pattern, flags, start: node.start, end: node.end, literal: true });
    },
    NewExpression: (node) => call(node as Parameters<typeof call>[0]),
    CallExpression: (node) => call(node as Parameters<typeof call>[0]),
  }).visit(result.program);
  return found.sort((a, b) => a.start - b.start);
}
