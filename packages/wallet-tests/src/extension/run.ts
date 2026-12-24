/** Runs a scenario in a browser, on an extension: its facts. */
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Address, type Hex } from "@ethect/core";
import { Data, Effect } from "effect";
import type { Page } from "playwright";
import { build } from "vite-plus";
import { source } from "../../source.config.ts";
import { accounts, ids, start } from "../suite/chains.ts";
import type { Facts } from "../suite/Scenario.ts";
import { type Name, scenarios } from "../suite/scenarios.ts";
import type { Data as Setting } from "../suite/Setting.ts";
import * as Browser from "./Browser.ts";
import * as Cache from "./Cache.ts";
import type { Hands } from "./Extension.ts";
import * as Network from "./Network.ts";
import type { Gesture } from "./page.ts";

export class VisitError extends Data.TaggedError("VisitError")<{ readonly message: string }> {}

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/** The script of the page, with ethect in it. */
export const bundle = Effect.promise(async () => {
  const built = await build({
    configFile: false,
    logLevel: "error",
    resolve: { alias: source },
    build: {
      write: false,
      minify: false,
      target: "esnext",
      lib: { entry: here("./page.ts"), formats: ["es"], fileName: "page" },
    },
  });
  const [output] = built as unknown as ReadonlyArray<{
    readonly output: ReadonlyArray<{ readonly code: string }>;
  }>;
  return output!.output[0]!.code;
});

const HTML = `<!doctype html>
<meta charset="utf-8" />
<title>Test dapp</title>
<h1>Test dapp</h1>
<pre></pre>
<script type="module" src="/page.js"></script>`;

const app =
  (script: string): Network.Route =>
  ({ host, path }) =>
    host !== Network.appHost
      ? undefined
      : path === "/page.js"
        ? { type: "text/javascript", body: script }
        : { type: "text/html", body: HTML };

/**
 * The person at the wallet, doing what the page asks: one gesture after the other, and in
 * between, the answer they are giving to every prompt.
 */
const person = (hands: Hands, unlock: () => Promise<void>) => {
  let answer: "yes" | "no" | "nothing" = "nothing";
  let busy: Promise<unknown> = Promise.resolve();
  let gone = false;
  const next = <A>(gesture: () => Promise<A>) => {
    const done = busy.then(gesture);
    busy = done.catch(() => undefined);
    return done;
  };
  const watch = async () => {
    while (!gone) {
      const giving = answer;
      // A prompt that goes away while it is answered is looked for again.
      if (giving !== "nothing") await next(() => hands.answer(giving).catch(() => undefined));
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  };
  void watch();
  return {
    asked: (gesture: Gesture) => {
      if (gesture === "lock") return next(hands.lock);
      if (gesture === "unlock") return next(unlock);
      if ("pick" in gesture) return next(() => hands.pick(gesture.pick));
      answer = gesture.answer;
      // Nothing more is clicked once the page goes on.
      return next(async () => (answer === "nothing" ? hands.settled?.() : undefined));
    },
    leave: () => {
      gone = true;
    },
  };
};

const visit = (page: Page, name: Name, index: number, setting: Setting) =>
  Effect.promise(async () => {
    await page.goto(Network.appUrl);
    await page.waitForFunction(() => "visit" in window);
    return page.evaluate(([name, index, setting]) => window.visit(name, index, setting), [
      name,
      index,
      setting,
    ] as const);
  }).pipe(
    Effect.flatMap((ended) =>
      "facts" in ended ? Effect.succeed(ended.facts) : new VisitError({ message: ended.failure }),
    ),
  );

/**
 * Runs a scenario on fresh chains, in a fresh browser. Both last as long as the scope: when it
 * closes on a failure, a comparison of the facts included, what happened is kept.
 */
export const run = (ready: Browser.Ready, script: string, name: Name) =>
  Effect.gen(function* () {
    const { wallet } = ready;
    const place = `${wallet.name}/${name}`;
    const placed = yield* Effect.forEach(wallet.contracts ?? [], (contract) =>
      Effect.map(Cache.code(contract), (code) => ({
        address: Address.makeUnsafe(contract.address),
        code: code as Hex.Hex,
      })),
    );
    const { urls, contracts } = yield* start(placed);
    const { log, switches } = yield* Network.serve({
      certificate: ready.certificate,
      chains: new Map([
        [ids.home, urls.home],
        [ids.other, urls.other],
        [ids.stranger, urls.stranger],
      ]),
      nodeOf: wallet.nodeOf,
      routes: [app(script), ...(wallet.routes ?? [])],
    });
    const { context, hands, unlock } = yield* Browser.open(ready, switches, place);
    const { asked } = yield* Effect.acquireRelease(
      Effect.sync(() => person(hands, unlock)),
      ({ leave }) => Effect.sync(leave),
    );

    const node = (id: number) => ({ id, url: Network.nodeUrl(id) });
    const setting: Setting = {
      wallet: { id: wallet.id, name: wallet.name },
      accounts,
      home: node(ids.home),
      other: node(ids.other),
      stranger: node(ids.stranger),
      ...contracts,
    };
    const page = yield* Effect.promise(async () => {
      const opened = await context.newPage();
      await opened.exposeBinding("gesture", (_, gesture: Gesture) => asked(gesture));
      return opened;
    });
    const said: Array<string> = [];
    page.on("console", (message) => said.push(message.text()));

    yield* Effect.addFinalizer((exit) =>
      Effect.sync(() => {
        if (!Browser.kept(exit)) return;
        const directory = Browser.artifacts(place);
        mkdirSync(directory, { recursive: true });
        writeFileSync(`${directory}network.log`, log.join("\n"));
        writeFileSync(`${directory}console.log`, said.join("\n"));
      }),
    );

    const facts = yield* Effect.forEach(scenarios[name].visits, (_, index) =>
      visit(page, name, index, setting),
    );
    return Object.assign({}, ...facts) as Facts;
  });
