// a transaction of an account the node has no key of
// not recorded: written from the source of Geth 1.16.7: https://github.com/ethereum/go-ethereum/blob/v1.16.7/accounts/errors.go#L26
>> {"jsonrpc":"2.0","id":1,"method":"eth_sendTransaction","params":[{"from":"0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266","to":"0x70997970c51812dc3a010c7d01b50e0d17dc79c8","value":"0x1"}]}
<< {"jsonrpc":"2.0","id":1,"error":{"code":-32000,"message":"unknown account"}}
