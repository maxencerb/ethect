import { assert } from "@effect/vitest";
import { Effect, Fiber, Layer } from "effect";
import { Socket } from "effect/socket";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Address from "@ethect/core/Address";
import * as Chain from "@ethect/core/Chain";
import * as Erc20 from "@ethect/core/Erc20";
import * as Tx from "@ethect/core/Tx";
import * as AnvilRpc from "@ethect/core/rpc/Anvil";
import { AnvilNode } from "@ethect/core/testing";
import { anvil } from "../../../core/test/harness/anvil.ts";
import { setup } from "../../../core/test/tx/kit.ts";
import { WalletConnect } from "../../src/index.ts";
import { account } from "../harness/person.ts";
import { reown } from "../harness/reown.ts";
import { terminal } from "./terminal.ts";

// The files of `walletconnect/guides/show-a-request` beside those of `walletconnect/guides/wallet`.
// The two chains of the wallet are the anvil of the test, and one with no node.

/** As the pages write it. */
const user = Address.checksum(account);

const chainAt = (id: number, name: string, url: string) =>
  Chain.make({
    id,
    name,
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpc: { http: [url] },
    local: true,
  });

anvil("walletconnect/guides/show-a-request", (it) => {
  it.effect("says what a payment gives, who may take more, and what it costs", () =>
    Effect.gen(function* () {
      yield* reown;
      const { httpUrl } = yield* AnvilNode.AnvilNode;
      const { bob, token } = yield* setup;
      yield* AnvilRpc.setBalance(account, 10n ** 18n);
      const mainnet = chainAt(31337, "Ethereum", httpUrl);
      const base = chainAt(31338, "Base", "http://127.0.0.1:9");
      const { asked, opened, said, type } = yield* terminal(
        "walletconnect/guides/show-a-request",
        [
          "names.ts",
          "moves.ts",
          "payment.ts",
          "question.ts",
          "answers.ts",
          "walletconnect/guides/wallet/wallet.ts",
          "walletconnect/guides/wallet/confirm.ts",
        ],
        { mainnet, base },
      );
      const App = WalletConnect.layer({
        projectId: "0".repeat(32),
        metadata: { name: "Example", description: "", url: "https://example.com", icons: [] },
        chains: [mainnet, base],
      }).pipe(Layer.provide([KeyValueStore.layerMemory, Socket.layerWebSocketConstructorGlobal]));

      yield* Effect.gen(function* () {
        const wallet = yield* opened;
        const { approval, uri } = yield* WalletConnect.connect();
        yield* wallet.pair(uri);
        const connecting = yield* asked("Connect an app to your wallet");
        assert.include(connecting, `It calls itself "Example", at "https://example.com"`);
        assert.include(connecting, `${user} on Ethereum\n${user} on Base\n`);
        yield* type("y");
        const session = yield* approval;

        const approving = yield* Erc20.Erc20(token)
          .approve(bob, 2n ** 256n - 1n)
          .pipe(Tx.send, Effect.provide(session.signer), Effect.forkChild);
        const approve = yield* asked(`Asked by "Example" on Ethereum, from ${user}`);
        assert.match(approve, new RegExp(`Let ${Address.checksum(bob)} take all your ".*" \\(0x`));
        assert.match(approve, /\nGas: at most 0\.0\d+ ETH\n/);
        assert.include(approve, `It wrote:\nTo ${Address.checksum(token)}: 0x095ea7b3`);
        yield* type("y");
        yield* Fiber.join(approving);
        yield* said("Answered");

        const paying = yield* Tx.send({ to: bob, value: 10n ** 16n }).pipe(
          Effect.provide(session.signer),
          Effect.flip,
          Effect.forkChild,
        );
        const pay = yield* asked("Give 0.01 ETH");
        assert.notInclude(pay, "Nobody can say");
        yield* type("n");
        assert.strictEqual((yield* Fiber.join(paying))._tag, "SignerRejected");
      }).pipe(Effect.provide(App));
    }),
  );
});
