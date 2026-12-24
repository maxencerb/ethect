import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { Config, Console, Effect, FileSystem, Layer, Option } from "effect";
import { Argument, CliError, Command, Flag, Prompt } from "effect/cli";
import { FetchHttpClient } from "effect/http";
import { Amount, Delegation, Keystore, Signer, Transport } from "@ethect/core";
import { anvil, mainnet } from "@ethect/core/chains";
import { Ens } from "@ethect/core/ens";
import { Mnemonic } from "@ethect/core/mnemonic";
import { english } from "@ethect/core/mnemonic/english";
import { parse, Wrong } from "./file.ts";
import { finish, NotPaid, pay } from "./pay.ts";
import { type Payment, readPayments, whoIs } from "./payments.ts";
import { BATCH, describe, makePlan } from "./plan.ts";
import { fileOf, read, type Record, rowsOf } from "./record.ts";

const chains = { mainnet, anvil };

/** The node at RPC_URL, or the public one of the chain. The URL may hold a key: it is no argument. */
const network = (name: keyof typeof chains) =>
  Layer.unwrap(
    Effect.map(Config.Redacted("RPC_URL").pipe(Config.option), (url) => {
      const chain = chains[name];
      const node = Option.match(url, {
        onNone: () => chain,
        onSome: (url) => chain.pipe(Transport.http(url)),
      });
      return Ens.layer().pipe(Layer.provideMerge(Transport.layer(node)));
    }),
  ).pipe(Layer.provide(FetchHttpClient.layer));

/** The key in a file of Foundry: a path, or a name in its folder. Its password is asked. */
const fromKeystore = Effect.fnUntraced(function* (nameOrPath: string) {
  const files = yield* FileSystem.FileSystem;
  const home = yield* Config.String("HOME");
  const path = nameOrPath.includes("/") ? nameOrPath : `${home}/.foundry/keystores/${nameOrPath}`;
  const text = yield* files.readFileString(path);
  const message = `Password of ${nameOrPath.split("/").at(-1)}`;
  return yield* Prompt.run(Prompt.Hidden({ message })).pipe(
    Effect.flatMap((password) => Keystore.decrypt(text, password)),
    Effect.tapErrorTag("KeystoreError", ({ message }) => Console.error(message)),
    Effect.retry({
      while: (error) => error._tag === "KeystoreError" && error.reason === "WrongPassword",
      times: 2,
    }),
  );
});

/** The key at a place of a seed phrase, that is asked. */
const fromPhrase = Effect.fnUntraced(function* (account: number) {
  const typed = yield* Prompt.run(Prompt.Hidden({ message: "Seed phrase" }));
  const phrase = yield* Mnemonic.make(typed, english);
  return yield* Mnemonic.privateKey(yield* Mnemonic.toSeed(phrase), Mnemonic.path(account));
});

const report = Effect.fnUntraced(function* (file: string, record: Record) {
  const { payments, paid, hash } = yield* finish(file, record);
  const mark = ({ line }: Payment) => (paid.doubts.includes(line) ? "?" : " ");
  yield* Console.log(
    [
      `Paid in block ${paid.block}, by ${hash}`,
      ...payments.map((one) => `${mark(one)} ${one.amount} ${one.symbol} to ${whoIs(one)}`),
      `The gas cost ${Amount.format(paid.gas, 18)} ETH. All of this is in ${file}`,
    ].join("\n"),
  );
  if (paid.doubts.length > 0) {
    return yield* new NotPaid({
      message:
        "The chain has no trace of the lines with a question mark. Look at these accounts before you pay them in another way",
    });
  }
});

const payroll = Command.make(
  "payroll",
  {
    file: Argument.File("file", { mustExist: true }).pipe(
      Argument.withDescription("The payments: to,amount,token, a line each"),
    ),
    keystore: Flag.String("keystore").pipe(
      Flag.withDescription("A key file of Foundry: its name, or its path"),
      Flag.optional,
    ),
    phrase: Flag.Boolean("phrase").pipe(
      Flag.withDescription("Asks for a seed phrase"),
      Flag.withDefault(false),
    ),
    account: Flag.Int("account").pipe(
      Flag.withDescription("Which account of the phrase, from 0"),
      Flag.withDefault(0),
    ),
    chain: Flag.Literals("chain", ["mainnet", "anvil"]).pipe(Flag.withDefault("mainnet")),
    dryRun: Flag.Boolean("dry-run").pipe(
      Flag.withDescription("Says what it would do, and stops there"),
      Flag.withDefault(false),
    ),
  },
  Effect.fnUntraced(
    function* ({ file, keystore, phrase, account, chain, dryRun }) {
      const files = yield* FileSystem.FileSystem;
      const { rows, problems } = parse(yield* files.readFileString(file));
      if (problems.length > 0) return yield* new Wrong({ problems });

      const recordFile = fileOf(file);
      const record = yield* read(recordFile);
      if (record !== undefined) {
        if (record.rows.join("\n") !== rowsOf(rows).join("\n")) {
          return yield* new NotPaid({
            message: `${file} is not what was signed: see ${recordFile}. Put new payments in a file of their own`,
          });
        }
        if (record.chainId !== chains[chain].id) {
          return yield* new NotPaid({
            message: `${file} was signed for the chain ${record.chainId}, and not for ${chain}`,
          });
        }
        yield* Console.log(
          `This payroll is signed already, as ${record.hash}. Nothing new is signed.`,
        );
        if (dryRun) return;
        return yield* report(recordFile, record);
      }

      const payments = yield* readPayments(rows);
      if (Option.isSome(keystore) === phrase) {
        return yield* new NotPaid({
          message: "Say where the key is: --keystore <name>, or --phrase",
        });
      }
      const key = Option.isSome(keystore)
        ? yield* fromKeystore(keystore.value)
        : yield* fromPhrase(account);

      yield* Effect.gen(function* () {
        const plan = yield* makePlan(yield* Signer.address, payments);
        yield* Console.log(describe(plan));
        if (plan.problems.length > 0) {
          return yield* new NotPaid({ message: "Nothing was signed or sent." });
        }
        if (dryRun) return yield* Console.log("Nothing was signed or sent.");
        const answer = yield* Prompt.run(Prompt.String({ message: 'Type "yes" to pay' }));
        if (answer.trim() !== "yes") return yield* Console.log("Nothing was signed or sent.");
        yield* report(recordFile, yield* pay(recordFile, rows, plan));
      }).pipe(Effect.provide(Signer.privateKey(key).pipe(Delegation.batching(BATCH))));
    },
    (run, { chain }) =>
      run.pipe(
        // Each question comes before the signature: who leaves one has signed nothing.
        Effect.catchTag("QuitError", () => new NotPaid({ message: "Nothing was signed or sent." })),
        Effect.provide(network(chain)),
      ),
  ),
).pipe(Command.withDescription("Pays everyone in a file, in one transaction or not at all"));

Command.run(payroll, { version: "1.0.0" }).pipe(
  Effect.tapError((error) =>
    // It showed its own help already.
    CliError.isCliError(error) ? Effect.void : Console.error(error.message),
  ),
  Effect.tapDefect((defect) => Console.error("A bug of this script:", defect)),
  Effect.provide(NodeServices.layer),
  NodeRuntime.runMain({ disableErrorReporting: true }),
);
