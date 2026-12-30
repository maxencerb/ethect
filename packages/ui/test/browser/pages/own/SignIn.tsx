import { Headless, WalletUi } from "@ethect/ui";
import { Picker } from "./Picker.tsx";
import { run, useLatest } from "./ui.ts";

export const SignIn = () => {
  const state = useLatest(WalletUi.changes, Headless.start());
  const account = Headless.accountOf(state);
  if (account === undefined) return <Picker state={state} />;
  return (
    <p>
      {account.name ?? account.short}{" "}
      <button onClick={() => run((ui) => ui.disconnect)}>Disconnect</button>
    </p>
  );
};
