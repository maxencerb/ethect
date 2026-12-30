/** The node of a page that names a public one: it takes a payment, and is on this machine. */
import { createServer } from "node:http";
import { json } from "node:stream/consumers";
import type { AddressInfo } from "node:net";
import { Effect, type Scope } from "effect";
import { MockProvider } from "@ethect/core/testing";

/** Its URL, until the scope closes. */
export const nodeUrl = (chainId: number): Effect.Effect<string, never, Scope.Scope> =>
  Effect.gen(function* () {
    const provider = MockProvider.make(MockProvider.node({ chainId }));
    const answer = async ({ id, ...asked }: any) => ({
      jsonrpc: "2.0",
      id,
      ...(await provider.request(asked).then(
        (result) => ({ result }),
        (error: unknown) => ({ error }),
      )),
    });
    const server = createServer(async (asked, response) => {
      const body: any = await json(asked);
      const answers = Array.isArray(body) ? Promise.all(body.map(answer)) : answer(body);
      response.end(JSON.stringify(await answers));
    });
    yield* Effect.acquireRelease(
      Effect.callback<void>(
        (resume) => void server.listen(0, "127.0.0.1", () => resume(Effect.void)),
      ),
      () => Effect.sync(() => void (server.close(), server.closeAllConnections())),
    );
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
