-- Run only in the transaction creating a project, never at read or migration time.
-- Snapshot this registration's ceiling. No skills, local commands or file operations.
INSERT INTO ai_profiles(projectId,data)
SELECT p.id, json_object(
  'autonomyRoot', json_extract(p.folder,'$.path'),
  'project', json_object(
    'instructions','','allow',json_array(),'models',json_array(),'model','','effort','',
    'enabled',json('true'),'useGuides',json('false'),'sources',json_array(),
    'discoveryFolders',json_array('.'),'autonomy',json_extract(g.data,'$.system.autonomy')
  ),
  'members',json_object(),'inventory',NULL
)
FROM projects p JOIN ai_global g ON g.id=1
WHERE p.id=? AND length(json_extract(p.folder,'$.path'))>0
  AND json_type(g.data,'$.system.autonomy.enabled')='true'
  AND json_type(g.data,'$.system.autonomy.inherit')='true'
  AND json_type(g.data,'$.system.autonomy.discover')='true'
  AND json_type(g.data,'$.system.autonomy.share')='true'
  AND json_type(g.data,'$.system.autonomy.parallel') IN ('true','false')
  AND json_type(g.data,'$.system.autonomy.repair') IN ('true','false')
  AND json_type(g.data,'$.system.autonomy.review') IN ('true','false')
  AND json_type(g.data,'$.system.autonomy.commit') IN ('true','false')
  AND json_type(g.data,'$.system.autonomy.apply') IN ('true','false');
