/**
 * `VerifyingPaymaster`, the paymaster of the authors of ERC-4337: a contract that pays for what
 * a key has signed. A sponsoring service is this contract with a server that holds the key.
 */
import { Effect, Layer } from "effect";
import { encodeAbiParameters } from "viem";
import { EntryPoint, Paymaster, type UserOperation } from "../../src/erc4337.ts";
import {
  type _,
  Abi,
  type Address,
  type Call,
  Fn,
  Hex,
  type Transport,
  Tx,
} from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { packedStruct, v06Struct } from "../../src/erc4337/operation/structs.ts";
import { accounts } from "../crypto/keys.ts";
import * as ChargingCode from "../fixtures/contracts/Charging.ts";
import { deploy } from "../harness/deploy.ts";
import { initCode } from "../harness/entryPoints.ts";
import { sendNow } from "../tx/kit.ts";
import { ether } from "./kit.ts";

const getHash = (version: EntryPoint.Version) =>
  Fn.view<[operation: _, validUntil: _, validAfter: _]>()("getHash", {
    inputs: [version === "0.6" ? v06Struct : packedStruct, Abi.uint48, Abi.uint48],
    outputs: Abi.bytes32,
  });

/** Until when the signature is good, and from when: never ending, and since ever. */
const ALWAYS = encodeAbiParameters([{ type: "uint48" }, { type: "uint48" }], [0, 0]);

/** The key that signs. */
const signer = accounts[8]!;

/** Deploys the contract, with an ether to pay with, and says how its key sponsors. */
export const sponsor = Effect.fnUntraced(function* (
  entryPoint: EntryPoint.EntryPoint & { readonly version: "0.6" | "0.7" },
  { funds = ether }: { readonly funds?: bigint } = {},
) {
  const { version } = entryPoint;
  const paymaster = yield* deploy(
    { creation: initCode(version, "VerifyingPaymaster") },
    entryPoint.address,
    signer.address,
  );
  const [from] = yield* Eth.accounts();
  yield* sendNow(
    from!,
    EntryPoint.Contract(entryPoint.address).depositTo(paymaster).pipe(Tx.value(funds)),
  );
  const fields = (signature: Hex.Hex): Paymaster.Sponsorship => ({
    paymaster,
    paymasterData: Hex.concat([ALWAYS, signature]),
  });
  const stub = fields(
    "0xfffffffffffffffffffffffffffffff0000000000000000000000000000000007aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1c",
  );
  const context = yield* Effect.context<Transport.Transport | Call.Reader>();
  /** Signs an operation that has the fields of the stub: its gas is what is paid for. */
  const pay = (operation: UserOperation.Unsigned): Effect.Effect<Paymaster.Sponsorship> =>
    Effect.gen(function* () {
      const read = getHash(version)({ ...operation, signature: "0x" }, 0, 0).at(paymaster);
      const raw = (yield* read) as Hex.Hex;
      return fields(yield* Effect.promise(() => signer.viem.signMessage({ message: { raw } })));
    }).pipe(Effect.provideContext(context), Effect.orDie);
  /** The paymaster of a program that signs for itself, with no service to ask. */
  const layer = Layer.succeed(Paymaster.Paymaster)({
    stub: () => Effect.succeed(stub),
    data: ({ operation }) => pay(operation),
  });
  return { paymaster, stub, pay, layer };
});

/** A paymaster that takes one unit of a token from the account after its calls. */
export const charging = Effect.fnUntraced(function* (
  entryPoint: EntryPoint.EntryPoint,
  token: Address.Address,
) {
  const paymaster = yield* deploy(ChargingCode, token);
  const [from] = yield* Eth.accounts();
  yield* sendNow(
    from!,
    EntryPoint.Contract(entryPoint.address).depositTo(paymaster).pipe(Tx.value(ether)),
  );
  const paid = Effect.succeed({
    paymaster,
    paymasterData: "0x",
    paymasterVerificationGasLimit: 100_000n,
    paymasterPostOpGasLimit: 100_000n,
  } as const);
  const layer = Layer.succeed(Paymaster.Paymaster)({ stub: () => paid, data: () => paid });
  return { paymaster, layer };
});
