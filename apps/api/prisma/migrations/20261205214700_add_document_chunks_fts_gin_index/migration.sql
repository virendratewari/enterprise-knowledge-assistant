-- Add GIN full-text index on document_chunks.content for PostgreSQL keyword & hybrid retrieval
CREATE INDEX IF NOT EXISTS "document_chunks_content_fts_gin_idx"
  ON "document_chunks"
  USING gin (to_tsvector('english', "content"));
