---
'@dth/web': patch
'@dth/rom': patch
---

DTH Export no longer reports a good export as failed because its meshes "barely moved" compared with exports made by an older version of the Daz scripts. It now compares only with exports since the last script update. Run ROM + Export once per character to start the new comparison.
