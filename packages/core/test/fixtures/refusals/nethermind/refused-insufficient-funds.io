// a transaction of an account that cannot pay for it: the balance is read before the nonce
// recorded from Nethermind/v2.2.2+be201120-h/linux-x64/dotnet10.0.14 on 2026-11-30
>> {"jsonrpc":"2.0","id":1,"method":"eth_sendRawTransaction","params":["0x02f86b6480843b9aca008506fc23ac008252089470997970c51812dc3a010c7d01b50e0d17dc79c88080c001a0c1d7702b6660659358c93cec432012533737dc7ce450dd9205a34a181a43294ca06043ddde10a12c40998cee09219bf4ac60a99625c2567ef7b9679d5ab8bb7eb8"]}
<< {"jsonrpc":"2.0","error":{"code":-32000,"message":"insufficient funds for gas * price + value, Balance is zero, cannot pay gas"},"id":1}
