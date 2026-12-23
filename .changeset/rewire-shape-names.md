---
'@dth/web': minor
---

Houdini Utils → Rewire to this character now also translates shape names. Older Daz exports named shapes after their label (`WorkerUniformOverall.Shape`), current ones after the Daz asset (`Overall_9751.Shape`), so a network built on an old export kept predelete lists and shape groups that matched nothing. The names are mapped through the asset label both exports carry; for a project whose imports were already repointed by hand, the dialog takes the older `.dth` as the source of the old names.
