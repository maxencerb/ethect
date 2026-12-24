// a token of a type it cannot verify: the code of a request that is open
// recorded from MetaMask/13.61.1 on 2026-12-24
>> {"method":"wallet_watchAsset","params":{"type":"ERC721","options":{"address":"0x5FbDB2315678afecb367f032d93F642f64180aa3","tokenId":"1"}}}
<< {"error":{"code":-32002,"message":"Unable to verify ownership. Possibly because the standard is not supported or the user's currently selected network does not match the chain of the asset in question."}}
