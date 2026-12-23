-- Read domain settings and report provenance identically in both servers.
-- A moved source, a newer round or an old review makes the memory advisory only.
SELECT d.projectId, json_set(d.settings,
    '$.id',d.id, '$.projectId',d.projectId, '$.name',d.name, '$.position',d.position,
    '$.archived', json(iif(d.archived,'true','false')),
    -- A scalar subquery may lose the JSON subtype in SQLite. Restore it
    -- explicitly so json_set embeds an array on both server builds.
    '$.memories',json((
        SELECT json_group_array(json_patch(
            json_object('id',m.id,'text',m.text,'updatedAt',m.updatedAt,
                'stale',json(iif(m.needsReview OR julianday(m.updatedAt) <= julianday('now','-90 days')
                    OR (m.runId IS NOT NULL AND (b.domainId IS NOT d.id OR EXISTS (
                        SELECT 1 FROM runs newer WHERE newer.postId=m.postId AND newer.round>r.round
                    ))),'true','false'))),
            json_object('postId',m.postId,'runId',m.runId,'title',p.title,
                'synthetic',json(iif(m.runId IS NOT NULL AND json_extract(r.settings,'$.live') IS NULL,'true','false')))
        ) ORDER BY m.updatedAt DESC,m.id)
        FROM domain_memories m
        LEFT JOIN runs r ON r.id=m.runId
        LEFT JOIN posts p ON p.id=m.postId AND p.projectId=d.projectId
        LEFT JOIN boards b ON b.id=p.boardId
        WHERE m.domainId=d.id AND (m.postId IS NULL OR p.id IS NOT NULL)
    ))
) AS domain
FROM domains d WHERE d.projectId=coalesce(?,d.projectId) AND d.id=coalesce(?,d.id)
ORDER BY d.projectId,d.position
