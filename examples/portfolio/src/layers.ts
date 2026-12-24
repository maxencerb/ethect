import { Layer } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";
import { Transport } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { Ens } from "@ethect/core/ens";
import { known, type Settings } from "./settings.ts";

/** The nodes of the page, and the names, which are on Ethereum whatever the chain read. */
export const layers = ({ chains }: Settings) => {
  const url = (id: number) => chains.find((chain) => chain.id === id)?.url;
  const nodes = known.flatMap((chain) => {
    const node = url(chain.id);
    return node ? [chain.pipe(Transport.http(node))] : [];
  });
  const names = url(mainnet.id);
  return Layer.mergeAll(
    Transport.chains(nodes),
    Ens.layer().pipe(
      Layer.provide(Transport.layer(names ? mainnet.pipe(Transport.http(names)) : mainnet)),
    ),
  ).pipe(
    Layer.provideMerge(FetchHttpClient.layer),
    // A node answers a page only when it allows the headers it sends, and most allow no trace.
    Layer.provideMerge(Layer.succeed(HttpClient.TracerPropagationEnabled, false)),
  );
};
