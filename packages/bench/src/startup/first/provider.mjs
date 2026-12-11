// An EIP-1193 provider in memory: it answers the two requests of the programs at once.
export const requests = [];
export const provider = {
  request: async ({ method }) => {
    requests.push(method);
    switch (method) {
      case "eth_chainId":
        return "0x1";
      case "eth_getBalance":
        return "0xde0b6b3a7640000";
      case "eth_blockNumber":
        return "0x10";
      default:
        throw Object.assign(new Error(`not served: ${method}`), { code: 4200 });
    }
  },
  on: () => {},
  removeListener: () => {},
};
export const ACCOUNT = "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045";
