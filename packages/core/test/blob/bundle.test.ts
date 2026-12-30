import { assert, describe, it } from "@effect/vitest";
import { bundled, bundling, entry } from "../harness/bundled.ts";

describe("bundle: blob", bundling, () => {
  it("a program ships what blobs take when it names `Blob`, and only then", async () => {
    // a message of the sidecar, one of the bytes a node takes, one of the reading back
    const marks = {
      sidecar: "cell proofs for each",
      network: "no blobs are beside it",
      beacon: "beacon/genesis",
      kzg: "The KZG library failed",
      data: "does not say where the data ends",
    };
    const holds = async (program: string) => {
      const code = await bundled(`import { Blob, Signer, Tx } from ${entry("index")}; ${program}`);
      // whichever part it is, no trusted setup comes with it: every one names its points so
      assert.notInclude(code, "g1_lagrange");
      return Object.entries(marks).flatMap(([name, mark]) => (code.includes(mark) ? [name] : []));
    };
    // a signer with a key can send blobs: the sidecar it is given brings the code
    assert.deepStrictEqual(await holds(`console.log(Tx.send, Signer.privateKey);`), []);
    assert.deepStrictEqual(await holds(`console.log(Blob.fromBytes, Blob.gasPerBlob);`), []);
    assert.deepStrictEqual(await holds(`console.log(Blob.toBytes);`), ["data"]);
    assert.deepStrictEqual(await holds(`console.log(Blob.sidecar, Blob.kzg);`), ["sidecar", "kzg"]);
    assert.deepStrictEqual(await holds(`console.log(Blob.beacon);`), ["beacon"]);
    assert.deepStrictEqual(await holds(`console.log(Blob.detach);`), ["sidecar", "network"]);
  });
});
