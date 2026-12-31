import { Effect, Exit } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { Address, Call } from "@ethect/core";
import { callsWithNotes, NOBODY, type Payment, paymentsOf, USDC } from "../src/payments.ts";

const ADA = Address.makeUnsafe("0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65");
const list: ReadonlyArray<Payment> = [
  { to: ADA, token: USDC.address!, amount: 1_500_000n, note: "Invoice 12" },
  { to: ADA, amount: 7n, note: "" },
];

/** What somebody can change of a list in the queue of a Safe. */
interface Change {
  readonly value?: bigint;
  readonly operation?: "call" | "delegatecall";
  readonly gasPrice?: bigint;
}
const queued = ({ gasPrice = 0n, operation = "call", value = 0n }: Change = {}) =>
  Effect.gen(function* () {
    const encoded = yield* Effect.forEach(callsWithNotes(list), Call.encode);
    const calls = encoded.map((call) => ({ ...call, to: call.to!, operation }));
    const notes = calls.findIndex(({ to }) => to === NOBODY);
    calls[notes] = { ...calls[notes]!, value };
    return yield* paymentsOf({ calls, fields: { gasPrice } });
  }).pipe(Effect.runPromiseExit);

describe("a list in the queue", () => {
  it("is read as it was asked for", async () => {
    expect(await queued()).toEqual(Exit.succeed(list));
  });

  it("is not shown when it does more than its payments", async () => {
    expect(Exit.isFailure(await queued({ value: 1n }))).toBe(true); // ether, with the notes
    expect(Exit.isFailure(await queued({ gasPrice: 1n }))).toBe(true); // a refund of the gas
    expect(Exit.isFailure(await queued({ operation: "delegatecall" }))).toBe(true);
  });
});
