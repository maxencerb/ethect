import { createRequire } from "node:module";
import { randomBytes } from "node:crypto";
import { Effect, Redacted } from "effect";
import { Abi, Address, Hex, Signer, Tx } from "@ethect/core";
import { EntryPoint } from "@ethect/core/erc4337";
import { Anvil } from "@ethect/core/rpc";
import { TestBundler } from "@ethect/core/testing";
import { deploy } from "@ethect/examples-devnet";
// Until the testing entry of the library puts the contracts of an account on an empty chain.
import * as CoinbaseWallet from "../../../packages/core/test/fixtures/erc4337/coinbase.ts";
import * as Paymaster from "./bytecode/Paymaster.ts";

const entryPoint = createRequire(import.meta.url)("entry-point-0.6/artifacts/EntryPoint.json") as {
  readonly bytecode: Hex.Hex;
};

/** The paymaster of the local chain, and who signs for it: a key that is made at each start. */
export const PAYMASTER = Address.makeUnsafe("0x00000000000000000000000000000000000ba5e5");
export const PaymasterSigner = Signer.privateKey(Redacted.make(Hex.fromBytes(randomBytes(32))));

/** What accounts with a passkey need: the entry point, the contracts of the account, a paymaster. */
export const gasless = Effect.gen(function* () {
  yield* TestBundler.deployEntryPoint("0.6", entryPoint.bytecode);
  for (const [address, code] of Object.entries(CoinbaseWallet.code)) {
    yield* Anvil.setCode(Address.makeUnsafe(address), code);
  }
  // Its two settings are immutable: they are in the code.
  const { address: v06 } = EntryPoint.v06;
  const signer = yield* Signer.address.pipe(Effect.provide(PaymasterSigner));
  const args = yield* Abi.encode([Abi.address, Abi.address], [v06, signer]);
  yield* deploy(Paymaster.creation, args, PAYMASTER);
  yield* EntryPoint.Contract(v06)
    .depositTo(PAYMASTER)
    .pipe(Tx.value(100n * 10n ** 18n), Tx.send);
});
