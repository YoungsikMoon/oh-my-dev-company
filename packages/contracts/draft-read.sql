-- The same query serves both runtimes. Authenticate the complete address.
WITH target(project,slot,domain,board,post,parent) AS (VALUES(?,?,?,?,?,?))
SELECT json_object('revision',coalesce(d.revision,0),'text',d.text,'updatedAt',d.updatedAt,
 'requestKey',d.requestKey,'lastKey',d.lastKey,
 'replyIds',json(CASE WHEN t.post IS NOT NULL AND t.parent IS NULL
 THEN (SELECT json_group_array(parentId) FROM (SELECT parentId FROM owner_drafts WHERE projectId=t.project AND postId=t.post AND parentId IS NOT NULL AND text<>'' ORDER BY updatedAt DESC LIMIT 80)) ELSE '[]' END))
FROM target t
JOIN projects p ON p.id=t.project AND p.archived=0
LEFT JOIN owner_drafts d ON d.projectId=t.project AND d.slot=t.slot
WHERE
 (t.domain IS NULL OR EXISTS(SELECT 1 FROM domains WHERE id=t.domain AND projectId=t.project AND archived=0))
 AND (t.board IS NULL OR EXISTS(SELECT 1 FROM boards WHERE id=t.board AND projectId=t.project AND domainId=t.domain AND active=1 AND archived=0))
 AND (t.post IS NULL OR EXISTS(SELECT 1 FROM posts h
  JOIN boards b ON b.id=h.boardId AND b.projectId=h.projectId
  JOIN domains g ON g.id=b.domainId AND g.projectId=b.projectId
  WHERE h.id=t.post AND h.projectId=t.project AND b.active=1 AND b.archived=0 AND g.archived=0))
 AND (t.parent IS NULL OR EXISTS(SELECT 1 FROM comments WHERE id=t.parent AND postId=t.post));
