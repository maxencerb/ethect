import { type Context, Effect, Layer, Option, Schedule, Schema, Stream } from "effect";
import { Command, Component, Subscription, UiSchema, Validation } from "effect/ui";
import { Html, HtmlCommand } from "effect/ui/html";
import { Button, Field, fieldValidationProps, Form, Input } from "effect/ui/kit";
import { Address, Connection, Tx, Wallets } from "@ethect/core";
import { balances, check, dollars, inWords, Payment, settle, sign, Typed } from "./usdc.ts";

/** The payment, as the person types it. */
const PaymentForm = Validation.make({
  to: {
    required: "Who do you pay?",
    rules: [Validation.Rule.fromSchema(Typed.fields.to, "This is not an address. Copy it again")],
  },
  amount: {
    required: "How much?",
    rules: [Validation.Rule.fromSchema(Typed.fields.amount, "Write an amount such as 12.50")],
  },
});
const empty = PaymentForm.init({ to: "", amount: "" });

/** What the page needs of a wallet. The rest of it is functions, which no message holds. */
const Listed = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  icon: Schema.optionalKey(Schema.String),
});

/** What happened. The person, the wallets, the chain and the commands below all say it so. */
export const PayMessage = UiSchema.TaggedEnum({
  FoundWallets: { wallets: Schema.Array(Listed) },
  ChangedAccount: { account: Schema.NullOr(Address.schema) },
  ReadBalance: { balance: Schema.BigInt },
  LostNetwork: {},
  ClickedWallet: { id: Schema.String },
  ClickedDisconnect: {},
  SucceededConnect: {},
  FailedConnect: { reason: Schema.String },
  UpdatedField: { name: Schema.Literals(["to", "amount"]), value: Schema.String },
  SubmittedForm: {},
  SucceededCheck: { payment: Payment },
  SucceededSign: { pending: Tx.pendingSchema },
  SucceededSettle: {},
  FailedPayment: { reason: Schema.String },
});

/** The body of a command, with the services its layer is built with. */
const using = <Args, A, R>(body: (args: Args) => Effect.Effect<A, never, R>) =>
  Effect.contextWith((services: Context.Context<R>) =>
    Effect.succeed((args: Args) => Effect.provideContext(body(args), services)),
  );

const failed = (error: Parameters<typeof inWords>[0]) =>
  PayMessage.FailedPayment({ reason: inWords(error) });

export class Connect extends Command.Service<Connect>()("pay/Connect", {
  args: { id: Schema.String },
  success: PayMessage,
  mode: "switch", // another click asks another wallet, and closes the window of this one
}) {
  static readonly layer = this.toLayer(
    using(({ id }) =>
      Effect.gen(function* () {
        const wallet = (yield* Wallets.get).find((wallet) => wallet.id === id);
        if (wallet) yield* Connection.connect(wallet);
      }).pipe(
        Effect.match({
          onSuccess: () => PayMessage.SucceededConnect(),
          onFailure: (error) => PayMessage.FailedConnect({ reason: inWords(error) }),
        }),
      ),
    ),
  );
}

export class Disconnect extends Command.Service<Disconnect>()("pay/Disconnect", {}) {
  static readonly layer = this.toLayer(using(() => Connection.disconnect));
}

// A payment is three commands. Each ends with a message, and `update` runs the next one.
export class CheckPayment extends Command.Service<CheckPayment>()("pay/CheckPayment", {
  args: Payment,
  success: PayMessage,
}) {
  static readonly layer = this.toLayer(
    using((payment) =>
      Effect.match(check(payment), {
        onSuccess: () => PayMessage.SucceededCheck({ payment }),
        onFailure: failed,
      }),
    ),
  );
}

export class SignPayment extends Command.Service<SignPayment>()("pay/SignPayment", {
  args: Payment,
  success: PayMessage,
}) {
  static readonly layer = this.toLayer(
    using((payment) =>
      Effect.match(sign(payment), {
        onSuccess: (pending) => PayMessage.SucceededSign({ pending }),
        onFailure: failed,
      }),
    ),
  );
}

