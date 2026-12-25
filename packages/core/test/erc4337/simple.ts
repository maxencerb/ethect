/**
 * `SimpleAccount`, the account of the authors of ERC-4337, written by hand as a program would
 * write one of its own: there is one for each entry point after 0.6.
 */
import { Effect, Result } from "effect";
import { decodeAbiParameters, toFunctionSelector } from "viem";
import { EntryPoint, type SmartAccount } from "../../src/erc4337.ts";
import { type _, Abi, type Address, Contract, Fn, type Hex, Signer } from "../../src/index.ts";
import * as Message from "../../src/crypto/Message.ts";
import { TestBundler } from "../../src/testing.ts";
import { deploy } from "../harness/deploy.ts";
import { initCode } from "../harness/entryPoints.ts";

const Factory = Contract.make({
  createAccount: Fn.nonpayable<[owner: _, salt: _]>()("createAccount", {
    inputs: [Abi.address, Abi.uint256],
    outputs: Abi.address,
  }),
  getAddress: Fn.view<[owner: _, salt: _]>()("getAddress", {
    inputs: [Abi.address, Abi.uint256],
    outputs: Abi.address,
  }),
});

/** Entry point 0.7 has it by columns, and the later ones by calls. */
const Columns = Fn.nonpayable<[to: _, value: _, data: _]>()("executeBatch", {
  inputs: [Abi.array(Abi.address), Abi.array(Abi.uint256), Abi.array(Abi.bytes)],
});
const Calls = Fn.nonpayable<[calls: _]>()("executeBatch", {
  inputs: [Abi.array(Abi.struct({ to: Abi.address, value: Abi.uint256, data: Abi.bytes }))],
});

export type Version = Exclude<EntryPoint.Version, "0.6">;

/** Deploys an entry point and the factory of its accounts. */
export const deploySimple = Effect.fnUntraced(function* (version: Version) {
  const entryPoint = yield* TestBundler.deployEntryPoint(version, initCode(version));
  const factory = yield* deploy(
    { creation: initCode(version, "SimpleAccountFactory") },
    entryPoint.address,
  );
  return { entryPoint, factory };
});

const EXECUTE_ERROR = toFunctionSelector("ExecuteError(uint256,bytes)");

/** An ECDSA signature that recovers somebody else. */
const STUB: Hex.Hex =
  "0xfffffffffffffffffffffffffffffff0000000000000000000000000000000007aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1c";

/** The account of the key in context, from its factory. */
export const simple = Effect.fnUntraced(function* (
  deployed: { readonly entryPoint: EntryPoint.EntryPoint; readonly factory: Address.Address },
  salt = 0n,
) {
  const { entryPoint, factory } = deployed;
  const { accounts, signDigest } = yield* Signer.Digests;
  const owner = (yield* accounts)[0]!;
  const old = entryPoint.version === "0.7";
  const account: SmartAccount.SmartAccount = {
    address: yield* Factory(factory).getAddress(owner, salt),
    entryPoint,
    deployment: {
      factory,
      factoryData: yield* Fn.encodeCall(Factory.createAccount(owner, salt)),
    },
    encodeCalls: (calls) =>
      Fn.encodeCall(
        old
          ? Columns(
              calls.map(({ to }) => to),
              calls.map(({ value }) => value),
              calls.map(({ data }) => data),
            )
          : Calls(calls),
      ),
    stubSignature: STUB,
    // 0.7 signs the hash as a message, and the later ones as it is
    signUserOperation: ({ hash }) =>
      signDigest(owner, old ? Result.getOrThrow(Message.digest({ raw: hash })) : hash),
    // what 0.8 and 0.9 say of a batch: `ExecuteError(uint256 index, bytes error)`
    revert: (data) => {
      if (!data.startsWith(EXECUTE_ERROR)) return undefined;
      const [index, error] = decodeAbiParameters(
        [{ type: "uint256" }, { type: "bytes" }],
        `0x${data.slice(10)}`,
      );
      return { call: Number(index), data: error };
    },
    signMessage: () => Effect.die("SimpleAccount signs no message"),
    signTypedData: () => Effect.die("SimpleAccount signs no message"),
  };
  return account;
});
