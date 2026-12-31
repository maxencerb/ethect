/** A node whose fees are known, for what a send pays at the most. */
import { Effect } from "effect";
import { Transport } from "../../src/index.ts";
import * as Ledger from "../signer/local/ledger.ts";

export const gwei = 10n ** 9n;

/** A node whose base fee is 10 gwei, and which suggests a tip. */
export const market = (tip = gwei) => {
  const node = Ledger.make();
  node.state.base = 10n * gwei;
  const asked: Array<string> = [];
  const provide = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.updateService(Transport.Transport, (transport) => ({
        ...transport,
        request: (method, params) => {
          asked.push(method);
          return method === "eth_maxPriorityFeePerGas"
            ? Effect.succeed(`0x${tip.toString(16)}`)
            : transport.request(method, params);
        },
      })),
      node.provide,
    );
  return { ...node, asked, provide };
};

/** A node that signs for the account, and what it was asked to send. */
export const unlocked = () => {
  const node = market();
  const sent: Array<Record<string, unknown>> = [];
  const provide = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.updateService(Transport.Transport, (transport) => ({
        ...transport,
        request: (method, params) => {
          if (method === "anvil_setCode") return Effect.succeed(null);
          if (method === "eth_getCode") return Effect.succeed("0x");
          if (method !== "eth_sendTransaction") return transport.request(method, params);
          sent.push((params as [Record<string, unknown>])[0]);
          return Effect.succeed(`0x${"11".repeat(32)}`);
        },
      })),
      node.provide,
    );
  return { ...node, sent, provide };
};