export class SettlePayment extends Command.Service<SettlePayment>()("pay/SettlePayment", {
  args: { pending: Tx.pendingSchema },
  success: PayMessage,
}) {
  static readonly layer = this.toLayer(
    using(({ pending }) =>
      Effect.match(settle(pending), {
        onSuccess: () => PayMessage.SucceededSettle(),
        onFailure: failed,
      }),
    ),
  );
}

/** The steps of a payment, and what the page says at each. */
const STEPS = [
  { name: "Check", says: "Checking the payment…" },
  { name: "Sign", says: "Confirm in your wallet…" },
  { name: "Settle", says: "Sent. Waiting for its block…" },
];

/** Where a payment is: the steps that are done, and what stopped it at the next one. */
const Progress = Schema.Struct({
  payment: Payment,
  done: Schema.Number,
  problem: Schema.NullOr(Schema.String),
});
type Progress = typeof Progress.Type;

const isOnItsWay = (progress: Progress | null) =>
  progress !== null && progress.done < STEPS.length && progress.problem === null;

const inShort = (address: Address.Address) => {
  const whole = Address.checksum(address);
  return `${whole.slice(0, 6)}…${whole.slice(-4)}`;
};

const at = (done: number) => (last: Progress | null) => last && { ...last, done };

const says = ({ payment: { amount, to }, done, problem }: Progress) =>
  problem ?? STEPS[done]?.says ?? `Paid ${dollars(amount)} to ${inShort(to)}`;

/** The button that was pressed is gone after it: the focus goes to the title, never to nothing. */
const Title = Html.ref("Pay.title", "h1");
const focusTitle = HtmlCommand.focus(Title, () => Component.noop);

