// a revert: code -32015, and "transaction reverted"
// recorded from RskJ/9.0.3/Linux/Java17/VETIVER-c19cf12 on 2026-11-28
>> {"jsonrpc":"2.0","id":1,"method":"eth_call","params":[{"data":"0x63deadbeef6000526004601cfd"},"latest"]}
<< {"jsonrpc":"2.0","id":1,"error":{"code":-32015,"message":"VM Exception while processing transaction: transaction reverted","data":"0xdeadbeef"}}
