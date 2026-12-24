// typed data for Ethereum, on a page that is on Base
// not recorded: written from the source of Rabby 0.94.21: background.js
>> {"method":"eth_signTypedData_v4","params":["0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266","{\"domain\":{\"chainId\":1},\"message\":{\"contents\":\"hello\"},\"primaryType\":\"Mail\",\"types\":{\"EIP712Domain\":[{\"name\":\"chainId\",\"type\":\"uint256\"}],\"Mail\":[{\"name\":\"contents\",\"type\":\"string\"}]}}"]}
<< {"error":{"code":-32602,"message":"chainId should be same as current chainId"}}
