import { guides } from "./guides.ts";
import { network } from "./network.ts";
import { operations } from "./operations.ts";
import { signing } from "./signing.ts";

export type Actor =
  | "Program"
  | "Node"
  | "Wallet"
  | "Signer"
  | "Transport"
  | "Provider"
  | "Chain"
  | "Service";

export interface Trace {
  question: string;
  family?: "contract" | "guide" | "batch";
  paths: {
    label: string;
    names: string[];
    steps: [actor: Actor, description: string, operation: string][];
  }[];
}

export const traces: Record<string, Trace> = { ...guides, ...network, ...operations, ...signing };

export function traceFor(slug: string): Trace {
  if (!Object.hasOwn(traces, slug)) throw new Error(`Missing execution trace for ${slug}`);
  return traces[slug];
}

export function traceMarkdown(slug: string): string[] {
  const { question, paths } = traceFor(slug);
  return [
    `**${question}**`,
    "",
    ...paths.flatMap(({ label, steps }) => [
      `**${label}**`,
      "",
      ...steps.map(([actor, text], index) => `${index + 1}. **${actor}:** ${text}`),
      "",
    ]),
  ];
}
