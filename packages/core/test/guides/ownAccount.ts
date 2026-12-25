/**
 * What the guides of an account that runs a contract of its own share: their files, over an anvil where
 * the contracts are those of the fixtures, and money on it.
 */
import { Effect, type Layer } from "effect";
import {
  type Address,
  Delegation,
  type Deploy,
  type Signer,
  type Transport,
} from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { AnvilNode } from "../../src/testing.ts";
import { Token } from "../contract/definitions.ts";
import * as BotCode from "../fixtures/contracts/BotAccount.ts";
import * as MyCode from "../fixtures/contracts/MyAccount.ts";
import * as TokenCode from "../fixtures/contracts/Token.ts";
import * as VaultCode from "../fixtures/contracts/Vault.ts";
import { deploy } from "../harness/deploy.ts";
import { local, programs } from "../harness/page.ts";
import { Alice, alice } from "../signer/local/kit.ts";
import { sendNow } from "../tx/kit.ts";

export const USDC = "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48" as Address.Address;
export const VAULT = "0xbeef01735c132ada46aa9aa4c54623caa92a64cb" as Address.Address;

/** Files of a page. Every chain is the node of the test. */
export const page = <Exports>(
  where: string,
  names: ReadonlyArray<string>,
  edit?: (code: string) => string,
) =>
  Effect.flatMap(AnvilNode.AnvilNode, ({ httpUrl }) =>
    programs<Exports>(
      where,
      names,
      local(httpUrl),
      { MyAccount: MyCode.creation, BotAccount: BotCode.creation },
      edit,
    ),
  );

export type Services = Signer.Signer | Signer.Sender | Transport.Transport;
export type Sent<A> = Effect.Effect<A, unknown, Services>;

/** What `app.ts` exports. */
export interface App {
  readonly contract: Deploy.Deterministic<unknown>;
  readonly Key: Layer.Layer<Services, unknown>;
  readonly App: Layer.Layer<Services, unknown>;
}

/** A token where the pages have USDC, a thousand of it for the owner, and a vault over it. */
export const money = Effect.gen(function* () {
  yield* Anvil.setCode(USDC, yield* Eth.getCode(yield* deploy(TokenCode)));
  yield* Anvil.setCode(VAULT, yield* Eth.getCode(yield* deploy(VaultCode, USDC, 10n ** 12n)));
  yield* sendNow(alice.address, { to: USDC, data: Token.mint(alice.address, 1_000_000_000n) });
});

/** The signer of the pages, over the key of anvil's first account. */
export const running = (delegate: Delegation.Delegate) => Alice.pipe(Delegation.batching(delegate));

export const owner = alice.address;
