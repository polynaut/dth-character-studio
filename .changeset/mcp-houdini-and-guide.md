---
'@dth/web': minor
---

The MCP server gained three tools and tells an agent when to use it. `get_houdini_project_status` returns what the project card and the Utils drawer's General tab know about a character's Houdini projects, `repair_houdini_project` runs one of that tab's repairs (project settings, portable paths, fill network, rewire, refresh assets) as a dry run unless told to write, and `dth_guide` serves an overview for agents plus the user guide, by topic or by search. The server's instructions now name the topics it is for — DazToHue, Genesis characters, ROMs, PoseAsset CSVs, DTH Exports, Houdini projects — so a client that loads tools on demand brings it in for them.
