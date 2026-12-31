import type { ESLint, Rule } from 'eslint';
import { build } from './attack.ts';
import { type Report, inspect } from './index.ts';
import { systemLang } from './messages.ts';

const known = new Map<string, Report>();

function look(source: string, flags: string): Report | undefined {
  const key = `/${source}/${flags}`;
  if (!known.has(key)) {
    try {
      known.set(key, inspect({ source, flags }));
    } catch {
      // Geçersiz regex: onu ESLint'in kendi kuralı söyler.
      return undefined;
    }
  }
  return known.get(key);
}

const turkish = systemLang() === 'tr';
const messages = turkish
  ? {
      stuck: 'Bu regex üstel sürede çalışıyor, ~{{second}} karakter bir saniye kilitler. Örnek: {{example}}',
      slow: 'Bu regex n^{{degree}} sürede çalışıyor, ~{{second}} karakter bir saniye kilitler. Örnek: {{example}}',
    }
  : {
      stuck: 'This regex takes exponential time, ~{{second}} characters hang it for a second. Example: {{example}}',
      slow: 'This regex takes n^{{degree}} time, ~{{second}} characters hang it for a second. Example: {{example}}',
    };

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    fixable: 'code',
    docs: { description: turkish ? 'Kötü niyetli bir metinle kilitlenen regexler' : 'Regexes that hang on a hostile string' },
    schema: [{ type: 'object', properties: { maxLength: { type: 'integer', minimum: 1 }, uzunluk: { type: 'integer', minimum: 1 } }, additionalProperties: false }],
    messages,
  },
  create(context) {
    const { maxLength, uzunluk = 100_000 } = (context.options[0] ?? {}) as { maxLength?: number; uzunluk?: number };
    const longest = maxLength ?? uzunluk;
    const report = (node: Parameters<NonNullable<Rule.RuleListener['Literal']>>[0] | Parameters<NonNullable<Rule.RuleListener['NewExpression']>>[0], source: string, flags: string) => {
      const found = look(source, flags);
      if (!found || (found.kind !== 'slow' && found.kind !== 'stuck') || found.growth.second > longest) return;
      const { fix, growth } = found;
      context.report({
        node,
        messageId: found.kind,
        data: { degree: String(Math.round(growth.degree)), second: String(growth.second), example: JSON.stringify(build(found.attack, 3)) },
        fix: fix && node.type === 'Literal' ? (fixer) => fixer.replaceText(node, `/${fix.source}/${flags}`) : null,
      });
    };
    const text = (node: unknown): string | undefined => {
      const { type, value } = (node ?? {}) as { type?: string; value?: unknown };
      return type === 'Literal' && typeof value === 'string' ? value : undefined;
    };
    return {
      Literal(node) {
        if ('regex' in node && node.regex) report(node, node.regex.pattern, node.regex.flags);
      },
      NewExpression(node) {
        if (node.callee.type !== 'Identifier' || node.callee.name !== 'RegExp') return;
        const source = text(node.arguments[0]);
        const flags = node.arguments.length > 1 ? text(node.arguments[1]) : '';
        if (source !== undefined && flags !== undefined) report(node, source, flags);
      },
    };
  },
};

const plugin = {
  meta: { name: 'kordugum', version: '1.0.0' },
  rules: { 'slow-regex': rule, 'yavas-regex': rule },
} satisfies ESLint.Plugin;

export default {
  ...plugin,
  configs: {
    recommended: { plugins: { kordugum: plugin }, rules: { 'kordugum/slow-regex': 'error' as const } },
    onerilen: { plugins: { kordugum: plugin }, rules: { 'kordugum/yavas-regex': 'error' as const } },
  },
};
