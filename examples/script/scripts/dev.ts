import { spawn } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { Console, Effect } from "effect";
import { Prompt } from "effect/cli";
import { AnvilNode } from "@ethect/core/testing";
import { Chain, KEY_FILE } from "../contracts/local.ts";

const FOLDER = "data";

const PAYROLL = `to,amount,token
# names and addresses, dollars and ether
alice.eth,2500,USDC
bob.eth,1800.50,USDC
0x90F79bf6EB2c4f870365E785982E1f101E93b906,950,USDT
0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65,0.25,ETH
`;

/** Runs the script in this terminal, as a person would. */
const run = (url: string) =>
  Effect.callback<void>((resume) => {
    const script = new URL("../src/main.ts", import.meta.url).pathname;
    const args = [script, "payroll.csv", "--keystore", KEY_FILE, "--chain", "anvil"];
    const child = spawn(process.execPath, args, {
      cwd: FOLDER,
      stdio: "inherit",
      env: { ...process.env, RPC_URL: url },
    });
    child.on("close", () => resume(Effect.void));
  });

const Dev = Effect.gen(function* () {
  yield* Effect.promise(async () => {
    await rm(FOLDER, { recursive: true, force: true });
    await mkdir(FOLDER);
    await writeFile(`${FOLDER}/payroll.csv`, PAYROLL);
  });

  const { httpUrl } = yield* AnvilNode.AnvilNode;
  yield* Console.log(`A local chain is at ${httpUrl}. The password is "test".\n\n${PAYROLL}`);
  yield* run(httpUrl);
  const again = Prompt.Confirm({
    message: "Run it again, to see that it pays once?",
    initial: true,
  });
  while (yield* Prompt.run(again)) yield* run(httpUrl);
}).pipe(Effect.scoped, Effect.provide([Chain, NodeServices.layer]));

NodeRuntime.runMain(Dev);
