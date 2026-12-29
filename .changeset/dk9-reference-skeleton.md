---
'@dth/rom': patch
'@dth/web': patch
---

DTH Export now writes the reference skeleton for Dicktator's PenisScale frame and puts its path into the PoseAsset CSV. You no longer have to export that FBX by hand. It also updates the reference skeleton in Houdini before each export, for every bone-scale pose, so you no longer have to press Update Reference Skeleton Parameters. For Dicktator characters it also exports the GEN pose animation Unreal needs, without the checkbox on the export node. In the PoseAsset node, set Blend Root Bone to dk9_root once. Run Tools → Refresh assets once to update your scripts.
