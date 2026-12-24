import { fileURLToPath } from "node:url";
import { type Context, Effect, type Layer, ManagedRuntime } from "effect";
import { AnvilNode } from "@ethect/core/testing";
import { type App, appTest } from "@ethect/examples-devnet/browser";
import * as Server from "../stand-ins/server.ts";

type Services = Layer.Success<ReturnType<typeof Server.layer>>;

/** The stand-ins of one test, on the chain of its app. */
export interface StandIns extends Context.Service.Shape<typeof Server.StandIns> {
  readonly run: <A, E>(effect: Effect.Effect<A, E, Services>) => Promise<A>;
}

/** `test` of the devnet, with the wallets that are not in the browser. A test names them, or not. */
export const test = appTest(fileURLToPath(new URL("..", import.meta.url))).extend(
  "standIns",
  { auto: true },
  async ({ app, server }, { onCleanup }): Promise<StandIns> => {
    const { httpUrl } = await app.run(AnvilNode.AnvilNode);
    const runtime = ManagedRuntime.make(
      Server.layer(httpUrl, server.replace(/^http(.*)\/$/, "ws$1/__stand-ins/relay")),
    );
    onCleanup(() => runtime.dispose());
    const people = await runtime.runPromise(Server.StandIns);
    await reroute(app, await runtime.runPromise(Server.address), people.relay);
    return { ...people, run: (effect) => runtime.runPromise(effect) };
  },
);

/** Sends what the page says to `/__stand-ins` to those of this test. */
const reroute = async ({ page }: App, address: string, relay: string) => {
  const to = (url: string) =>
    new URL(url).href
      .replace(/^.*\/__stand-ins\/relay/, relay)
      .replace(/^.*\/__stand-ins/, address);
  const context = page.context();
  await context.route("**/__stand-ins/**", (route) =>
    route.continue({ url: to(route.request().url()) }),
  );
  await context.routeWebSocket("**/__stand-ins/**", (socket) => {
    const server = new WebSocket(to(socket.url()));
    const open = new Promise((done) => server.addEventListener("open", done));
    socket.onMessage((data) => void open.then(() => server.send(String(data))));
    socket.onClose(() => server.close());
    server.addEventListener("message", ({ data }) => socket.send(data));
    server.addEventListener("close", () => void socket.close());
  });
};
