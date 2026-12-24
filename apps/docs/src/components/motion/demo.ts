import type { Actor } from "./trace.ts";

// The destination determines which device receives a request. Unsolicited
// events travel only towards the app, even when several arrive in succession.
export const devices = {
  Wallet: "Wallet",
  Node: "Node",
  Anvil: "Node",
  Mainnet: "Node",
  Base: "Node",
  Primary: "Node",
  Backup: "Node",
  Relay: "Service",
  Gateway: "Service",
  Bundler: "Service",
  Paymaster: "Service",
  Beacon: "Service",
  KMS: "Service",
  Device: "Signer",
  Mock: "Service",
  Store: "Service",
  Server: "Service",
  Queue: "Service",
} as const satisfies Record<string, Actor>;

type Peer = keyof typeof devices;
type Local =
  | "pack"
  | "encode"
  | "decode"
  | "execute"
  | "hash"
  | "sign"
  | "test"
  | "store"
  | "select"
  | "wait"
  | "queue"
  | "dedupe"
  | "chain"
  | "fork";
export type Action = Local | Peer | "push" | "announce" | "both";
export type Move = [
  action: Action,
  input: string | string[],
  field: string,
  result: string,
  failed?: boolean,
];
export interface Demo {
  api: string;
  /** The name under the app, where it is no app: a browser and a server that both take part, or a wallet. */
  app?: "Browser" | "Server" | "Wallet";
  moves: Move[];
}

export function destinations(action: Action): Peer[] {
  if (action === "push") return ["Node"];
  if (action === "announce") return ["Wallet"];
  if (action === "both") return ["Mainnet", "Base"];
  return Object.hasOwn(devices, action) ? [action as Peer] : [];
}

export function describeMove([, input, field, result]: Move) {
  return `${Array.isArray(input) ? input.join(" · ") : input} → ${field} = ${result}`;
}
