---
'@dth/web': patch
'@dth/desktop': patch
---

Refresh assets never overwrites a backup any more: every project it saves gets a new dated copy in its `backup/` folder (the newest five are kept), so the Tools sweep no longer warns about backups at risk or asks to "let it" replace them. Undo this run still restores the copy.
