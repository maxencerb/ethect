/**
 * The install command, for the package manager picked: a `$` menu of managers and the command,
 * which copies itself when clicked. The page keeps the pick (`pages/HomePage.ts`), so the
 * hero's and the closing's agree, and the next visit starts from it.
 *
 * Styles: `styles/landing/install.css`.
 */
import type { Html } from "effect/ui/html";

import { Icon } from "#components/Icon";
import { installCommand, managers } from "#landing/content";

export interface InstallOptions<M> {
  readonly manager: string;
  readonly pick: (manager: string) => M;
  readonly copy: (text: string) => M;
  /** What the copy button just did, "Copied" or "Copy failed", if anything. */
  readonly flash: string | undefined;
}

export const Install = <M>(h: Html.H<M>, { manager, pick, copy, flash }: InstallOptions<M>) => {
  const command = installCommand(manager);
  return h.div
    .class("install")
    .attr("data-install", "")
    .children(
      h.div.class("controls").children(
        h.label.attr("title", "Choose package manager").children(
          h.span.attr("aria-hidden", "true").children("$"),
          Icon(h, "chevron", 14),
          h.select
            .attr("aria-label", "Package manager")
            .value(manager)
            .on("change", ({ value }) => pick(value))
            .children(managers.map(({ id }) => h.option.key(id).attr("value", id).children(id))),
        ),
        h.button
          .attrs({
            type: "button",
            "aria-label": `Copy ${manager} install command: ${command}`,
          })
          .on("click", copy(command))
          .children(
            h.code.attrs({ "data-install-cmd": "", translate: "no" }).children(command),
            Icon(h, "copy", 16),
            h.span
              .class("copy-label")
              .attr("aria-live", "polite")
              .children(flash ?? ""),
          ),
      ),
    );
};
