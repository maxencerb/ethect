// another transaction at the nonce of a pending one, with fees that do not replace it
// recorded from Nethermind/v2.2.2+be201120-f/linux-arm64/dotnet10.0.14 on 2026-12-24
>> {"jsonrpc":"2.0","id":1,"method":"eth_sendRawTransaction","params":["0x02f86b630184773594008504a817c8008252089470997970c51812dc3a010c7d01b50e0d17dc79c80180c080a03cf9506eefe8ccdef8600bfdd605f27c79d3ff299a8db649b2d2203b2fff6c5ca013b4dc161a0a1513f1d79c82b61cf75e61dac2528674b2460d1d40145e7aac64"]}
<< {"jsonrpc":"2.0","error":{"code":-32000,"message":"replacement transaction underpriced"},"id":1}
