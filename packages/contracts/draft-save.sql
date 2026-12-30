INSERT INTO owner_drafts(projectId,slot,domainId,boardId,postId,parentId,text,revision,updatedAt,lastKey,requestKey)
VALUES(?,?,?,?,?,?,?,1,strftime('%Y-%m-%dT%H:%M:%fZ','now'),?,?)
ON CONFLICT(projectId,slot) DO UPDATE SET text=excluded.text,revision=owner_drafts.revision+1,
 updatedAt=excluded.updatedAt,lastKey=excluded.lastKey,requestKey=excluded.requestKey;
