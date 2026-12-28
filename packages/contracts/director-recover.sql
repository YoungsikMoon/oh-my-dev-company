-- Only the process owning this office may recover abandoned calls at startup.
UPDATE director_messages SET state='failed',preview='',
    error='앱이 종료되어 답변을 확인할 수 없습니다. 메시지를 확인하고 다시 시도해 주세요.',
    updatedAt=strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE state IN ('reading','writing');
