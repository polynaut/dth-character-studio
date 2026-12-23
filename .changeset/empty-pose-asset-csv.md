---
'@dth/web': patch
---

A Houdini project no longer fails on open with "IndexError: list index out of range" in the PoseAsset node when the character's PoseAsset CSV has no rows (for example a male G9 with the Dicktator preset and no custom poses). Save the character and export again to replace a CSV written before this fix.
