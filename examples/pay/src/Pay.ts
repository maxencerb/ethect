import { type Context, Effect, Layer, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Command, Component, Query, UiSchema, Validation } from "effect/ui";
import { Html } from "effect/ui/html";
import { Button, Field, fieldValidationProps, Form, Input } from "effect/ui/kit";
import { Address, Tx } from "@ethect/core";
import { WalletButton, WalletUi } from "@ethect/ui";
import { balanceOf, check, dollars, inWords, Payment, settle, sign, Typed } from "./usdc.ts";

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

/** What happened. The person, the wallet button and the commands below all say it so. */
export const PayMessage = UiSchema.TaggedEnum({
  ChangedAccount: { account: Schema.NullOr(Address.schema) },
  UpdatedField: { name: Schema.Literals(["to", "amount"]), value: Schema.String },
  SubmittedForm: {},
  SucceededCheck: { payment: Payment },
  SucceededSign: { pending: Tx.Pending },
  SucceededSettle: {},
  FailedPayment: { reason: Schema.String },
});

/** The body of a query or a command, with the services its layer is built with. */
const using = <Args, A, E, R>(body: (args: Args) => Effect.Effect<A, E, R>) =>
  Effect.contextWith((services: Context.Context<R>) =>
    Effect.succeed((args: Args) => Effect.provideContext(body(args), services)),
  );

/** What an account holds: read every 5 seconds while the page shows it, and once a payment is over. */
export class GetBalance extends Query.Service<GetBalance>()("pay/GetBalance", {
  args: { account: Address.schema },
  success: Schema.BigInt,
  error: Schema.String,
  staleTime: 0,
  refetchInterval: "5 seconds",
}) {
  static readonly layer = this.toLayer(
    using(({ account }) =>
      Effect.mapError(balanceOf(account), () => "The network does not answer. Trying again…"),
    ),
  );
}

/** The last balance that was read: it stays while the network is away. */
const held = (balance: Query.Result<typeof GetBalance>) =>
  AsyncResult.getOrElse(balance, () => null);

const failed = (error: Parameters<typeof inWords>[0]) =>
  PayMessage.FailedPayment({ reason: inWords(error) });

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
  args: { pending: Tx.Pending },
  success: PayMessage,
  // what is left of the USDC, and of the ether that paid for the gas
  invalidates: () => [GetBalance, WalletUi.GetBalance],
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
  { name: "Sign", says: "" }, // the wallet button says where to look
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

/** The colours of `style.css`, for the wallet button and what it opens. */
const theme = {
  accent: "var(--accent)",
  onAccent: "var(--on-accent)",
  surface: "var(--card)",
  surfaceRaised: "var(--page)",
  text: "var(--text)",
  textQuiet: "var(--quiet)",
  line: "var(--line)",
  danger: "var(--wrong)",
  focus: "var(--accent)",
  radius: "16px",
  buttonRadius: "10px",
};

export const PayNoDeps = Html.component({
  name: "Pay",
  model: Schema.Struct({
    account: Schema.NullOr(Address.schema),
    form: PaymentForm.State,
    /** The payment on its way, or the last one. */
    progress: Schema.NullOr(Progress),
  }),
  message: PayMessage,
  queries: {
    balance: {
      query: GetBalance,
      args: ({ model: { account } }) => (account === null ? undefined : { account }),
      dropPrevious: true, // what one account holds is not what another one does
    },
  },
}).make({
  init: () => ({ account: null, form: empty, progress: null }),

  update: {
    ChangedAccount: ($, { account }) => $.evolve({ account }),

    UpdatedField: ($, { name, value }) => $.evolve({ form: PaymentForm.change(name, value) }),
    SubmittedForm: ($) => {
      const { account, progress } = $.model;
      if (account === null || isOnItsWay(progress)) return $.model;
      const form = PaymentForm.submit($.model.form);
      const typed = Option.flatMap(PaymentForm.validate(form).value, Schema.decodeOption(Typed));
      if (Option.isNone(typed)) return $.evolve({ form });
      const payment = { from: account, ...typed.value };
      const balance = held($.queries.balance);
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

  view: (h, { account, form, progress }) => {
    const { fields } = PaymentForm.validate(form);
    const balance = held(h.queries.balance);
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
        h.h1("Pay in USDC"),
        WalletButton(h, {
          props: { theme },
          onEmit: {
            Connected: ({ accounts }) => PayMessage.ChangedAccount({ account: accounts[0] }),
            Disconnected: () => PayMessage.ChangedAccount({ account: null }),
            SwitchedNetwork: () => undefined, // a payment brings the wallet back
          },
        }),
      ),

      account === null
        ? h.p("Connect a wallet to pay somebody.")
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
      h.p.attr("role", "alert").children(Option.getOrNull(AsyncResult.error(h.queries.balance))),
    );
  },
});

/** The page. What is left to provide is a chain, a signer, and what the wallet button needs. */
export const Pay = PayNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(GetBalance.layer, CheckPayment.layer, SignPayment.layer, SettlePayment.layer),
  ),
);
