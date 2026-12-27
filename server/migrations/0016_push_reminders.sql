-- 푸시 전용 종류(추억, 기념일) 끔 설정.
ALTER TABLE push_mutes DROP CONSTRAINT push_mutes_kind_check;
ALTER TABLE push_mutes ADD CONSTRAINT push_mutes_kind_check
  CHECK (kind IN ('upload', 'comment', 'mention', 'story', 'milestone', 'backup',
    'memory', 'anniversary'));
