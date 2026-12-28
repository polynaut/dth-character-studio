---
'@dth/web': patch
'@dth/rom': patch
---

DTH Export no longer fails with a "statue export" when Daz Studio starts without a 3D viewport or its window is minimized. The export restores the window and, if Daz has no window layout at all, loads its default one. If there is still no viewport, it stops before touching the previous export and says what to do. Run Tools > Refresh assets to update existing scripts.
