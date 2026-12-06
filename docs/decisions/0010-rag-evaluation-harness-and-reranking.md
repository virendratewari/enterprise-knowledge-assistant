# ADR 0010: RAG Evaluation Harness, Retrieval Metrics, and Optional Lexical Reranking

## Status

Accepted (`SCRUM-29`)

## Context

To objectively measure retrieval quality, end-to-end latency, token costs, chunking configuration trade-offs, and reranking impact across `semantic`, `keyword`, and `hybrid` retrieval modes, the backend needed a repeatable dataset format and programmatic evaluation harness.

## Decisions

1. **Standardized IR & RAG Evaluation Engine (`ragEvaluation.ts`):**
   - Computes per-case and aggregate **Recall@K**, **Precision@K**, **MRR** (Reciprocal Rank), negative/insufficient-evidence accuracy, and **avg / p95** retrieval vs generation latency plus prompt/completion/total token metrics.
   - Includes `evaluateChunkingTradeoffs()` to measure chunk counts and token distributions across `(chunkSize, chunkOverlap)` sweeps before indexing changes.
2. **Optional Deterministic Lexical Reranker (`reranker.ts`):**
   - Adds `rerankRetrievedChunks()` blending normalized base vector/RRF scores with exact token and contiguous query bigram overlap when `"rerank": true` is passed to `/api/retrieval/search` or `/api/evaluation/run` (fetching a 3x candidate window before trimming to `topK`).
3. **Evaluation API & Repeatable Dataset Fixture (`evaluation.routes.ts`, `ragEvalDataset.ts`):**
   - Exposes `POST /api/evaluation/run` (authenticated and tenant-scoped via `resolveAuthContext`) so repeatable benchmarks execute against real PostgreSQL + `pgvector` + Ollama runtimes.

## Consequences

- Teams can run fast unit evaluations, live PostgreSQL + Ollama retrieval/RAG benchmarks, and A/B comparisons between semantic, hybrid RRF, and reranked retrieval with quantized latency and token metrics.
