// a revert: code 3, with its data
// recorded from Geth/v1.17.5-stable-3844b69e/linux-amd64/go1.25.12 on 2026-11-28
>> {"jsonrpc":"2.0","id":1,"method":"eth_call","params":[{"data":"0x63deadbeef6000526004601cfd"},"latest"]}
<< {"jsonrpc":"2.0","id":1,"error":{"code":3,"message":"execution reverted","data":"0xdeadbeef"}}
