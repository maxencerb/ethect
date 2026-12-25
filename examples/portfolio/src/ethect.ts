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
    return chain.pipe(url ? Transport.http(url) : Transport.publicNode);
  };
  return Ens.layer().pipe(
    Layer.provide(Transport.fromChains(mainnet)),
    Layer.provideMerge(Transport.chains(known.map(node))),
    Layer.provideMerge(FetchHttpClient.layer),
  );
};
