// typed data for Ethereum, on a page that is on Base
// not recorded: written from the source of Ambire 7.3.2: background.js
>> {"method":"eth_signTypedData_v4","params":["0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266","{\"domain\":{\"chainId\":1},\"message\":{\"contents\":\"hello\"},\"primaryType\":\"Mail\",\"types\":{\"EIP712Domain\":[{\"name\":\"chainId\",\"type\":\"uint256\"}],\"Mail\":[{\"name\":\"contents\",\"type\":\"string\"}]}}"]}
<< {"error":{"code":-32600,"message":"The domain chainId (1) does not match the current network chainId (8453)"}}
