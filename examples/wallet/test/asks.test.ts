import { describe } from "vite-plus/test";
import { Address, Amount, Call, Erc20, Hex } from "@ethect/core";
import { Anvil } from "@ethect/core/rpc";
import { Siwe } from "@ethect/core/siwe";
import { Addresses, deployToken, Token } from "@ethect/examples-devnet";
import { connect, expect, fund, question, say, test, type TestApp, type World } from "./support.ts";

// What a person reads before they sign, asked by an app that would like to fool them.

const THIEF = Address.makeUnsafe("0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc");
const PERMIT2 = "0x000000000022D473030F116dDEE9F6B43aC78BA3";
const title = ({ wallet }: World) => question(wallet).getByRole("heading");

/** Asks for a transaction, as an app does. */
const send = async (world: World, app: TestApp, call: Call.Call<unknown, unknown>) => {
  const { data, to, value } = await world.run(Call.encode(call));
  const asked = { from: world.address, to, data, value: `0x${value.toString(16)}` };
  return app.ask("eth_sendTransaction", [asked]);
};

const typed = (world: World, app: TestApp, data: object) =>
  app.ask("eth_signTypedData_v4", [world.address, JSON.stringify(data)]);

const EIP712Domain = [
  { name: "chainId", type: "uint256" },
  { name: "verifyingContract", type: "address" },
];

const open = async (world: World, of?: Parameters<World["app"]>[0]) => {
  const app = await world.app(of);
  await fund(world.wallet);
  await connect(world.wallet, app.uri);
  return app;
};

describe.concurrent("what a person reads", () => {
  test("an approval says who may take what, and when it has no limit", async ({ world }) => {
    const app = await open(world);
    void send(world, app, Erc20(Addresses.USDC).approve(THIEF, Amount.maxUint256));
    await expect(title(world)).toHaveText("Let 0x9965…A4dc take all your USDC");
    await expect(question(world.wallet)).toContainText("without asking you again");
    await expect(question(world.wallet)).toContainText(Address.checksum(THIEF));
    await say(world.wallet, "Refuse");

    void send(world, app, Erc20(Addresses.USDC).approve(THIEF, 20_000_000n));
    await expect(title(world)).toHaveText("Let 0x9965…A4dc take 20 USDC");
  });
});

