/**
 * What a scenario is given: the wallet to look for, the accounts it holds, the chains, and two
 * contracts. Plain data, since it is written in Node and read in the page of a browser.
 */
import { type Address, type Call, Chain, Transport } from "@ethect/core";
import { Context, Layer } from "effect";
import { FetchHttpClient } from "effect/http";

/** A node, and the chain it is on. */
export interface Node {
  readonly id: number;
  readonly url: string;
}

export interface Data {
  readonly wallet: { readonly id: string; readonly name: string };
  /** The accounts of the wallet. It starts on the first. */
  readonly accounts: readonly [Address.Address, Address.Address];
  /** The chain the app is on: Base, where the wallets that batch do it for real users. */
  readonly home: Node;
  /** Another chain every wallet knows. */
  readonly other: Node;
  /** A chain no wallet knows. */
  readonly stranger: Node;
  /** On the home chain, a token the first account holds a thousand units of. */
  readonly token: Address.Address;
  /** On the home chain, a vault over that token, which takes {@link CAP} units at most. */
  readonly vault: Address.Address;
}

/** The most the vault takes. */
export const CAP = 100n;

export class Setting extends Context.Service<Setting, Data>()(
  "@ethect/wallet-tests/suite/Setting",
) {}

/**
 * The chain of a node, as an app defines it and offers it to a wallet. It is `local`: another
 * scenario has another chain under the same id.
 */
export const chainOf = ({ id, url }: Node): Chain.Chain =>
  Chain.make({
    id,
    name: `Test chain ${id}`,
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpc: { http: [url] },
    explorers: [{ name: "Test explorer", url: "https://explorer.example" }],
    local: true,
  });

/** Reads and sends on a node. */
export const reach = (
  node: Node,
): Layer.Layer<Transport.Transport | Call.Reader, Transport.UnknownChain> =>
  Transport.layer(chainOf(node).pipe(Transport.http(node.url))).pipe(
    Layer.provide(FetchHttpClient.layer),
  );
