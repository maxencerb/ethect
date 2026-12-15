/**
 * Where the project stands: the release and the alpha notice, what it is tested against, and
 * what is in and what is not, each behind a disclosure.
 *
 * Styles: `styles/landing/status.css`.
 */
import type { Html } from "effect/ui/html";

import { Icon } from "#components/Icon";
import { release, status } from "#landing/content";

const groups = [
  { title: "What’s included", items: status.holds, href: undefined },
  { title: "Current limits", items: status.lacks, href: status.limitations },
] as const;

export const Status = <M>(h: Html.H<M>) =>
  h.div.class("status").children(
    h.div.class("notice").children(
      h.a
        .class("landing-release")
        .attr("href", release.href)
        .children(`${release.version} `, Icon(h, "external", 13)),
      h.p(status.notice),
    ),
    h.div.class("coverage").children(
      h.dl(
        status.tests.map(({ icon, label, targets }) =>
          h.div
            .key(label)
            .children(h.dt(h.span(Icon(h, icon, 22)), label), h.dd(targets.join(" · "))),
        ),
      ),
      h.a
        .class("landing-secondary")
        .attr("href", status.clientList)
        .children("View all clients ", Icon(h, "arrow", 18)),
    ),
    h.div.class("ledger").children(
      groups.map(({ title, items, href }) =>
        h.details.key(title).children(
          h.summary(`${title} `, Icon(h, "chevron", 18)),
          h.ul(items.map((item) => h.li(item))),
          href !== undefined &&
            h.a
              .class("landing-secondary")
              .attr("href", href)
              .children("Read the limitations ", Icon(h, "arrow", 18)),
        ),
      ),
    ),
  );
