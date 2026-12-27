-- 任务与已批准的草稿分开保存。一次运行的租约只属于当次领取的代次。
CREATE TABLE IF NOT EXISTS ai_jobs (
  id uuid PRIMARY KEY,
  chapter_id uuid NOT NULL REFERENCES comic_chapters(id),
  kind text NOT NULL CHECK (kind IN ('storyboard','character','panel')),
  target text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued','running','canceling','ready','failed','interrupted','canceled')),
  snapshot jsonb NOT NULL,
  digest text NOT NULL,
  error text,
  generation integer NOT NULL DEFAULT 0,
  lease_until timestamptz,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE UNIQUE INDEX IF NOT EXISTS ai_jobs_active
  ON ai_jobs(chapter_id,kind,target,digest) WHERE status IN ('queued','running');
CREATE INDEX IF NOT EXISTS ai_jobs_next
  ON ai_jobs(created_at,id) WHERE status='queued';
CREATE INDEX IF NOT EXISTS ai_jobs_chapter
  ON ai_jobs(chapter_id,created_at DESC);

CREATE TABLE IF NOT EXISTS ai_results (
  id uuid PRIMARY KEY,
  job_id uuid NOT NULL UNIQUE REFERENCES ai_jobs(id),
  proposal jsonb,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
-- 兼容前期已生成的候选。新图在交付时记录重编码后 JPEG 的摘要。
ALTER TABLE ai_results ADD COLUMN IF NOT EXISTS image_sha256 text
  CHECK (image_sha256 ~ '^[0-9a-f]{64}$');

-- 只有取得当前数据库会话锁的 Worker 能更新这里。异常中断后不自动恢复派发。
CREATE TABLE IF NOT EXISTS ai_worker (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  heartbeat_at timestamptz,
  paused boolean NOT NULL DEFAULT false,
  storyboard text,
  image text
);
INSERT INTO ai_worker(singleton) VALUES (true) ON CONFLICT DO NOTHING;