export const PayNoDeps = Html.component({
  name: "Pay",
  model: Schema.Struct({
    wallets: Schema.Array(Listed),
    account: Schema.NullOr(Address.schema),
    /** `null` until the node answered. */
    balance: Schema.NullOr(Schema.BigInt),
    isOffline: Schema.Boolean,
    form: PaymentForm.State,
    /** The payment on its way, or the last one. */
    progress: Schema.NullOr(Progress),
    notice: Schema.NullOr(Schema.String),
  }),
  message: PayMessage,
}).make({
  init: () => ({
    wallets: [],
    account: null,
    balance: null,
    isOffline: false,
    form: empty,
    progress: null,
    notice: null,
  }),

  // Each runs while it is listed. A connected account is followed until it is another one.
  subscriptions: ({ model: { account } }) => [
    Subscription.make(
      "wallets",
      Wallets.changes.pipe(Stream.map((wallets) => PayMessage.FoundWallets({ wallets }))),
    ),
    Subscription.make(
      "account",
      Connection.changes.pipe(
        // At a visit, the account of the last one is there before its wallet answers.
        Stream.map((state) => ("accounts" in state ? (state.accounts[0] ?? null) : null)),
        Stream.changes, // a wallet that changes chain keeps its account
        Stream.map((account) => PayMessage.ChangedAccount({ account })),
      ),
    ),
    account &&
      Subscription.make("balance", account, () =>
        balances(account).pipe(
          Stream.map((balance) => PayMessage.ReadBalance({ balance })),
          Stream.catch(() => Stream.make(PayMessage.LostNetwork())),
          Stream.repeat(Schedule.spaced("2 seconds")), // it ends when the node does not answer
        ),
      ),
  ],

  update: {
    FoundWallets: ($, { wallets }) => $.evolve({ wallets }),
    ChangedAccount: ($, { account }) => $.evolve({ account, balance: null, isOffline: false }),
    ReadBalance: ($, { balance }) => $.evolve({ balance, isOffline: false }),
    LostNetwork: ($) => $.evolve({ isOffline: true }),

    ClickedWallet: ($, { id }) => $.evolve({ notice: null }).run(Connect.make({ id })),
    SucceededConnect: ($) => $.run(focusTitle),
    FailedConnect: ($, { reason }) => $.evolve({ notice: reason }),
    ClickedDisconnect: ($) => $.run(Disconnect.make(), focusTitle),

    UpdatedField: ($, { name, value }) => $.evolve({ form: PaymentForm.change(name, value) }),
    SubmittedForm: ($) => {
      const { account, balance, progress } = $.model;
      if (account === null || isOnItsWay(progress)) return $.model;
      const form = PaymentForm.submit($.model.form);
      const typed = Option.flatMap(PaymentForm.validate(form).value, Schema.decodeOption(Typed));
      if (Option.isNone(typed)) return $.evolve({ form });
      const payment = { from: account, ...typed.value };
      if (balance !== null && payment.amount > balance) {
        const tooMuch = { amount: [`You have ${dollars(balance)}`] };
        return $.evolve({ form: PaymentForm.reject(form, tooMuch) });
      }
      return $.evolve({ form, progress: { payment, done: 0, problem: null } }).run(
        CheckPayment.make(payment),
      );
    },
    SucceededCheck: ($, { payment }) =>
      $.evolve({ progress: at(1) }).run(SignPayment.make(payment)),
    SucceededSign: ($, { pending }) =>
      $.evolve({ progress: at(2) }).run(SettlePayment.make({ pending })),
    SucceededSettle: ($) => $.evolve({ progress: at(3), form: empty }),
    FailedPayment: ($, { reason }) =>
      $.evolve({ progress: (last) => last && { ...last, problem: reason } }),
  },

  view: (h, { wallets, account, balance, isOffline, form, progress, notice }) => {
    const { fields } = PaymentForm.validate(form);
    const isBusy = isOnItsWay(progress);

    const field = (name: "to" | "amount", label: string, hints: Record<string, string>) => {
      const typed = fields[name];
      return Field(h, {
        key: name,
        props: fieldValidationProps(typed),
        view: (parts) =>
          parts.root(h.div.class("field")).children(
            parts.label(h.label).children(label),
            Input(h, {
              element: parts.control(h.input.attrs({ autocomplete: "off", ...hints })),
              props: { value: typed.value },
              onUpdate: ({ value }) => PayMessage.UpdatedField({ name, value }),
            }).attr("readonly", isBusy ? "" : undefined),
            parts.error(h.p)?.children(typed._tag === "Invalid" && typed.errors[0]),
          ),
      });
    };

    return h.main(
      h.header(
        h.h1.ref(Title).attr("tabindex", "-1").children("Pay in USDC"),
        account !== null &&
          h.div
            .class("account")
            .children(
              h.span.attr("title", Address.checksum(account)).children(inShort(account)),
              Button(h, { onPress: PayMessage.ClickedDisconnect() }).children("Disconnect"),
            ),
      ),

      account === null
        ? h.section
            .class("wallets")
            .attr("aria-label", "Wallets")
            .children(
              h.p(wallets.length > 0 ? "Pick a wallet" : "This browser has no wallet yet"),
              wallets.map(({ id, name, icon }) =>
                Button(h, { onPress: PayMessage.ClickedWallet({ id }) })
                  .key(id)
                  .children(icon !== undefined && h.img.attrs({ src: icon, alt: "" }), name),
              ),
            )
        : Form(h, {
            onEmit: () => PayMessage.SubmittedForm(),
            view: (parts) =>
              parts.root(h.form).children(
                h.p
                  .class("balance")
                  .children(
                    h.span("You have"),
                    h.strong(balance === null ? "…" : dollars(balance)),
                  ),
                field("to", "To", { placeholder: "0x…", spellcheck: "false" }),
                field("amount", "Amount", { placeholder: "0.00", inputmode: "decimal" }),
                Button(h, {
                  // It keeps the focus while the payment is on its way.
                  props: { type: "submit", disabled: isBusy, focusableWhenDisabled: true },
                }).children("Pay"),
              ),
          }),

      progress !== null &&
        h.ol.class("steps", progress.problem !== null && "stopped").children(
          STEPS.map(({ name }, index) =>
            h.li
              .key(name)
              .class(index < progress.done && "done")
              .attr("aria-current", index === progress.done ? "step" : undefined)
              .children(name),
          ),
        ),
      // Both are always there: a screen reader reads what changes in them.
      h.p
        .attr("role", "status")
        .class(progress?.problem != null && "problem")
        .children(progress && says(progress)),
      h.p
        .attr("role", "alert")
        .children(notice ?? (isOffline ? "The network does not answer. Trying again…" : null)),
    );
  },
});

/** The page. What is left to provide is a chain, the wallets and a signer. */
export const Pay = PayNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(
      Connect.layer,
      Disconnect.layer,
      CheckPayment.layer,
      SignPayment.layer,
      SettlePayment.layer,
    ),
  ),
);
