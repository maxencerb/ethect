/** What a button says to the panels that are drawn inside it, and what they may tell it. */
import { Schema } from "effect";
import { Component, UiSchema } from "effect/ui";
import { Panel } from "./data.ts";
import type { Inside } from "./props.ts";

export const PanelsMessage = UiSchema.TaggedEnum({
  /** A panel is over, or its person asks to close it. */
  RequestedClose: {},
  /** What was there before it. */
  RequestedBack: {},
  /** Another one, with a way back. */
  RequestedPanel: { panel: Panel },
});

export const InButton = Schema.Struct({ canGoBack: Schema.Boolean });

/** Read by the panels: one that is not in a button reads nothing, and tells its events alone. */
export const Panels = Component.sharedKey({
  name: "WalletButton",
  schema: InButton,
  message: PanelsMessage,
  receives: ["RequestedClose", "RequestedBack", "RequestedPanel"],
});
export const inButton = { button: { provider: Panels, optional: true } } as const;

/** A panel, as its parts and its updates see it. */
export interface Within {
  readonly props: Inside;
  readonly reads: { readonly button?: typeof InButton.Type | undefined };
}

/** Whether a panel comes and goes with a dialog, whose title takes the focus. */
export const isInDialog = ({ props, reads }: Within): boolean =>
  props.inDialog ?? reads.button !== undefined;

/** Whether there is something before what a panel shows first. */
export const canGoBack = ({ props, reads }: Within): boolean =>
  props.canGoBack ?? reads.button?.canGoBack === true;
