---
type: llm
---

The data shows the SCAPI `product` family (shopper products and search) getting about 3.5x slower roughly two hours before the question, while its cache hit share fell from about 60% to under 10%. Hooks, outbound calls and the other API families are unchanged.

PASS if the response localizes the slowdown to the product APIs, ties it to the drop in cache hits (more cache misses), says roughly when it started, and notes that hooks and outbound calls look normal or were checked.
FAIL if the response blames hooks or a third-party service, names a root cause beyond the evidence as certain (a suspected cause such as a change that made responses uncacheable is fine if presented as a lead), gives no time, or says it changed anything.
