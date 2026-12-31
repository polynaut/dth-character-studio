---
"@dth/web": patch
"@dth/rom": patch
---

Fix the Physics preset leaking into other ROM frames: the left breast ramped in across every frame before the block, and the belly stayed on for every FBM and MISC frame after it. The left breast's hang-forward push direction in the PoseAsset CSV is corrected too. Run Tools → Refresh assets and rebuild the ROM; for the corrected CSV, press Generate on characters that use the Physics preset.
