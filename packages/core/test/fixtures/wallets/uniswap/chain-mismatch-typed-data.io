// typed data for Ethereum, on a page that is on Base
// not recorded: written from the source of Uniswap Extension, main at 675b2c959: dappRequests/saga.ts
>> {"method":"eth_signTypedData_v4","params":["0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266","{\"domain\":{\"chainId\":1},\"message\":{\"contents\":\"hello\"},\"primaryType\":\"Mail\",\"types\":{\"EIP712Domain\":[{\"name\":\"chainId\",\"type\":\"uint256\"}],\"Mail\":[{\"name\":\"contents\",\"type\":\"string\"}]}}"]}
<< {"error":{"code":4902,"message":"Chain ID on message does not match the chain ID set on the extension."}}
