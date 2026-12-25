/**
 * A wallet whose every word a test writes: what it answers, what it tells beside its answer, and
 * when its window goes. `TestCoinbase` is the one that behaves.
 */
import { Context, type Duration, Effect, Layer } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { CoinbaseWallet, Popup } from "../../src/coinbase.ts";
import * as Sealing from "../../src/coinbase/sealing.ts";
import * as Http from "../ens/fakeHttp.ts";
import { wire } from "../signer/wallet/scripted.ts";
import { ask, options } from "./app.ts";

/** What the page asked, once it is opened. */
export interface Heard {
  readonly action: { readonly method: string; readonly params?: any };
  readonly chainId: number;
}

/** What the popup posts back to a request: `undefined` when the person has not decided. */
export type Said = { readonly result: unknown; readonly data?: unknown } | undefined;

/** An answer that connects alice. */
export const connects = { value: { accounts: [{ address: wire.alice, capabilities: {} }] } };

const NODES = {
  8453: "https://nodes.example.com/base",
  1: "https://nodes.example.com/mainnet",
};

export const scripted = (script: {
  readonly answer: (heard: Heard) => Said;
  /** Runs in the turn of the answer, right after it was posted. */
  readonly after?: (window: Shown) => void;
  /** How long a window stays once it has answered all it heard. Default: 200 ms, as documented. */
  readonly stays?: Duration.Input;
}) =>
  Effect.gen(function* () {
    const { after, answer, stays = "200 millis" } = script;
    const context = yield* Effect.context<never>();
    const keys = yield* Sealing.generate;
    const windows: Array<Shown> = [];
    const heard: Array<Heard> = [];
    const browser = { blocks: false, clicked: false, loads: true };
    const layer = Layer.succeed(Popup.Popup)({
      available: true,
      open: (_url, receive) =>
        Effect.gen(function* () {
          const { blocks, clicked } = browser;
          if (blocks) {
            return yield* new Popup.Refused({ message: clicked ? "Not here" : "Not now", clicked });
          }
          const window: Shown = {
            closed: false,
            tell: (message) => {
              if (!window.closed) receive(message);
            },
            leave: () => {
              window.tell({ event: "PopupUnload" });
              window.closed = true;
            },
          };
          windows.push(window);
          let waiting = 0;
          let answers = 0;
          yield* Effect.addFinalizer(() => Effect.sync(() => void (window.closed = true)));
          if (browser.loads) {
            queueMicrotask(() => window.tell({ event: "PopupLoaded", id: "hello" }));
          }
          const reply = Effect.fnUntraced(function* (message: any) {
            waiting++;
            const secret = yield* Sealing.secret(keys, message.sender);
            let said: Said = { result: { value: null } };
            if ("encrypted" in message.content) {
              const opened = (yield* Sealing.open(secret, message.content.encrypted)) as Heard;
              heard.push(opened);
              said = answer(opened);
            }
            if (said === undefined) return;
            const encrypted = yield* Sealing.seal(secret, { data: { chains: NODES }, ...said });
            window.tell({ requestId: message.id, sender: keys.public, content: { encrypted } });
            waiting--;
            const mine = ++answers;
            if (!("encrypted" in message.content)) return;
            after?.(window);
            yield* Effect.sleep(stays);
            if (waiting === 0 && mine === answers) window.leave();
          });
          return {
            post: (message: any) =>
              Effect.sync(() => {
                if (message.content !== undefined) Effect.runForkWith(context)(reply(message));
              }),
            focus: Effect.void,
            closed: Effect.sync(() => window.closed),
          };
        }),
    });

    /** A page of the app over it. */
    const page = (
      kept: Layer.Layer<KeyValueStore.KeyValueStore> = KeyValueStore.layerMemory,
      http = Http.none,
    ) =>
      Effect.map(
        Layer.build(CoinbaseWallet.onPopup(options).pipe(Layer.provide([layer, http.layer, kept]))),
        (context) => {
          const wallet = Context.get(context, CoinbaseWallet.CoinbaseWallet);
          return { ...wallet, ask: ask(wallet.provider) };
        },
      );
    return { layer, windows, heard, browser, page };
  });

/** A window of that wallet. */
export interface Shown {
  closed: boolean;
  readonly tell: (message: unknown) => void;
  /** It says that it closes, and it does. */
  readonly leave: () => void;
}
