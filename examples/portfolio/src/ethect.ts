import { Layer } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";
import { Transport } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { Ens } from "@ethect/core/ens";
import { node } from "./node.ts";
import { known, type Settings } from "./settings.ts";

/** The nodes of the page, and the names, which are on Ethereum whatever the chain read. */
export const ethect = ({ chains }: Settings) => {
  const url = (id: number) => chains.find((chain) => chain.id === id)?.url;
  const nodes = known.flatMap((chain) => (url(chain.id) ? [node(chain, url(chain.id))] : []));
  const names = Transport.layer(node(mainnet, url(mainnet.id)));
  return Layer.merge(Transport.chains(nodes), Ens.layer().pipe(Layer.provide(names))).pipe(
    Layer.provideMerge(FetchHttpClient.layer),
    // Until `Transport.http` sends no trace headers: most nodes refuse a page that sends them.
    Layer.provideMerge(Layer.succeed(HttpClient.TracerPropagationEnabled, false)),
  );
};
