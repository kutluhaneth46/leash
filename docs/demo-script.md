# Demo script

About two and a half minutes on https://leash.kutluhaneth.com, with a wallet on Aevum testnet that holds a little
tQDAY and tUSD8. The recorded video follows this script. For a live Demo Day run, every step works the same from
a fresh browser.

| # | Page | Do | Say |
|---|---|---|---|
| 1 | Home | Open the site | I'm KutluhanEth, and this is Leash. Agents are starting to pay real bills. But a funded wallet is a big risk. One bad invoice or one leaked key can drain it. |
| 2 | Home, scroll | Show the three steps | Leash keeps my money in a vault contract on QDay Aevum. The agent only gets a leash. A cap per payment, a daily budget, and allowed vendors. An approval threshold, and an expiry date. The contract checks every rule, every time. |
| 3 | Vault | Connect wallet, deposit 0.2 | I connect my wallet to Aevum testnet. Then I deposit a little tUSD8 into my vault. |
| 4 | Agent console, Mandates | Show the agent key, click *Create a mandate for this agent*, confirm | The agent console makes a fresh agent key in my browser. It holds no gas and no money. I give it a mandate: 0.5 tUSD8 per payment, 1 per day. Anything above 0.2 needs my approval. |
| 5 | Agent console | *Run the agent* on the sample inbox | Now the agent works through its inbox. Small bills are paid right away. A bigger one waits for me. A stranger's address and an oversized bill are refused. Even refusals are recorded onchain, so I see every attempt. The agent only signs. A relayer pays the gas. |
| 6 | Vendor | Switch to the vendor account, sign 0.15, *Make a tampered copy*, send both to the agent | QDay is a post quantum chain, so invoices should be too. As a vendor, I sign an invoice with ML-DSA-65. Then I make a tampered copy with a higher amount. |
| 7 | Agent console | Switch back to the owner, *Add PQ signed*, run | The agent checks each signature before it signs anything. The real invoice is paid, with its proof anchored onchain. The edited one fails, and nothing is sent. |
| 8 | Approvals | Approve the waiting payment | Back as the owner, I review the waiting payment. On approval, the contract checks every rule again, then pays. |
| 9 | Proof check | Pick the paid invoice | Anyone can audit a payment later. This page verifies the signature and matches it to the chain. |
| 10 | Mandates, Agent console | Revoke, run the agent again | When I want it to stop, one transaction revokes the mandate. The next time the agent runs, it stands down. |
| 11 | Live | Scroll the feed, open an explorer link | Every decision is on the Live page, with explorer links. |
| 12 | Home | Back to the top | Leash is open source, fully tested, and live on Aevum. Give your agent the invoices, not the wallet. |

## For a live Q and A

* **What if the agent key leaks?** It holds nothing and can only request what the mandate allows. Revoke ends it.
* **Why not a smart account session key?** Leash is the policy engine a session key needs. Packaging it as a
  smart account module is the next step on the roadmap; the rules and events stay the same.
* **Is the post quantum check real?** The ML-DSA-65 signatures are real FIPS 204 signatures, verified by the agent
  and the proof page, and anchored onchain. The contract already calls a verifier when one is set, ready for the
  Aevum precompile.
* **What does it cost?** One transaction per decision. The agent needs no gas; a relayer pays it.
