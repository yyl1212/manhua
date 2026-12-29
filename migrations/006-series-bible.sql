-- 作品级设定集（Series Bible）：跨话共享角色、多套服装、场景参考图与常驻道具。
-- 仅新增表，不改动既有 ai_profiles 不可变快照与历史已生成作品。
CREATE TABLE IF NOT EXISTS series_assets (
  id uuid PRIMARY KEY,
  work_id uuid NOT NULL REFERENCES comic_works ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('character','outfit','scene','prop')),
  parent_id uuid REFERENCES series_assets(id) ON DELETE CASCADE,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  image text,
  sort_order integer NOT NULL DEFAULT 0,
  archived boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'outfit' AND parent_id IS NOT NULL) OR (kind <> 'outfit' AND parent_id IS NULL))
);
CREATE INDEX IF NOT EXISTS series_assets_work_kind
  ON series_assets(work_id, kind, sort_order, created_at)
  WHERE NOT archived;
CREATE INDEX IF NOT EXISTS series_assets_parent
  ON series_assets(parent_id)
  WHERE parent_id IS NOT NULL AND NOT archived;
