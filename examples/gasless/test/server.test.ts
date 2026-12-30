import { assert, layer } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { Address, Call, Erc20 } from "@ethect/core";
import { Passkey, SmartAccount } from "@ethect/core/erc4337";
import { Anvil } from "@ethect/core/rpc";
import { TestPasskey } from "@ethect/core/testing";
import { Devnet } from "@ethect/examples-devnet";
import { gasless } from "../contracts/deploy.ts";
import { server } from "../dev/server.ts";
import { Account, USDC, Vault, VAULT } from "../src/contracts.ts";
import { codeOf } from "../src/shared.ts";

const BOB = Address.makeUnsafe("0x70997970c51812dc3a010c7d01b50e0d17dc79c8");
const ENTRY_POINT = "0x5FF137D4b0FDCD49DcA30c7CF57E578a026d2789";

/** An account of somebody, and what the server answers when it asks the app to pay for some calls. */
const somebodyAt = Effect.fnUntraced(function* (given: Partial<Parameters<typeof server>[0]>) {
  const url = yield* server({ perDay: 2, most: 100n, inAll: 150n, ...given });
  const ask = (path: string, init?: RequestInit) =>
    Effect.promise(async () => {
      const response = await fetch(`${url}/api/${path}`, init);
      return { status: response.status, json: await response.json().catch(() => undefined) };
    });
  const post = (path: string, body: unknown) =>
    ask(path, { method: "POST", body: JSON.stringify(body) });
  const passkey = yield* Passkey.create({ name: "Ada" });
  const account = yield* SmartAccount.coinbasePasskey(passkey);
  const register = post("devices", { passkey, name: "Ada", joins: false });
  const pay = (
    calls: ReadonlyArray<Call.Call<unknown, unknown>>,
    nonce = 0,
    given = {},
    method = "pm_getPaymasterData",
  ) =>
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
        ...given,
      };
      const params = [operation, ENTRY_POINT, "0x7a69", { sponsorshipPolicyId: "sp_of_mine" }];
      const { json } = yield* post("gas", { id: 1, method, params });
      return json.error?.message ?? "paid";
    });
  return { me: account.address, passkey, ask, post, register, pay };
});
const somebody = somebodyAt({});

/** A second device that shows its code, and what the server says once it is let in an account. */
const joining = (post: Effect.Success<typeof somebody>["post"], address: Address.Address) =>
  Effect.gen(function* () {
    const passkey = yield* Passkey.create({ name: "Phone" });
    yield* post("devices", { passkey, name: "Phone", joins: true });
    const { status } = yield* post(`joining/${codeOf(passkey.publicKey)}`, { address });
    return { passkey, status };
  });

const App = Layer.merge(Devnet.layer({ contracts: gasless }), TestPasskey.layer());
const NO = "The app does not pay for this";
const LIMIT = "The app pays for 2 operations a day, while its budget lasts";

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
      // The first operation has its account made: by its own factory, or by any contract it names.
      assert.strictEqual(yield* pay([one], 0, { initCode: BOB }), NO);
    }).pipe(Effect.scoped),
  );

  it.effect("counts an operation once, however often it is prepared, and stops at its limit", () =>
    Effect.gen(function* () {
      const { me, register, pay } = yield* somebody;
      yield* register;
      const deposit = [Vault(VAULT).deposit(1n, me)];
      for (const nonce of [0, 0, 1, 1, 0]) assert.strictEqual(yield* pay(deposit, nonce), "paid");
      assert.strictEqual(yield* pay(deposit, 2), LIMIT);
      assert.strictEqual(yield* pay(deposit, 1), "paid");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "pays for no operation that may cost too much, and stops at its limit for everybody",
    () =>
      Effect.gen(function* () {
        const { me, register, pay } = yield* somebody;
        yield* register;
        const deposit = [Vault(VAULT).deposit(1n, me)];
        // The entry point holds five units of gas for it: the one of the verification counts for three.
        const at = (fee: number) => ({ maxFeePerGas: `0x${fee.toString(16)}` });
        const dear = "The gas costs more than the app pays for";
        assert.strictEqual(yield* pay(deposit, 0, at(21)), dear);
        assert.strictEqual(yield* pay(deposit, 0, { ...at(1), callGasLimit: "0x61" }), dear);
        assert.strictEqual(yield* pay(deposit, 0, at(20)), "paid");
        assert.strictEqual(yield* pay(deposit, 0, at(1)), "paid"); // the dear one may still run
        assert.strictEqual(yield* pay(deposit, 1, at(11)), LIMIT);
        assert.strictEqual(yield* pay(deposit, 1, at(10)), "paid");
      }).pipe(Effect.scoped),
  );

  it.effect("counts what the service signs for before the gas is known, as the dearest", () =>
    Effect.gen(function* () {
      const { me, register, pay } = yield* somebodyAt({ isFinal: true });
      yield* register;
      const deposit = [Vault(VAULT).deposit(1n, me)];
      const stub = (nonce: number) => pay(deposit, nonce, {}, "pm_getPaymasterStubData");
      assert.strictEqual(yield* stub(0), "paid");
      assert.strictEqual(yield* stub(0), "paid");
      assert.strictEqual(yield* stub(1), LIMIT); // 100 of the 150 are taken
    }).pipe(Effect.scoped),
  );

  it.effect("asks the browser that no other site shows its page", () =>
    Effect.gen(function* () {
      const url = yield* server({ perDay: 1 });
      const { headers } = yield* Effect.promise(() => fetch(`${url}/api/devices/none`));
      assert.strictEqual(headers.get("content-security-policy"), "frame-ancestors 'none'");
    }).pipe(Effect.scoped),
  );

  it.effect("lets a device join an account that was made here, and no other", () =>
    Effect.gen(function* () {
      const { me, post, register } = yield* somebody;
      assert.strictEqual((yield* joining(post, me)).status, 404);
      yield* register;
      assert.strictEqual((yield* joining(post, me)).status, 200);
      assert.strictEqual((yield* joining(post, VAULT)).status, 404);
    }).pipe(Effect.scoped),
  );

  it.effect("still answers when an account says that it has too many owners", () =>
    Effect.gen(function* () {
      const { me, ask, post, register } = yield* somebody;
      yield* register;
      const { passkey } = yield* joining(post, me);
      yield* Anvil.setCode(me, "0x6501000000000060005260206000f3"); // says 2 ** 40 to anything
      const { status, json } = yield* ask(`devices/${passkey.id}`);
      assert.strictEqual(status, 200);
      assert.strictEqual(json.owner, null);
    }).pipe(Effect.scoped),
  );

  it.effect("reads no body that is longer than what the page sends", () =>
    Effect.gen(function* () {
      const { passkey, post } = yield* somebody;
      const long = { passkey, name: "a".repeat(200_000), joins: false };
      assert.strictEqual((yield* post("devices", long)).status, 413);
      const params = ["a".repeat(200_000)];
      const { status } = yield* post("gas", { id: 1, method: "eth_chainId", params });
      assert.strictEqual(status, 413);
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
