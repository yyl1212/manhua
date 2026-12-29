-- 公开展示平台（Stage 4）增量迁移：默认全部为 private，不会将任何现有作品自动公开。
ALTER TABLE comic_chapters
  ADD COLUMN IF NOT EXISTS visibility text NOT NULL DEFAULT 'private'
  CHECK (visibility IN ('private','unlisted','public'));

CREATE TABLE IF NOT EXISTS publication_versions (
  id uuid PRIMARY KEY,
  chapter_id uuid NOT NULL REFERENCES comic_chapters ON DELETE CASCADE,
  publication_id uuid NOT NULL,
  version_number integer NOT NULL CHECK (version_number > 0),
  title text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (chapter_id, version_number)
);
CREATE INDEX IF NOT EXISTS publication_versions_chapter
  ON publication_versions(chapter_id, version_number DESC);
