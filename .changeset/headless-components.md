---
"@ethect/ui": minor
---

`Headless` has the button, the list, the account, the networks and the reminder with no look: what they know and do, and parts to put on elements of your own. The drawn components are made over the same parts.

```ts
import type { Html } from "effect/ui/html";
import { Headless } from "@ethect/ui";

const Networks = <M>(h: Html.H<M>) =>
  Headless.WalletNetworks(h, {
    onEmit: () => undefined,
    view: ({ screen, ...parts }) =>
      h.section(
        parts.title(h.h2),
        ...screen.networks.map((network) =>
          parts.network(h.button.key(`${network.id}`), network).children(network.name),
        ),
      ),
  });
```

For React, Vue or no framework, the same is there as functions of the state: `Headless.screenOf(state, picked)` says what to show. [Draw your own](https://ethect.dev/ui/guides/your-own/) goes from the tag to a button that is all yours.
