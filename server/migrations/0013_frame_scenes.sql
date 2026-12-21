-- 액자 장면 묶기와 바퀴, 여백 채우기 설정.

-- 사진 특징값(색 분포 160칸 u16 LE + pHash 8바이트). NULL 은 계산 전 또는 실패.
ALTER TABLE assets
  ADD COLUMN visual_sig bytea CHECK (visual_sig IS NULL OR octet_length(visual_sig) = 328),
  -- 장면 대표(묶음 안 최소 자산 ID). NULL 은 사진 자신이 장면.
  ADD COLUMN scene_id uuid;

CREATE INDEX assets_scene_id_idx ON assets (scene_id);

-- 액자별 바퀴 두 개(최근, 전체)의 순서 씨앗과 커서(마지막으로 가져간 위치).
ALTER TABLE frames
  ADD COLUMN blur_fill     boolean NOT NULL DEFAULT true,
  ADD COLUMN recent_seed   uuid,
  ADD COLUMN recent_cursor text,
  ADD COLUMN all_seed      uuid,
  ADD COLUMN all_cursor    text;
