-- 只加表。设定快照不可变，本话只保存一个版本指针。
CREATE TABLE IF NOT EXISTS ai_profiles (
  id uuid PRIMARY KEY,
  work_id uuid NOT NULL REFERENCES comic_works,
  chapter_id uuid NOT NULL REFERENCES comic_chapters,
  content jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ai_profile_history ON ai_profiles(work_id,created_at DESC);
CREATE TABLE IF NOT EXISTS ai_chapter_settings (
  chapter_id uuid PRIMARY KEY REFERENCES comic_chapters,
  profile_id uuid NOT NULL REFERENCES ai_profiles,
  previous text NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS ai_panel_specs (
  instance uuid PRIMARY KEY,
  chapter_id uuid NOT NULL REFERENCES comic_chapters,
  panel_id text NOT NULL,
  spec jsonb NOT NULL,
  retired boolean NOT NULL DEFAULT false
);
CREATE UNIQUE INDEX IF NOT EXISTS ai_active_panel ON ai_panel_specs(chapter_id,panel_id) WHERE NOT retired;
