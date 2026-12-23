---
'@dth/web': patch
---

DTH Export no longer reports "the Daz export did not land — the exported meshes barely moved" for an export whose exporter wrote no motion summary. The check was reading an older run's summary from the same log file.
