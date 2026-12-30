import { Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { type Chain, Transport } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { Ens } from "@ethect/core/ens";
import { known, type Settings } from "./settings.ts";

/**
 * The servers that may be asked about a name: those of `*.base.eth`. A visitor types any name, and a
 * name can send the lookup to any address, one inside your network too.
 */
const hosts = ["api.coinbase.com"];

/** The nodes of the page, and the names, which are on Ethereum whatever the chain read. */
export const ethect = ({ chains }: Settings) => {
  const node = (chain: Chain.Chain) => {
    const url = chains.find(({ id }) => id === chain.id)?.url;
    return chain.pipe(url ? Transport.http(url) : Transport.http());
  };
  return Ens.layer({ hosts }).pipe(
    Layer.provide(Transport.fromChains(mainnet)),
    Layer.provideMerge(Transport.chains(known.map(node))),
    Layer.provideMerge(FetchHttpClient.layer),
  );
};
