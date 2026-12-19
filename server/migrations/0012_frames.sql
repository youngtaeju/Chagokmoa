-- 액자 기기. 사용자 세션과 분리된 자격(토큰 해시)과 액자별 표시 설정.

CREATE TYPE frame_scope AS ENUM ('all', 'babies', 'album');

-- approved_at 이 NULL 이면 연결 대기(pairing_code 유효).
CREATE TABLE frames (
  id                 uuid PRIMARY KEY,
  token_hash         bytea NOT NULL UNIQUE,
  pairing_code       text UNIQUE,
  pairing_expires_at timestamptz,
  approved_at        timestamptz,
  approved_by        uuid REFERENCES users(id) ON DELETE SET NULL,
  name               text CHECK (char_length(name) BETWEEN 1 AND 50),
  scope              frame_scope NOT NULL DEFAULT 'all',
  -- 앨범 삭제 시 NULL. scope 는 'album' 유지라 0장(전체로 넓어지지 않음).
  album_id           uuid REFERENCES albums(id) ON DELETE SET NULL,
  interval_seconds   integer NOT NULL DEFAULT 30 CHECK (interval_seconds IN (10, 30, 60, 300)),
  night_enabled      boolean NOT NULL DEFAULT true,
  night_start        time NOT NULL DEFAULT '22:00',
  night_end          time NOT NULL DEFAULT '07:00',
  show_info          boolean NOT NULL DEFAULT true,
  created_at         timestamptz NOT NULL DEFAULT now(),
  last_seen_at       timestamptz NOT NULL DEFAULT now(),
  CHECK ((approved_at IS NULL) = (pairing_code IS NOT NULL)),
  CHECK ((pairing_code IS NULL) = (pairing_expires_at IS NULL)),
  CHECK (approved_at IS NULL OR name IS NOT NULL)
);

CREATE TABLE frame_babies (
  frame_id uuid NOT NULL REFERENCES frames(id) ON DELETE CASCADE,
  baby_id  uuid NOT NULL REFERENCES babies(id) ON DELETE CASCADE,
  PRIMARY KEY (frame_id, baby_id)
);
