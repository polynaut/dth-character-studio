---
# bump: patch is deliberate — romBatchFinished() is only the readiness check behind this fix, no new capability
'@dth/web': patch
---

Generate new ROM now opens the finished ROM reliably. Before, the studio often tried a few seconds too early and showed "Daz Studio is working through an export batch" instead. It also no longer gets stuck when Daz Studio is just closing. The studio waits until Daz is gone and starts it again. A ROM build that was cut off by closing Daz no longer blocks the next one.
