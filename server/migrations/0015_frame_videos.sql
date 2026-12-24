-- 액자 영상 재생. 액자용 짧은 영상과 액자별 영상 바퀴.

-- 액자용 짧은 영상 수(`derivatives/{id}/frame-{n}.mp4`, n 은 1부터). NULL 은 없음.
ALTER TABLE assets ADD COLUMN frame_clips smallint CHECK (frame_clips BETWEEN 1 AND 3);

ALTER TABLE frames
  ADD COLUMN show_videos  boolean NOT NULL DEFAULT false,
  -- 이 시각 뒤에 올라온 영상이 새 영상. 켤 때 설정, 새 영상을 보여 주면 전진.
  ADD COLUMN video_since  timestamptz,
  ADD COLUMN video_seed   uuid,
  ADD COLUMN video_cursor text;
