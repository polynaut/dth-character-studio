---
'@dth/rom': patch
'@dth/web': patch
---

The Dicktator controls now move the bones in Unreal. The PoseAsset CSV told Houdini to calculate the Dicktator poses from the rest pose, so the whole movement ended up in morphs and the bones stayed still. It now uses the setting of DazToHue's own Dicktator presets (*Animation Frame*). Export a male character again to pick it up.
