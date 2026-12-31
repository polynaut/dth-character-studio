---
'@dth/web': minor
'@dth/desktop': minor
---

Shape Transfer now finds out by itself which of a shape's dials Genesis 9 has as well, instead of using a fixed list from Settings. The studio reads the dials from the shape scene before Daz starts. A dial with a measured Genesis 9 counterpart, or a Genesis 9 dial of the same name, is set to 0 for the transfer and set on Genesis 9 afterwards. Every other dial becomes part of the morph, exactly as it looks; before, a listed dial without a counterpart, the nipple dials for example, was zeroed and lost.

**Show dials** in the transfer dialog lists what happens to each dial. Where a Genesis 9 dial of the same name looks different, keep it in the morph for this shape, or **Always** for every shape. The Always list is under Settings › Daz scripts, as **Shape Transfer exceptions**.
