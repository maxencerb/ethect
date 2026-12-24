import { createServer } from "node:http";
import { NodeHttpServer } from "@effect/platform-node";
import { Layer } from "effect";
import { HttpRouter } from "effect/http";
import { Api } from "./api.ts";
import { Indexer } from "./Indexer.ts";
import type { Source } from "./source.ts";
import { Store } from "./Store.ts";

/** The indexer and its API over one database. It still needs the chains of its sources. */
export const App = (options: {
  readonly sources: ReadonlyArray<Source>;
  readonly database: string;
  readonly port: number;
}) =>
  HttpRouter.serve(Api).pipe(
    Layer.provide(Indexer.layer(options.sources)),
    Layer.provide(Store.layer(options.database)),
    Layer.provide(NodeHttpServer.layer(createServer, { port: options.port })),
  );
