-- New projects start with an editable, private parent for the selected presets.
INSERT INTO domains(id,projectId,name,position,settings)
VALUES(?,?,'기본',0,
    '{"description":"","icon":"folder","color":"#4f46e5","instructions":"","paths":[],"tables":[],"relatedIds":[],"roles":[],"skills":[],"share":false}')
