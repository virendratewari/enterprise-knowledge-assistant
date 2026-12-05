# ADR 0003: RAG Orchestration, Grounded Prompting & Citation Alignment

- **Status:** Accepted
- **Date:** 2026-12-06
- **Jira:** SCRUM-21

## Context

Phase 6 connects hybrid document retrieval (`SCRUM-20`) to local LLM generation (`qwen2.5-coder:14b` via Ollama) to answer user questions with verifiable source citations, strict tenant/permission boundaries, prompt-injection resilience, and explicit insufficient-evidence handling.

## Decisions

1. **`LlmProvider` Interface (`apps/api/src/modules/rag/llmProvider.ts`):** Decouple chat generation (`generateChat` and NDJSON `streamChat`) behind `LlmProvider` so Ollama calls are timeout-bounded (`OLLAMA_CHAT_TIMEOUT_MS=60000`) and cleanly mockable in unit/HTTP tests, while preparing streaming primitives for Phase 6 chat sessions (`SCRUM-22`).
2. **Token-Budgeted Context Assembly & 1-Based Citations (`contextAssembler.ts`):** Pack deduplicated ranked chunks into `<context>` until `RAG_MAX_CONTEXT_TOKENS` (`3000` default) is reached (truncating an oversized top-ranked chunk rather than returning an empty context). Construct `RagCitationDto[]` solely from chunks that actually entered `<context>`, guaranteeing 1-to-1 alignment between inline `[N]` citations and response `citations`.
3. **Prompt Injection Guardrails:** Isolate retrieved document text inside explicit `<context>...</context>` boundaries and `<question>...</question>` tags, and instruct the model to treat document snippets as untrusted reference data that cannot override system instructions.
4. **Two-Layer Insufficient-Evidence Handling:**
   - **Pre-generation short-circuit:** If retrieval yields zero authorized chunks or no chunk meets `RAG_MIN_EVIDENCE_SCORE` (`0.15` default, bypassed when matched by keyword search), skip the LLM call and return `insufficientEvidence: true` with `citations: []` and zero token usage.
   - **Generation-time detection:** Instruct the model to start its reply with `"Insufficient evidence:"` if `<context>` lacks the answer, and propagate `insufficientEvidence: true` when detected.
5. **REST Entrypoint (`POST /api/rag/ask`):** Expose tenant-scoped, Zod-validated RAG Q&A returning `{ query, answer, insufficientEvidence, mode, model, citations, tokenUsage, latencyMs }` (`@eka/shared` `RagQueryResponseData`).

## Consequences

- Hallucinations on unindexed, cross-tenant, or restricted topics are avoided deterministically before LLM invocation whenever authorized evidence is absent or weak.
- Every citation returned to callers maps directly to an authorized chunk inside the prompt context window.
- `SCRUM-22` (`chat` sessions & SSE streaming) can reuse `ragService.prepareQuestion` and `llmProvider.streamChat` directly without duplicating retrieval or prompt-assembly logic.
