# ADR 0002: Hybrid Retrieval (GIN Full-Text + pgvector HNSW) & Weighted RRF

- **Status:** Accepted
- **Date:** 2026-12-06
- **Jira:** SCRUM-20

## Context

Dense vector retrieval (`pgvector` cosine similarity on `nomic-embed-text` 768-dim embeddings) excels at semantic paraphrases and conceptual questions, but frequently ranks exact error codes (`ERR_PGVECTOR_768_MISMATCH`), control identifiers (`SOC2-CTRL-42`), and rare identifiers lower than lexical matchers. Conversely, keyword search misses synonymous queries unless wording overlaps.

Additionally, HNSW approximate nearest-neighbor retrieval uses `hnsw.ef_search` (default `40` in `pgvector`) to trade query latency against recall under selective tenant and `document_permissions` filters.

## Decisions

1. **Expression GIN Index for Full-Text Search:** Create `document_chunks_content_fts_gin_idx` on `to_tsvector('english', "content")` instead of adding a `GENERATED ALWAYS AS` `tsvector` column. This keeps Prisma 7's `schema.prisma` free of schema drift while enabling native index-backed `websearch_to_tsquery('english', $query)` and `ts_rank_cd` scoring.
2. **Retrieval Modes (`semantic | keyword | hybrid`, default `hybrid`):** Expose `mode` on `POST /api/retrieval/search` (`@eka/shared` `RetrievalMode`).
   - `semantic`: embeds the query and searches pgvector with cosine distance.
   - `keyword`: executes PostgreSQL full-text search without an Ollama embedding call.
   - `hybrid`: executes vector and keyword queries concurrently against shared tenant + document authorization SQL filters (`AUTHORIZED_CHUNK_JOINS_AND_FILTERS`), fetching expanded candidate pools (`Math.max(topK * 3, 20)`) before fusion.
3. **Weighted Reciprocal Rank Fusion (RRF):** Combine semantic and keyword ranks in `fuseRetrievalResults` (`apps/api/src/modules/retrieval/hybridRanking.ts`) using:
   - `score(c) = vectorWeight / (rrfK + rank_vector(c)) + keywordWeight / (rrfK + rank_keyword(c))`
   - Default configuration (`RETRIEVAL_HYBRID_VECTOR_WEIGHT=0.7`, `RETRIEVAL_HYBRID_KEYWORD_WEIGHT=0.3`, `RETRIEVAL_RRF_K=60`) preserves semantic ranking for conceptual queries while promoting exact keyword matches and chunks appearing in both lists (`matchedBy: ["vector", "keyword"]`).
4. **Configurable HNSW `hnsw.ef_search`:** Wrap `searchSimilarChunks` vector queries in a transaction with `SET LOCAL hnsw.ef_search = <n>` (`RETRIEVAL_HNSW_EF_SEARCH=64` by default) to improve filtered ANN recall while keeping latency low for interactive queries.

## Consequences

- Exact identifiers and error codes rank at the top in `keyword` and `hybrid` modes while conceptual queries retain strong semantic recall.
- Tenant (`organization_id`) and RBAC/ACL (`is_restricted`, uploader, `document_permissions` user and role grants) constraints remain enforced inside parameterized SQL in both vector and full-text legs before fusion.
- HNSW recall vs. latency can be tuned per deployment via `RETRIEVAL_HNSW_EF_SEARCH` without database migrations.
