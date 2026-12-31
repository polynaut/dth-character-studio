---
'@dth/web': minor
'@dth/desktop': minor
---

Shape Transfer now finds out by itself which of a shape's dials Genesis 9 has as well, instead of using a fixed list from Settings. The studio reads the dials from the shape scene before Daz starts. A dial with a measured Genesis 9 counterpart is set to 0 for the transfer and set on Genesis 9 afterwards. A Genesis 9 dial of the same name is only suggested, because it was never measured. Every other dial becomes part of the morph, exactly as it looks; before, a listed dial without a counterpart, the nipple dials for example, was zeroed and lost.

**Show dials** in the transfer dialog lists what happens to each dial, and each one can be switched either way for this shape, or for every shape with **Always dial** / **Always morph**. The rules are under Settings › Daz scripts, as **Always as a Genesis 9 dial** and **Always in the morph**.
