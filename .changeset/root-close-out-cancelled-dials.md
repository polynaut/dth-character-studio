---
"@dth/web": patch
"@dth/rom": patch
---

Keep shape dials that a character control cancels out (dial at -1, control adding +1) untouched by the ROM build. They were keyed to 0 at the end of the base ROM, so the DTH Exporter dropped them from the FBX base mesh and the FBX no longer matched the Alembic. Run Tools → Refresh assets, then rebuild the ROM.
