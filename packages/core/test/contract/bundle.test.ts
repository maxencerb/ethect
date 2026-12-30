import { assert, describe, it } from "@effect/vitest";
import { bundled, bundling, entry } from "../harness/bundled.ts";

describe("bundle: contract", bundling, () => {
  it("a program ships Fn.optional and Fn.firstOf when it names them, and only then", async () => {
    // what each is made of: the read path calls what a definition holds, and ships neither
    const optional = /\bisEmpty = /;
    const firstOf = /\bremembered = /;
    const program = (made: string) =>
      bundled(
        `import { Effect } from "effect";
         import { Abi, Call, Erc20, Fn, Transport } from ${entry("index")};
         import { mainnet } from ${entry("chains")};
         const token = Erc20("0x0000000000000000000000000000000000000001");
         const asset = Fn.view("asset", { outputs: Abi.address });
         const token2 = Fn.view("token", { outputs: Abi.address });
         Effect.runFork(
           Call.all([token.decimals(), ${made}]).pipe(Effect.provide(Transport.layer(mainnet.pipe(Transport.http())))),
         );`,
      );
    const neither = await program(`asset().at("0x0000000000000000000000000000000000000002")`);
    assert.notMatch(neither, optional);
    assert.notMatch(neither, firstOf);
    const optionalOnly = await program(
      `Fn.optional(Erc20.symbol)().at("0x0000000000000000000000000000000000000002")`,
    );
    assert.match(optionalOnly, optional);
    assert.notMatch(optionalOnly, firstOf);
    const firstOfOnly = await program(
      `Fn.firstOf([asset, token2])().at("0x0000000000000000000000000000000000000002")`,
    );
    assert.match(firstOfOnly, firstOf);
    assert.notMatch(firstOfOnly, optional);
  });
});
