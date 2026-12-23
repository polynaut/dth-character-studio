---
'@dth/web': minor
---

Male G9 characters get a complete PoseAsset CSV. The Dicktator block's poses are now included, taken from DazToHue's own "G9 DQS UE5 JCM FAC DK9" preset, so a male character is handled like a female one with Golden Palace. Before, a male character's CSV held only its custom poses, and with none the generated Houdini project failed on open with "IndexError: list index out of range". Save the character and export again to replace a CSV written before this change.