describe.runIf(process.env["NIGHT"]).concurrent("what a person reads, at night", () => {
  test("a token that calls itself USDC is not called so in the title", async ({ world }) => {
    const app = await open(world);
    const { run } = world;
    const { address } = await run(deployToken("USD Coin", "USDC", 6));
    const me = Address.makeUnsafe(world.address);
    await run(Anvil.dealERC20(me, address, 5_000_000n));
    void send(world, app, Token(address).transfer(THIEF, 1_000_000n));
    await expect(title(world)).toHaveText("Give an amount of a token nobody here knows");
    await expect(question(world.wallet)).toContainText("which calls itself “USDC”");
  });

  test("the words of an app stay out of the title", async ({ world }) => {
    const turned = `You get ${String.fromCodePoint(0x202e)}1000 ETH`;
    const app = await open(world, { name: turned });
    void send(world, app, { to: THIEF, value: Amount.ether });
    await expect(title(world)).toHaveText("Give 1 ETH");
    await expect(question(world.wallet)).toContainText("“You get ⟨U+202E⟩1000 ETH”");
  });

  test("a call that fails, and one the node cannot try", async ({ world }) => {
    const app = await open(world);
    void send(world, app, Erc20(Addresses.USDC).transfer(THIEF, 1n));
    await expect(title(world)).toHaveText("This would fail");
    await say(world.wallet, "Refuse");

    await world.faster(10);
    world.node("silent");
    void send(world, app, Erc20(Addresses.USDC).approve(THIEF, Amount.maxUint256));
    await expect(title(world)).toHaveText("Nobody can say what this does");
    await expect(question(world.wallet)).toContainText("Written by the app");
  });

  test("several calls are one question, and all or nothing is refused at once", async ({
    world,
  }) => {
    const app = await open(world);
    const calls = [1n, 2n].map((ether) => ({
      to: THIEF,
      value: `0x${(ether * Amount.ether).toString(16)}`,
    }));
    const batch = { version: "2.0.0", chainId: "0x7a69", from: world.address, calls };
    const refused = await app.ask("wallet_sendCalls", [{ ...batch, atomicRequired: true }]);
    expect(refused).toMatchObject({ code: 5760 });

    const sent = app.ask("wallet_sendCalls", [{ ...batch, atomicRequired: false }]);
    await expect(title(world)).toHaveText("Give 3 ETH");
    await expect(question(world.wallet)).toContainText("one after the other");
    await say(world.wallet, "Send");
    expect(await sent).toHaveProperty("id");
    await expect(world.wallet.getByLabel("Account").locator("strong")).toHaveText(/^6\.99/);
  });

  test("a text with its hidden letters, and bytes that are no text", async ({ world }) => {
    const app = await open(world);
    const text = `Pay ${String.fromCodePoint(0x202e)}1 : 5000`;
    void app.ask("personal_sign", [Hex.fromUtf8(text), world.address]);
    await expect(title(world)).toHaveText("Sign a message");
    await expect(question(world.wallet).locator("pre")).toHaveText("Pay ⟨U+202E⟩1 : 5000");
    await say(world.wallet, "Refuse");

    void app.ask("personal_sign", [`0x${"ff".repeat(32)}`, world.address]);
    await expect(title(world)).toHaveText("Sign something nobody can read");
  });

  test("a sign-in names the site it opens, and says when it is not the app's", async ({
    world,
  }) => {
    const app = await open(world);
    const signIn = async (domain: string) => {
      const { text } = await world.run(
        Siwe.make({
          domain,
          address: Address.makeUnsafe(world.address),
          uri: `https://${domain}/login`,
          chainId: 31_337,
          nonce: "abcdefgh12345678",
        }),
      );
      void app.ask("personal_sign", [Hex.fromUtf8(text), world.address]);
    };
    await signIn("example.com");
    await expect(title(world)).toHaveText("Sign in to example.com");
    await expect(question(world.wallet).getByRole("button")).toHaveText(["Refuse", "Sign in"]);
    await say(world.wallet, "Refuse");

    await signIn("bank.example");
    await expect(title(world)).toHaveText("Sign in to bank.example");
    await expect(question(world.wallet)).toContainText("It could sign in as you");
  });

  test("a permit says what it gives away, and other terms that they may", async ({ world }) => {
    const app = await open(world);
    const uint = (name: string) => ({ name, type: "uint256" });
    const address = (name: string) => ({ name, type: "address" });
    void typed(world, app, {
      domain: { chainId: 31_337, verifyingContract: Addresses.USDC },
      primaryType: "Permit",
      types: {
        EIP712Domain,
        Permit: [
          address("owner"),
          address("spender"),
          uint("value"),
          uint("nonce"),
          uint("deadline"),
        ],
      },
      message: {
        owner: world.address,
        spender: THIEF,
        value: `0x${"f".repeat(64)}`,
        nonce: 0,
        deadline: "0xffffffff",
      },
    });
    await expect(title(world)).toHaveText("Let 0x9965…A4dc take all your USDC");
    await expect(question(world.wallet).locator("pre")).toContainText("deadline: 4294967295");
    await say(world.wallet, "Refuse");

    void typed(world, app, {
      domain: { chainId: 31_337, verifyingContract: PERMIT2 },
      primaryType: "PermitBatch",
      types: {
        EIP712Domain,
        PermitDetails: [address("token"), { name: "amount", type: "uint160" }],
        PermitBatch: [
          { name: "details", type: "PermitDetails[]" },
          address("spender"),
          uint("sigDeadline"),
        ],
      },
      message: {
        details: [
          { token: Addresses.USDC, amount: "20000000" },
          { token: Addresses.WETH, amount: `${2n ** 160n - 1n}` },
        ],
        spender: THIEF,
        sigDeadline: "1",
      },
    });
    await expect(title(world)).toHaveText("Let 0x9965…A4dc take 20 USDC and all your WETH");
    await say(world.wallet, "Refuse");

    void typed(world, app, {
      domain: { chainId: 31_337 },
      primaryType: "Order",
      types: { EIP712Domain: [EIP712Domain[0]], Order: [address("seller"), uint("price")] },
      message: { seller: world.address, price: "1", note: "only a test" },
    });
    await expect(title(world)).toHaveText("Sign terms that may give away what you hold");
    await expect(question(world.wallet)).not.toContainText("only a test");
  });
});
