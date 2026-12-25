import { assert, layer } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { Address, Call, Erc20 } from "@ethect/core";
import { Passkey, SmartAccount } from "@ethect/core/erc4337";
import { TestPasskey } from "@ethect/core/testing";
import { Devnet } from "@ethect/examples-devnet";
import { gasless } from "../contracts/deploy.ts";
import { server } from "../dev/server.ts";
import { Account, USDC, Vault, VAULT } from "../src/contracts.ts";

const BOB = Address.makeUnsafe("0x70997970c51812dc3a010c7d01b50e0d17dc79c8");
const ENTRY_POINT = "0x5FF137D4b0FDCD49DcA30c7CF57E578a026d2789";

/** An account of somebody, and what the server answers when it asks the app to pay for some calls. */
const somebody = Effect.gen(function* () {
  const url = yield* server({ perDay: 2 });
  const post = (path: string, body: unknown) =>
    Effect.promise(async () => {
      const response = await fetch(`${url}/api/${path}`, {
        method: "POST",
        body: JSON.stringify(body),
      });
      return { status: response.status, json: await response.json() };
    });
  const passkey = yield* Passkey.create({ name: "Ada" });
  const account = yield* SmartAccount.coinbasePasskey(passkey);
  const register = post("devices", { passkey, name: "Ada", joins: false });
  const pay = (calls: ReadonlyArray<Call.Call<unknown, unknown>>, nonce = 0) =>
    Effect.gen(function* () {
      const encoded = yield* Effect.forEach(calls, Call.encode);
      const callData = yield* account.encodeCalls(
        encoded.map((call) => ({ ...call, to: call.to! })),
      );
      const operation = {
        sender: Address.checksum(account.address),
        nonce: `0x${nonce.toString(16)}`,
        initCode: "0x",
        callData,
        callGasLimit: "0x1",
        verificationGasLimit: "0x1",
        preVerificationGas: "0x1",
        maxFeePerGas: "0x1",
        maxPriorityFeePerGas: "0x1",
        paymasterAndData: "0x",
      };
      const params = [operation, ENTRY_POINT, "0x7a69", { sponsorshipPolicyId: "sp_of_mine" }];
      const { json } = yield* post("gas", { id: 1, method: "pm_getPaymasterData", params });
      return json.error?.message ?? "paid";
    });
  return { me: account.address, passkey, post, register, pay };
});

const App = Layer.merge(Devnet.layer({ contracts: gasless }), TestPasskey.layer());
const NO = "The app does not pay for this";

layer(App, { excludeTestServices: true, timeout: "60 seconds" })("the server", (it) => {
  it.effect("pays for what the page does, for the accounts made here", () =>
    Effect.gen(function* () {
      const { me, register, pay } = yield* somebody;
      const deposit = [Erc20(USDC).approve(VAULT, 1n), Vault(VAULT).deposit(1n, me)];
      assert.strictEqual(yield* pay(deposit), "This account was not made here");
      yield* register;
      assert.strictEqual(yield* pay(deposit), "paid");
      assert.strictEqual(yield* pay([Erc20(USDC).transfer(BOB, 1n)]), "paid");
      const key = `0x${"11".repeat(32)}` as const;
      assert.strictEqual(yield* pay([Account(me).addOwnerPublicKey(key, key)]), "paid");
    }).pipe(Effect.scoped),
  );

  it.effect("pays for nothing else", () =>
    Effect.gen(function* () {
      const { me, register, pay } = yield* somebody;
      yield* register;
      assert.strictEqual(yield* pay([Erc20(USDC).approve(BOB, 1n)]), NO);
      assert.strictEqual(yield* pay([{ to: USDC, value: 1n }]), NO);
      assert.strictEqual(yield* pay([Erc20(BOB).transfer(BOB, 1n)]), NO);
      const one = Vault(VAULT).deposit(1n, me);
      assert.strictEqual(yield* pay([one, Erc20(BOB).transfer(BOB, 1n)]), NO);
    }).pipe(Effect.scoped),
  );

  it.effect("counts an operation once, however often it is prepared, and stops at its limit", () =>
    Effect.gen(function* () {
      const { me, register, pay } = yield* somebody;
      yield* register;
      const deposit = [Vault(VAULT).deposit(1n, me)];
      for (const nonce of [0, 0, 1, 1, 0]) assert.strictEqual(yield* pay(deposit, nonce), "paid");
      assert.strictEqual(yield* pay(deposit, 2), "The app pays for 2 operations a day");
      assert.strictEqual(yield* pay(deposit, 1), "paid");
    }).pipe(Effect.scoped),
  );

  it.effect("never changes the passkey it has, and serves no other method", () =>
    Effect.gen(function* () {
      const { passkey, post, register } = yield* somebody;
      yield* register;
      const { publicKey } = yield* Passkey.create({ name: "Eve" });
      const other = { passkey: { ...passkey, publicKey }, name: "Eve", joins: false };
      assert.strictEqual((yield* post("devices", other)).status, 409);
      const { json } = yield* post("gas", { id: 1, method: "eth_sendTransaction", params: [] });
      // the code of a method that is not there: a wait reads it so
      assert.deepStrictEqual(json.error, {
        code: -32601,
        message: "Not served: eth_sendTransaction",
      });
    }).pipe(Effect.scoped),
  );
});
