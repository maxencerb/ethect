/** The chains of a scenario: three anvils of its own, with the token and the vault on the first. */
import { Address, type Hex } from "@ethect/core";
import { Anvil } from "@ethect/core/rpc";
import { AnvilNode } from "@ethect/core/testing";
import { NodeServices } from "@effect/platform-node";
import { Effect } from "effect";
import { Token } from "../../../core/test/contract/definitions.ts";
import * as TokenCode from "../../../core/test/fixtures/contracts/Token.ts";
import * as VaultCode from "../../../core/test/fixtures/contracts/Vault.ts";
import { deploy } from "../../../core/test/harness/deploy.ts";
import { sendNow } from "../../../core/test/tx/kit.ts";
import { CAP, reach } from "./Setting.ts";

/**
 * The test phrase every tool of Ethereum uses, anvil included: its accounts are the ones anvil
 * gives ether to. It is public, and holds nothing.
 */
export const PHRASE = "test test test test test test test test test test test junk";

/** The first two accounts of the phrase. */
export const accounts = [
  Address.makeUnsafe("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266"),
  Address.makeUnsafe("0x70997970C51812dc3A010C7d01b50e0d17dc79C8"),
] as const;

/** Base, Ethereum, and a chain nobody has. */
export const ids = { home: 8453, other: 1, stranger: 735_711 } as const;

/** Code to have on the home chain, as it has it for real. */
export interface Placed {
  readonly address: Address.Address;
  readonly code: Hex.Hex;
}

/** Starts the chains. Gives where each listens, and the contracts of the home chain. */
export const start = (placed: ReadonlyArray<Placed> = []) =>
  Effect.gen(function* () {
    const nodes = yield* Effect.forEach(
      Object.values(ids),
      (id) => AnvilNode.make({ args: ["--chain-id", String(id)], startTimeout: "30 seconds" }),
      { concurrency: "unbounded" },
    );
    const urls = Object.fromEntries(
      Object.keys(ids).map((name, index) => [name, nodes[index]!.httpUrl]),
    ) as Record<keyof typeof ids, string>;
    const on = (name: keyof typeof ids) =>
      Effect.provide(reach({ id: ids[name], url: urls[name] }));
    const contracts = yield* Effect.gen(function* () {
      yield* Effect.forEach(placed, ({ address, code }) => Anvil.setCode(address, code));
      const token = yield* deploy(TokenCode);
      const vault = yield* deploy(VaultCode, token, CAP);
      yield* sendNow(accounts[0], { to: token, data: Token.mint(accounts[0], 1000n) });
      return { token, vault };
    }).pipe(on("home"));
    // From here on a block is made each second, as a chain in use does. A wallet says a batch is
    // in a moment after its block, and an app that waits hears it at the next one.
    for (const name of ["home", "other", "stranger"] as const)
      yield* Anvil.setIntervalMining(1).pipe(on(name));
    return { urls, contracts };
  }).pipe(Effect.provide(NodeServices.layer));
