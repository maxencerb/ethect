/** An anvil with what the account of a key needs to run a contract (EIP-7702). */
import { Effect, Layer } from "effect";
import { EntryPoint, SmartAccount } from "../../src/erc4337.ts";
import { type Address, Delegation, Signer } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { TestBundler } from "../../src/testing.ts";
import * as TokenCode from "../fixtures/contracts/Token.ts";
import { deploy } from "../harness/deploy.ts";
import { initCode } from "../harness/entryPoints.ts";
import { key, Mine, setup } from "./kit.ts";

type Version = NonNullable<SmartAccount.Simple7702Options["version"]>;

/** Where the entry point and the contract of its accounts are on a public chain. */
export const usual = {
  "0.8": { entryPoint: EntryPoint.v08, delegate: Delegation.simple7702.address },
  "0.9": {
    entryPoint: EntryPoint.v09,
    delegate: "0xa46cc63ebf4bd77888aa327837d20b23a63a56b5" as Address.Address,
  },
};

/** Puts the code of a contract at the address it has on a public chain. */
const moved = (from: Address.Address, to: Address.Address) =>
  Effect.flatMap(Eth.getCode(from), (code) => Anvil.setCode(to, code));

/** An entry point, the contract its accounts run, and a token. */
export const chain = Effect.fnUntraced(function* (version: Version = "0.8") {
  const { entryPoint, delegate } = usual[version];
  const { address } = yield* TestBundler.deployEntryPoint(version, initCode(version));
  // the release candidate of 0.9 comes out at another address than the contract deployed since
  if (address !== entryPoint.address) yield* moved(address, entryPoint.address);
  const creation = initCode(version, "Simple7702Account");
  // 0.8 has its entry point in its code, and 0.9 is told
  const account = yield* version === "0.8"
    ? deploy({ creation })
    : deploy({ creation }, entryPoint.address);
  yield* moved(account, delegate);
  const token = yield* deploy(TokenCode);
  return { token, delegate };
});

/** The account of anvil's first key, as the signer of a program. The bundler is given with it. */
export const OfKey = () =>
  SmartAccount.signer(SmartAccount.simple7702()).pipe(Layer.provide(Signer.privateKey(key(0))));

type Wire = Readonly<Record<string, string>>;

/** The accounts whose first operation puts their code on the chain, and that goes alone. */
export const newcomers = [
  {
    whose: "a contract",
    setup: Effect.map(setup, ({ token }) => token),
    App: () => Mine(),
    notYet: "is not there yet",
    isFirst: ({ initCode }: Wire) => initCode !== "0x",
  },
  {
    whose: "a key",
    setup: Effect.map(chain(), ({ token }) => token),
    App: OfKey,
    notYet: "does not run its contract yet",
    isFirst: ({ eip7702Auth }: Wire) => eip7702Auth !== undefined,
  },
];
