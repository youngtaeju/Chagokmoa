-- 액자용 짧은 영상 최대 길이 20초 -> 30초. 20초 기준으로 자른 영상만 다시 생성.
-- 비우면 서버 시작 때 등록. 길이를 모르는 영상 포함.
UPDATE assets SET frame_clips = NULL
WHERE frame_clips IS NOT NULL AND (duration_ms IS NULL OR duration_ms > 20000);
