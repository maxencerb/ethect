import { blobs } from "./blobs.ts";
import { bridges } from "./bridges.ts";
import type { Demo } from "./demo.ts";
import { guides } from "./guides.ts";
import { network } from "./network.ts";
import { operations } from "./operations.ts";
import { signing } from "./signing.ts";
import { walletconnect } from "./walletconnect.ts";
import { smartAccounts } from "./smartAccounts.ts";

export type Actor =
  | "Program"
  | "Node"
  | "Wallet"
  | "Signer"
  | "Transport"
  | "Provider"
  | "Chain"
  | "Service";

export interface Exchange {
  peer?: "Node" | "Wallet";
  // A parcel stays on one side, crosses the link, or arrives unsolicited.
  moves: [
    start: number,
    action:
      | "local"
      | "encode"
      | "decode"
      | "sign"
      | "send"
      | "receive"
      | "push"
      | "remote"
      | "reject"
      | "skip",
    label: string,
    value: string,
  ][];
  // Each slot records changes to one value. Scrubbing rebuilds it from time alone.
  slots: [label: string, ...updates: [at: number, value: string][]][];
}

export interface Trace {
  question: string;
  family?: "exchange" | "guide" | "batch";
  paths: {
    label: string;
    summary: string;
    demo?: Demo;
    exchange?: Exchange;
    example?: "watch";
    names: string[];
    steps: [actor: Actor, description: string, operation: string][];
  }[];
}

export const traces: Record<string, Trace> = {
  ...blobs,
  ...bridges,
  ...guides,
  ...network,
  ...operations,
  ...signing,
  ...walletconnect,
  ...smartAccounts,
};

export function traceFor(slug: string): Trace {
  if (!Object.hasOwn(traces, slug)) throw new Error(`Missing execution trace for ${slug}`);
  return traces[slug];
}

/**
 * A scene as text: what each path shows, then what happens at each step. The labels of what moves
 * in the picture stay in the picture, since alone they are no sentence.
 */
export function traceMarkdown(slug: string): string[] {
  const { question, paths } = traceFor(slug);
  return [
    `**${question}**`,
    "",
    ...paths.flatMap(({ label, steps, summary }) => [
      `**${label}**. ${summary}`,
      "",
      ...steps.map(([actor, text], index) => `${index + 1}. **${actor}:** ${text}`),
      "",
    ]),
  ];
}
