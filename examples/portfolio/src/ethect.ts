import { Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { type Chain, Transport } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { Ens } from "@ethect/core/ens";
import { known, type Settings } from "./settings.ts";

/** The nodes of the page, and the names, which are on Ethereum whatever the chain read. */
export const ethect = ({ chains }: Settings) => {
  const node = (chain: Chain.Chain) => {
    const url = chains.find(({ id }) => id === chain.id)?.url;
    return url ? chain.pipe(Transport.http(url)) : chain;
  };
  const names = Transport.layer(node(mainnet));
  return Layer.merge(
    Transport.chains(known.map(node)),
    Ens.layer().pipe(Layer.provide(names)),
  ).pipe(Layer.provideMerge(FetchHttpClient.layer));
};
