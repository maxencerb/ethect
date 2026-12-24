// a transaction whose cap is below the base fee
// recorded from anvil/v1.9.0 on 2026-12-24
>> {"jsonrpc":"2.0","id":1,"method":"eth_sendRawTransaction","params":["0x02f864827a698001018252089470997970c51812dc3a010c7d01b50e0d17dc79c88080c080a07f4ea182981b5f0b7c2f89282b073fbbfdd6f6f748285a7bd8269f899abca97ea07268ba51ba9d941ad677382d13fc831ae7fdf9950d5626858e34afb1e5953aa8"]}
<< {"jsonrpc":"2.0","id":1,"error":{"code":-32003,"message":"max fee per gas less than block base fee"}}
