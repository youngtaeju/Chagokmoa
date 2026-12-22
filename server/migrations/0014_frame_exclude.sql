-- 모든 액자에서 제외한 시각. NULL 이면 제외 안 함.
ALTER TABLE assets ADD COLUMN frame_excluded_at timestamptz;
CREATE INDEX assets_frame_excluded_idx ON assets (frame_excluded_at DESC, id DESC)
  WHERE frame_excluded_at IS NOT NULL;
-- 장면 묶기의 촬영 시각 범위 조회용. 휴지통 사진 포함.
CREATE INDEX assets_taken_at_idx ON assets (taken_at);
