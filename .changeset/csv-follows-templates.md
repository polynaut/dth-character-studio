---
'@dth/web': patch
'@dth/rom': patch
---

A PoseAsset CSV now counts as out of date when the built-in rows it was made from change, and Refresh assets regenerates it. Until now a corrected row only reached existing characters after a manual Generate. After this update every character shows as out of date once. Thanks to Kay for the idea and the first version.
