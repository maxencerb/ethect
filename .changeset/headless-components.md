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

The components reach the wallet with four [Commands](https://ethect.dev/ui/#commands) of `effect/ui`, and so can one of your own: `WalletUi.Pick`, `Move`, `Tell` and `CopyCode`. Its test reads them as data, or runs them with `WalletUi.commands` over a `WalletUi` that it made. `WalletUi.Services` is the type of what `WalletUi.layer` gives, these four with it.

For React, Vue or no framework, the same is there as functions of the state: `Headless.screenOf(state, picked)` says what to show. [Draw your own](https://ethect.dev/ui/guides/your-own/) goes from the tag to a button that is all yours.
