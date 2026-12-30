/** An extension of the browser: a wallet that a page did not write, and that its person answers. */

interface Prompt {
  readonly method: string;
  readonly params: any;
  readonly resolve: (answer: unknown) => void;
  readonly reject: (error: unknown) => void;
}

/** A person who is asked something, and answers when the test says. */
export interface Person {
  /** What waits for them, the oldest first. */
  readonly asked: ReadonlyArray<string>;
  readonly yes: () => void;
  readonly no: () => void;
}

export interface Extension extends Person {
  /** Tells the page that it is there, as it does when the page asks. */
  readonly announce: () => void;
  /** Its person goes to another network in the wallet itself. */
  readonly goes: (chainId: number) => void;
  /** Its person picks another account in the wallet itself. */
  readonly becomes: (account: string) => void;
  /** Its person takes the site away in the wallet. */
  readonly forgets: () => void;
}

const icon = (color: string) =>
  `data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1 1'%3E%3Cpath fill='${color}' d='M0 0h1v1H0z'/%3E%3C/svg%3E`;

/** One that the browser runs. It knows the sites of its person after a reload, as an extension does. */
export const extension = (name: string, id: string, account: string, color: string): Extension => {
  const listeners = new Map<string, Set<(value: unknown) => void>>();
  const prompts: Array<Prompt> = [];
  const known = `extension ${id}`;
  /** The account that it lets the site see. */
  const accounts = () => {
    const seen = localStorage.getItem(known);
    return seen === null ? [] : [seen];
  };
  let chainId = 1;
  const says = (event: string, value: unknown) => {
    for (const listener of listeners.get(event) ?? []) listener(value);
  };
  const next = () => {
    const prompt = prompts.shift();
    if (prompt === undefined) throw new Error(`${name} has nothing to answer`);
    return prompt;
  };
  const provider = {
    on: (event: string, listener: (value: unknown) => void) => {
      listeners.set(event, (listeners.get(event) ?? new Set()).add(listener));
    },
    removeListener: (event: string, listener: (value: unknown) => void) => {
      listeners.get(event)?.delete(listener);
    },
    request: ({ method, params }: { readonly method: string; readonly params?: unknown }) => {
      if (method === "eth_accounts") return Promise.resolve(accounts());
      if (method === "eth_chainId") return Promise.resolve(`0x${chainId.toString(16)}`);
      if (method === "wallet_getCapabilities")
        return Promise.resolve({ "0x0": { atomic: { status: "ready" } } });
      if (method === "eth_requestAccounts" && accounts().length > 0)
        return Promise.resolve(accounts());
      return new Promise((resolve, reject) => prompts.push({ method, params, resolve, reject }));
    },
  };
  const info = Object.freeze({ uuid: crypto.randomUUID(), name, rdns: id, icon: icon(color) });
  return {
    get asked() {
      return prompts.map(({ method }) => method);
    },
    yes: () => {
      const { method, params, resolve } = next();
      switch (method) {
        case "eth_requestAccounts":
          localStorage.setItem(known, account);
          return resolve(accounts());
        case "wallet_switchEthereumChain":
          chainId = Number(params[0].chainId);
          resolve(null);
          return says("chainChanged", params[0].chainId);
        default:
          return resolve(`0x${"5a".repeat(65)}`);
      }
    },
    no: () => next().reject({ code: 4001, message: "User rejected the request." }),
    announce: () => {
      const detail = Object.freeze({ info, provider });
      window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail }));
    },
    goes: (to) => {
      chainId = to;
      says("chainChanged", `0x${to.toString(16)}`);
    },
    becomes: (other) => {
      localStorage.setItem(known, other);
      says("accountsChanged", accounts());
    },
    forgets: () => {
      localStorage.removeItem(known);
      says("accountsChanged", []);
    },
  };
};
