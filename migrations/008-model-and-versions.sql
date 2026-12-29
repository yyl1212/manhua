-- Phase C：保留发布版本快照以支持回滚，并在 Worker 心跳中记录各生图模型可用性。
ALTER TABLE publication_versions
  ADD COLUMN IF NOT EXISTS snapshot jsonb;

ALTER TABLE ai_worker
  ADD COLUMN IF NOT EXISTS available_models jsonb;
