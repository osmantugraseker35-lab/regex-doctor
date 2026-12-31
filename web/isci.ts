import { type Equality, type Report, equal, inspect, parse } from '../src/index.ts';

export type Ask = { id: number } & (
  | { kind: 'inspect'; source: string; flags: string }
  | { kind: 'equal'; left: { source: string; flags: string }; right: { source: string; flags: string } }
);
export type Answer = { id: number } & ({ report: Report } | { equality: Equality } | { error: string });

self.onmessage = ({ data }: MessageEvent<Ask>) => {
  const reply = (answer: Answer) => self.postMessage(answer);
  try {
    if (data.kind === 'inspect') reply({ id: data.id, report: inspect(data) });
    else reply({ id: data.id, equality: equal(parse(data.left.source, data.left.flags), parse(data.right.source, data.right.flags)) });
  } catch (error) {
    reply({ id: data.id, error: (error as Error).message });
  }
};
