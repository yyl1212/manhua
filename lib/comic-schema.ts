export const comicSchema = `
    CREATE TABLE IF NOT EXISTS comic_works (
      id uuid PRIMARY KEY,
      title text NOT NULL,
      mode text NOT NULL CHECK (mode IN ('single','serial')),
      topics text[] NOT NULL,
      last_number integer NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS comic_chapters (
      id uuid PRIMARY KEY,
      work_id uuid NOT NULL REFERENCES comic_works(id),
      number integer NOT NULL,
      title text NOT NULL,
      template text NOT NULL,
      story text NOT NULL,
      panels jsonb NOT NULL,
      revision integer NOT NULL DEFAULT 1,
      publication jsonb,
      visibility text NOT NULL DEFAULT 'private' CHECK (visibility IN ('private','unlisted','public')),
      updated_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE(work_id, number)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS comic_publication_id
      ON comic_chapters ((publication->>'publicationId'));
    CREATE TABLE IF NOT EXISTS publication_versions (
      id uuid PRIMARY KEY,
      chapter_id uuid NOT NULL REFERENCES comic_chapters ON DELETE CASCADE,
      publication_id uuid NOT NULL,
      version_number integer NOT NULL CHECK (version_number > 0),
      title text NOT NULL,
      snapshot jsonb,
      created_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (chapter_id, version_number)
    );
    CREATE INDEX IF NOT EXISTS publication_versions_chapter
      ON publication_versions(chapter_id, version_number DESC);
`
