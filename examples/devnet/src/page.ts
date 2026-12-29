// Runs in the page, before the app: the wallets of the devnet, as two extensions would be. Each
// announces itself (EIP-6963), and shows its window when it asks the person in front of the page.
import type { Announced, Asked } from "./wallets.ts";

type Request = { readonly method: string; readonly params?: unknown };
type Listener = (value: never) => void;

/** Where the wallets are: the dev server, or what a test says before the page loads. */
const url = (window as { __wallets?: string }).__wallets ?? "/__wallets";

/** The message of `personal_sign`: its text, or its bytes in hex when a person could not read them. */
const messageOf = (hex: string) => {
  const bytes = hex.slice(2).match(/../g) ?? [];
  try {
    const utf8 = new TextDecoder("utf-8", { fatal: true });
    const text = utf8.decode(Uint8Array.from(bytes, (byte) => Number(`0x${byte}`)));
    return /[^\P{Cc}\n\r\t]/u.test(text) ? hex : text; // a control character
  } catch {
    return hex;
  }
};

/** What the person reads before they answer. */
const shown = ({ method, params }: Asked) =>
  method === "personal_sign"
    ? messageOf((params as [string])[0])
    : JSON.stringify(params ?? [], null, 2);

/** The look of that window, by script: a page with a policy may refuse a `<style>`. */
const look = new CSSStyleSheet();
look.replaceSync(`
  dialog[data-wallet] { font: 14px/1.5 system-ui; box-sizing: border-box; width: min(24rem, 100vw - 2rem);
    border: 1px solid #8886; border-radius: 12px; padding: 1rem; margin: 1rem 1rem auto auto; }
  dialog[data-wallet] pre { font-size: 11px; max-height: 14rem; overflow: auto; white-space: pre-wrap;
    overflow-wrap: anywhere; background: #8882; padding: .5rem; border-radius: 6px; }
  dialog[data-wallet] form { display: flex; gap: .5rem; justify-content: end; }`);
document.adoptedStyleSheets.push(look);

/** The window of a wallet. One at a time, and the same in every tab. */
let open: HTMLDialogElement | undefined;
const ask = (asked: Asked | undefined) => {
  if (open?.id === asked?.key) return;
  open?.remove();
  if (asked === undefined) return void (open = undefined);
  const dialog = (open = document.createElement("dialog"));
  dialog.id = asked.key;
  dialog.dataset["wallet"] = asked.wallet;
  // It is above a dialog of the page too, as the window of an extension is: a kit that makes the rest
  // of the page inert leaves a live region alone.
  dialog.ariaLive = "assertive";
  const text = (tag: string, value: string) => {
    const element = document.createElement(tag);
    element.textContent = value;
    dialog.append(element);
  };
  text("strong", `${asked.wallet}: ${asked.method}`);
  text("pre", shown(asked));
  const form = document.createElement("form");
  form.method = "dialog";
  for (const choice of ["Reject", "Approve"]) {
    const button = document.createElement("button");
    button.value = button.textContent = choice;
    form.append(button);
  }
  dialog.append(form);
  dialog.addEventListener("close", () => {
    dialog.remove();
    const body = JSON.stringify({ key: asked.key, yes: dialog.returnValue === "Approve" });
    navigator.sendBeacon(`${url}/answer`, body); // it arrives when the page is left too
  });
  document.body.append(dialog);
  dialog.showModal();
};

const icon = (color: string) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="${color}"/><path d="M7 11h18v11H7z" fill="#fff"/><circle cx="21" cy="16.500" r="2" fill="${color}"/></svg>`,
  )}`;

const listeners = new Map<string, Set<Listener>>();
const listening = (id: string, event: string) => {
  const key = `${id}:${event}`;
  const found = listeners.get(key) ?? new Set();
  listeners.set(key, found);
  return found;
};

const provider = ({ id }: Announced) => ({
  request: async (request: Request) => {
    const body = JSON.stringify(request);
    const response = await fetch(`${url}/${id}`, { method: "POST", body });
    const { result, error } = await response.json();
    if (error) throw Object.assign(new Error(error.message), error);
    return result;
  },
  on: (event: string, listener: Listener) => void listening(id, event).add(listener),
  removeListener: (event: string, listener: Listener) => void listening(id, event).delete(listener),
});

const wallets: ReadonlyArray<Announced> = await (await fetch(`${url}/`)).json();
const details = wallets.map((wallet, index) =>
  Object.freeze({
    info: {
      uuid: `00000000-0000-4000-8000-00000000000${index}`,
      name: wallet.name,
      icon: icon(index === 0 ? "#2563eb" : "#d97706"),
      rdns: `test.${wallet.id}`,
    },
    provider: provider(wallet),
  }),
);
const announce = () => {
  for (const detail of details) {
    window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail }));
  }
};
window.addEventListener("eip6963:requestProvider", announce);
announce();

// What a person does in the window of a real wallet. A test calls `setAccounts`.
if (url === "/__wallets") {
  const bar = document.createElement("div");
  bar.style.cssText = "position: fixed; bottom: 1rem; right: 1rem; display: flex; gap: .5rem";
  for (const { id, name } of wallets) {
    const button = document.createElement("button");
    button.textContent = `${name}: next account`;
    button.addEventListener("click", () => void fetch(`${url}/${id}/next`, { method: "POST" }));
    bar.append(button);
  }
  document.body.append(bar);
}

new EventSource(`${url}/events`).addEventListener("message", ({ data }) => {
  const { id, event, value, asked } = JSON.parse(data);
  if (!event) return ask(asked);
  for (const listener of listening(id, event)) listener(value as never);
});
