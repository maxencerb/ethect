import { assert, describe, it } from "@effect/vitest";
import { bundled, bundling, entry } from "../harness/bundled.ts";

describe("bundle: abi", bundling, () => {
  it("a program ships the reader of signatures when it parses signatures, and only then", async () => {
    // a message of the reader of signatures
    const reader = "A struct has one member or more";
    const made = `Contract.make({ pause: Fn.nonpayable("pause") })`;
    const without = [
      // the functions and the events of a token and of a vault
      `import { Erc20, Erc4626 } from ${entry("index")};
       console.log(Erc20.transfer, Erc4626.deposit, Erc20.Transfer, Erc4626.Deposit);`,
      // a built-in contract extended with one made by hand
      `import { Contract, Erc20, Fn } from ${entry("index")};
       console.log(Contract.extend(Erc20, ${made}));`,
      // a contract extended with a built-in one: its module is passed whole
      `import { Contract, Erc721, Fn } from ${entry("index")};
       console.log(Contract.extend(${made}, Erc721));`,
      // a built-in contract extended with another
      `import { Contract, Erc1155, Erc4626 } from ${entry("index")};
       console.log(Contract.extend(Erc4626, Erc1155));`,
    ];
    for (const program of without) assert.notInclude(await bundled(program), reader);
    // signatures are parsed in the open: the program that writes some names `Abi.parse`
    const parsing = await bundled(
      `import { Abi, Contract, Erc20 } from ${entry("index")};
       console.log(Contract.extend(Erc20, Abi.parse(["error Paused()"])));`,
    );
    assert.include(parsing, reader);
  });

  it("a program ships Abi.oneOf when it names it or Erc20, and only then", async () => {
    // what it is made of: its refusals and its trying
    const oneOf = /Put the dynamic types first/;
    const program = (imports: string, made: string) =>
      bundled(
        `import { Effect } from "effect";
         import { ${imports} } from ${entry("index")};
         import { mainnet } from ${entry("chains")};
         const asset = Fn.view("asset", { outputs: Abi.address });
         Effect.runFork(
           Call.all([asset().at("0x0000000000000000000000000000000000000002"), ${made}]).pipe(
             Effect.provide(Transport.layer(mainnet.pipe(Transport.http()))),
           ),
         );`,
      );
    const neither = await program("Abi, Call, Fn, Transport", "Call.blockNumber");
    assert.notMatch(neither, oneOf);
    const named = await program(
      "Abi, Call, Fn, Transport",
      `Fn.view("symbol", { outputs: Abi.oneOf([Abi.string, Abi.bytes32]) })().at("0x0000000000000000000000000000000000000001")`,
    );
    assert.match(named, oneOf);
    const erc20 = await program(
      "Abi, Call, Erc20, Fn, Transport",
      `Erc20("0x0000000000000000000000000000000000000001").symbol()`,
    );
    assert.match(erc20, oneOf);
  });

  it("a program that encodes and decodes ships none of the reads", async () => {
    // a function gives data, and the data is encoded in the open: nothing of a node, of the
    // reader or of Multicall3 comes with it
    const abi = await bundled(
      `import { Effect } from "effect";
       import { Erc20, Fn } from ${entry("index")};
       console.log(
         Effect.runSync(Fn.encodeCall(Erc20.transfer("0x0000000000000000000000000000000000000001", 1n))),
         Effect.runSync(Fn.decodeOutput(Erc20.balanceOf, "0x01")),
       );`,
    );
    assert.include(abi, `"transfer"`);
    assert.notInclude(abi, "eth_call");
    assert.notInclude(abi, "aggregate3");
    // no service of ours is made: not the transport's, nor the reader's, which a read of a
    // definition looks up by its key alone
    assert.notInclude(abi, `"@ethect/core/Transport"`);
    assert.notInclude(abi, "eth_chainId");
    assert.notInclude(abi, "Context.Service(");
    // nor does a read that is made and not run: the definition imports nothing that reads
    const made = await bundled(
      `import { Erc20 } from ${entry("index")};
       console.log(Erc20("0x0000000000000000000000000000000000000001").decimals());`,
    );
    assert.notInclude(made, "eth_call");
    assert.notInclude(made, "aggregate3");
    // nor Effect's cache, which only a read brings: a definition says its rule as data
    assert.notInclude(abi, "effect/Cache");
    assert.notInclude(made, "effect/Cache");
    // a program that reads ships them, with the layer that gives its reader
    const read = await bundled(
      `import { Effect } from "effect";
       import { Erc20, Transport } from ${entry("index")};
       import { mainnet } from ${entry("chains")};
       Effect.runFork(
         Erc20("0x0000000000000000000000000000000000000001")
           .decimals()
           .pipe(Effect.provide(Transport.layer(mainnet.pipe(Transport.http())))),
       );`,
    );
    assert.include(read, "eth_call");
    assert.include(read, `"aggregate3"`);
    assert.include(read, "effect/Cache");
    assert.include(read, `"@ethect/core/Transport"`);
    assert.include(read, "Context.Service(");
  });
});
