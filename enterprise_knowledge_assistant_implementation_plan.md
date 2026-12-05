# Enterprise Knowledge Assistant

## Production-Grade RAG Implementation Plan

**Project stack:** React.js + TypeScript · Node.js + Express ·
PostgreSQL + pgvector · Prisma ORM · Ollama\
**AI models:** Qwen 2.5 Coder 14B for generation and Nomic Embed Text
for embeddings\
**Development approach:** Local-first, incremental, test-driven,
production-oriented

------------------------------------------------------------------------

## 1. Project vision

Build an enterprise knowledge assistant that allows authenticated users
to upload company documents, ask questions in natural language, and
receive grounded answers with references to the source documents.

The application will use:

-   **React.js + TypeScript** for the frontend.
-   **Node.js + Express.js + TypeScript** for the backend.
-   **PostgreSQL** for relational data.
-   **pgvector** for embedding storage and similarity search.
-   **Prisma ORM** for relational data access and migrations, with raw
    SQL where needed for pgvector-specific operations.
-   **Ollama** for local embedding generation and LLM inference.
-   **Docker Compose** for local infrastructure and repeatable
    deployment.

Python is not required for the core application. We can add a Python
service later only if a specific document-processing or ML requirement
justifies it.

## 2. Goals and success criteria

### Functional goals

1.  Users can register and sign in.
2.  Users can upload PDF, DOCX, and TXT files.
3.  The backend extracts and normalizes document text.
4.  Documents are split into chunks with useful metadata.
5.  Ollama generates embeddings for each chunk.
6.  PostgreSQL stores document metadata, chunks, and vectors.
7.  Users can ask questions about documents they are authorized to
    access.
8.  The retrieval pipeline finds relevant chunks and supplies them to
    the LLM.
9.  Answers include source references.
10. Users can view conversation history and manage their documents.

### Engineering goals

-   Clear module boundaries and maintainable TypeScript.
-   Validated API inputs and predictable error handling.
-   Authorization enforced during retrieval, not only in the UI.
-   Automated tests for core services and API routes.
-   Observable ingestion and chat workflows.
-   Repeatable local setup through Docker Compose.
-   Documentation of important architecture decisions.

### Initial non-goals

To keep the first release achievable, defer these until the core RAG
workflow is reliable:

-   Distributed microservices.
-   Kubernetes.
-   Multi-region deployment.
-   Complex agent workflows.
-   Fine-tuning custom foundation models.
-   Advanced multimodal ingestion.
-   Dedicated vector database infrastructure.

------------------------------------------------------------------------

## 3. Technology stack

  -----------------------------------------------------------------------
  Layer                   Technology              Responsibility
  ----------------------- ----------------------- -----------------------
  Frontend                React + TypeScript      Chat, upload, document
                                                  management

  UI styling              Tailwind CSS            Responsive user
                                                  interface

  Backend                 Node.js + Express +     REST API and
                          TypeScript              application services

  API validation          Zod                     Validate request and
                                                  response data

  Relational database     PostgreSQL              Users, organizations,
                                                  documents, chats

  Vector extension        pgvector                Embedding storage and
                                                  similarity search

  ORM                     Prisma                  Schema, migrations,
                                                  relational queries

  Vector queries          Prisma raw SQL /        pgvector operators and
                          parameterized SQL       index-specific queries

  Embeddings              Ollama +                Convert text into
                          `nomic-embed-text`      vectors

  LLM                     Ollama +                Generate grounded
                          `qwen2.5-coder:14b`     answers

  File parsing            PDF/DOCX/TXT parsers    Extract document text

  Authentication          JWT-based               User identity and API
                          authentication          access

  Testing                 Vitest or Jest +        Unit and API tests
                          Supertest               

  Infrastructure          Docker Compose          Local services and
                                                  repeatable setup

  Version control         Git                     Source history and
                                                  collaboration
  -----------------------------------------------------------------------

**Model compatibility note:** The vector column dimension must match the
actual output dimension of the selected embedding model. Verify the
model's embedding dimension before creating the final vector column and
index. Do not assume it is 768 without checking.

------------------------------------------------------------------------

## 4. High-level architecture

``` text
                 ┌──────────────────────────┐
                 │       React Web App      │
                 │  Chat · Upload · Library │
                 └────────────┬─────────────┘
                              │ HTTPS / REST / SSE
                 ┌────────────▼─────────────┐
                 │       Node.js API        │
                 │       Express.js         │
                 ├──────────────────────────┤
                 │ Auth & Authorization     │
                 │ Document Management      │
                 │ Ingestion Orchestration  │
                 │ Embedding Service        │
                 │ Retrieval Service        │
                 │ RAG Orchestration        │
                 │ Chat & Conversation      │
                 └───────┬───────────┬──────┘
                         │           │
             ┌───────────▼────┐  ┌───▼────────────────┐
             │  PostgreSQL    │  │      Ollama        │
             │                │  │                    │
             │ Relational data│  │ Nomic embeddings   │
             │ Document chunks│  │ Qwen 2.5 Coder 14B │
             │ pgvector       │  │                    │
             └────────────────┘  └────────────────────┘
```

### Core data flows

**Document ingestion**

1.  React uploads a document to the API.
2.  The API validates file type, size, and user permissions.
3.  The document is stored in the configured file storage.
4.  A document and ingestion-job record are created.
5.  A processing service extracts and normalizes text.
6.  The text is split into chunks.
7.  Ollama generates an embedding for each chunk.
8.  Chunks, metadata, and embeddings are stored in PostgreSQL.
9.  The document status changes to `READY`, or to `FAILED` with a useful
    error state.

**Question answering**

1.  React submits a question for a chat session.
2.  The API authenticates the user and checks organization membership.
3.  The query is embedded using the same embedding model used for
    document chunks.
4.  Retrieval searches only chunks the user is authorized to access.
5.  The system selects and orders relevant chunks.
6.  The backend builds a prompt containing the question and retrieved
    context.
7.  Ollama generates an answer.
8.  The API returns the answer and source references, optionally
    streaming tokens.
9.  The user question and assistant response are saved in chat history.

------------------------------------------------------------------------

## 5. Repository structure

Use a monorepo for the first version.

``` text
enterprise-knowledge-assistant/
├── apps/
│   ├── api/
│   │   ├── src/
│   │   │   ├── config/
│   │   │   ├── middleware/
│   │   │   ├── modules/
│   │   │   │   ├── auth/
│   │   │   │   ├── users/
│   │   │   │   ├── organizations/
│   │   │   │   ├── documents/
│   │   │   │   ├── ingestion/
│   │   │   │   ├── embeddings/
│   │   │   │   ├── retrieval/
│   │   │   │   ├── rag/
│   │   │   │   └── chat/
│   │   │   ├── infrastructure/
│   │   │   ├── shared/
│   │   │   └── server.ts
│   │   ├── prisma/
│   │   │   ├── schema.prisma
│   │   │   └── migrations/
│   │   └── tests/
│   └── web/
│       └── src/
│           ├── app/
│           ├── components/
│           ├── features/
│           ├── hooks/
│           ├── services/
│           └── types/
├── packages/
│   └── shared/
├── infra/
│   ├── docker/
│   └── scripts/
├── docs/
│   ├── architecture/
│   ├── api/
│   └── decisions/
├── docker-compose.yml
├── package.json
├── tsconfig.base.json
└── README.md
```

Keep business logic in services rather than putting it directly in
Express route handlers. Keep database access behind repositories or
clearly defined data-access modules. Avoid creating abstractions before
there is a real need for them.

------------------------------------------------------------------------

## 6. Database design

Initial tables:

  Table                    Purpose
  ------------------------ --------------------------------------------------
  `users`                  User accounts and profile information
  `organizations`          Tenant or company boundaries
  `memberships`            User-to-organization membership
  `roles`                  Role definitions
  `membership_roles`       Role assignments
  `documents`              Uploaded document metadata and processing status
  `document_chunks`        Extracted chunks, metadata, and embeddings
  `document_permissions`   Optional document-level access rules
  `ingestion_jobs`         Processing status, attempts, and errors
  `chat_sessions`          Conversation sessions
  `chat_messages`          User and assistant messages
  `audit_logs`             Security-sensitive activity records

### Example conceptual document-chunk record

``` text
document_chunks
---------------
id
document_id
organization_id
chunk_index
content
token_count
embedding
metadata
created_at
```

The `embedding` field is a pgvector vector column. Its dimension must
match the embedding model.

### Database design principles

-   Every tenant-owned record must have an organization boundary.
-   Add indexes to common foreign keys and filtering columns.
-   Use database constraints to protect data integrity.
-   Store document processing status explicitly.
-   Keep the original file separate from extracted chunk text.
-   Use parameterized SQL for vector queries.
-   Enforce organization and document permissions inside retrieval
    queries.
-   Plan deletion so a document's chunks, embeddings, and stored file
    are removed consistently.

### Prisma and pgvector

Prisma will handle ordinary relational operations and schema management.
pgvector-specific search may use parameterized raw SQL through Prisma's
raw-query APIs. The pgvector extension and vector column may require a
custom SQL migration depending on the Prisma version and feature support
in use.

Do not interpolate user-controlled values into raw SQL. Use bound
parameters.

------------------------------------------------------------------------

## 7. REST API plan

  -----------------------------------------------------------------------------
  Method                  Endpoint                      Purpose
  ----------------------- ----------------------------- -----------------------
  POST                    `/api/auth/register`          Register an account

  POST                    `/api/auth/login`             Authenticate

  POST                    `/api/auth/refresh`           Refresh credentials, if
                                                        refresh tokens are used

  GET                     `/api/users/me`               Current user profile

  POST                    `/api/documents/upload`       Upload a document

  GET                     `/api/documents`              List accessible
                                                        documents

  GET                     `/api/documents/:id`          Get document details

  DELETE                  `/api/documents/:id`          Delete a document

  GET                     `/api/documents/:id/status`   Check ingestion status

  POST                    `/api/chat/sessions`          Create a chat session

  GET                     `/api/chat/sessions`          List chat sessions

  POST                    `/api/chat/:id/messages`      Submit a question

  GET                     `/api/chat/:id/messages`      Retrieve conversation
                                                        history

  GET                     `/api/health`                 Application health

  GET                     `/api/ready`                  Dependency readiness
  -----------------------------------------------------------------------------

Add request validation, authentication, authorization, rate limiting,
and consistent error responses. Use Server-Sent Events (SSE) for
streamed responses after the non-streaming chat flow is working.

------------------------------------------------------------------------

## 8. Ten-phase implementation roadmap

### Phase 1 --- Project foundation

**Work** - Create the Git repository and monorepo structure. - Configure
Node.js, TypeScript, and package scripts. - Create the Express API
application. - Create the React application. - Configure environment
variables and validation. - Add Docker Compose for PostgreSQL with
pgvector and supporting services. - Verify connectivity to PostgreSQL
and Ollama. - Add health and readiness endpoints.

**Deliverable:** Frontend and backend run locally, and the API can
connect to PostgreSQL and Ollama.

**Acceptance criteria** - A developer can follow the README to start the
project. - API health endpoint works. - Database connection is
verified. - Secrets are not committed to Git.

### Phase 2 --- Database architecture

**Work** - Design the relational schema. - Configure Prisma. - Enable
the pgvector extension. - Create migrations. - Implement database access
modules. - Verify embedding dimension and vector column type. - Add
appropriate indexes and seed development data.

**Deliverable:** PostgreSQL supports both application data and vector
storage.

**Acceptance criteria** - Migrations run from a clean database. -
Relational CRUD operations work. - A sample vector can be inserted and
queried. - Vector similarity ordering returns expected results.

### Phase 3 --- Document ingestion pipeline

**Work** - Implement secure file upload. - Validate file type and
size. - Store original files. - Extract text from PDF, DOCX, and TXT. -
Normalize extracted text. - Implement chunking with configurable size
and overlap. - Store chunk text and metadata. - Track ingestion status
and failures.

**Deliverable:** Uploaded documents become structured, searchable text
chunks.

**Acceptance criteria** - Supported files can be uploaded and parsed. -
Empty or invalid documents fail gracefully. - Chunk boundaries and
metadata are stored. - Repeated ingestion does not silently create
duplicate records.

### Phase 4 --- Embedding generation

**Work** - Integrate with Ollama's embedding API. - Verify the selected
model and output dimension. - Generate embeddings for chunks. - Process
chunks in controlled batches. - Add timeouts, retries, and error
handling. - Store embeddings in pgvector. - Add a small embedding
integration test.

**Deliverable:** Document chunks have persisted embeddings.

**Acceptance criteria** - Embedding dimensions are consistent. - Failed
embedding requests are visible and recoverable. - The application does
not lose track of partially processed documents. - Query embeddings use
the same model and compatible preprocessing.

### Phase 5 --- Semantic and hybrid retrieval

**Work** - Implement query embedding. - Implement cosine-distance
search. - Add organization and permission filters. - Add configurable
top-K retrieval. - Evaluate HNSW indexing. - Add PostgreSQL full-text
search. - Combine keyword and vector retrieval. - Measure retrieval
relevance with a small test dataset.

**Deliverable:** A question can retrieve relevant, authorized document
chunks.

**Acceptance criteria** - Relevant test queries retrieve expected
chunks. - Unauthorized documents never appear in results. - Retrieval
returns source metadata. - Search behavior is measurable and
configurable.

### Phase 6 --- RAG orchestration

**Work** - Build context assembly. - Define system and user prompt
templates. - Add context and token-budget limits. - Integrate Qwen
through Ollama. - Require answers to be grounded in supplied context. -
Return source references. - Handle insufficient-context questions. -
Save user questions and assistant answers.

**Deliverable:** A working RAG question-answering API.

**Acceptance criteria** - Answers use retrieved evidence. - Sources map
back to documents and chunks. - The system can state when evidence is
insufficient. - Errors and timeouts do not corrupt conversation history.

### Phase 7 --- React frontend

**Work** - Build authentication screens. - Build document library and
upload flow. - Display ingestion progress and errors. - Build chat
sessions and message history. - Display answers and source references. -
Add loading, empty, and error states. - Add SSE streaming after the
basic chat flow is stable.

**Deliverable:** A complete user-facing knowledge assistant.

**Acceptance criteria** - Users can upload and manage documents. - Users
can ask questions and see answers. - Source references are
understandable and navigable. - UI state handles failed and in-progress
requests.

### Phase 8 --- Enterprise security

**Work** - Implement password hashing and secure authentication. -
Implement organization membership and RBAC. - Enforce document-level
permissions. - Apply tenant filters to every relevant data-access
path. - Validate inputs and restrict upload types and sizes. - Add rate
limits and security headers. - Add audit events for sensitive
operations. - Review prompt injection risks in retrieved document
content.

**Deliverable:** Secure multi-user knowledge assistant.

**Acceptance criteria** - Cross-tenant access tests fail safely. - Users
cannot retrieve unauthorized chunks. - API endpoints enforce permissions
server-side. - Sensitive data is not exposed in logs or error responses.

### Phase 9 --- Performance and evaluation

**Work** - Move long ingestion tasks to a background worker or queue. -
Add controlled concurrency and backpressure. - Tune database indexes and
queries. - Add caching only where it is safe and useful. - Evaluate
chunk size and overlap. - Add reranking if retrieval tests show a
need. - Track latency, failures, and token usage. - Build a repeatable
RAG evaluation dataset.

**Deliverable:** Measured, observable, and optimized RAG pipeline.

**Acceptance criteria** - Ingestion can recover from transient
failures. - Retrieval and generation latency are measured separately. -
Evaluation results can be compared between changes. - Performance
improvements are supported by measurements.

### Phase 10 --- Production readiness and deployment

**Work** - Finalize Docker images and Compose configuration. - Separate
development and production configuration. - Add structured logs and
health checks. - Document database backups and restore procedures. - Add
CI checks and automated tests. - Document deployment and upgrade
procedures. - Complete architecture and API documentation. - Prepare a
demo dataset and project walkthrough.

**Deliverable:** A reproducible, deployable portfolio application.

**Acceptance criteria** - A clean environment can be deployed using
documented steps. - Database backup and restore are documented and
tested. - Automated checks run before changes are merged. - Known
limitations and operational requirements are documented.

------------------------------------------------------------------------

## 9. RAG concepts to master during implementation

  -----------------------------------------------------------------------
  Concept                             Practical learning objective
  ----------------------------------- -----------------------------------
  Tokenization                        Understand model token limits and
                                      token budgets

  Chunking                            Compare fixed-size, recursive, and
                                      semantic chunking

  Embeddings                          Understand vector representations
                                      and model dimensions

  Similarity                          Understand cosine similarity,
                                      cosine distance, and inner product

  ANN search                          Understand HNSW and approximate
                                      nearest-neighbor trade-offs

  Hybrid search                       Combine full-text and vector
                                      retrieval

  Reranking                           Improve the ordering of retrieved
                                      passages

  Prompt construction                 Ground answers in retrieved
                                      evidence

  Hallucination control               Handle missing or conflicting
                                      evidence

  Evaluation                          Measure Recall@K, Precision@K, MRR,
                                      and answer faithfulness

  Streaming                           Deliver generated responses
                                      progressively

  Scalability                         Use queues, batching, concurrency
                                      limits, and caching
  -----------------------------------------------------------------------

------------------------------------------------------------------------

## 10. Testing strategy

### Unit tests

-   Text normalization.
-   Chunk creation and overlap.
-   Metadata construction.
-   Prompt construction.
-   Permission decision logic.
-   Error mapping and retry policies.

### Integration tests

-   PostgreSQL repositories.
-   pgvector insertion and similarity search.
-   Ollama embedding integration.
-   Document parsing.
-   Ingestion state transitions.
-   Retrieval authorization filters.

### API tests

-   Authentication and authorization.
-   Document upload and deletion.
-   Chat session creation.
-   Question submission.
-   Error and timeout handling.

### Security tests

-   Cross-organization access attempts.
-   Unauthorized document retrieval.
-   Malformed uploads.
-   SQL injection resistance.
-   Prompt injection scenarios.
-   Rate limiting and sensitive-data exposure.

### RAG quality tests

Create a small set of documents and questions with known expected
sources. Measure whether the correct evidence is retrieved before
evaluating whether the generated answer is accurate.

------------------------------------------------------------------------

## 11. Estimated schedule

Assumption: approximately 2--3 focused hours per working day.

  Milestone                                       Estimate
  ------------------------------ -------------------------
  Foundation and database                        3--4 days
  Document ingestion                             3--4 days
  Embeddings and vector search                   3--4 days
  RAG engine                                     4--5 days
  React frontend                                 4--5 days
  Security and testing                           4--5 days
  Optimization and deployment                    3--5 days
  **Total**                        **24--32 working days**

These are planning estimates, not fixed deadlines. Complex document
parsing, security reviews, and debugging local model performance may
extend the schedule.

------------------------------------------------------------------------

## 12. Development working agreement

For every implementation task, follow this sequence:

1.  **Concept:** Explain what we are building and why.
2.  **Architecture:** Explain components, dependencies, and data flow.
3.  **Implementation:** Write production-oriented TypeScript code.
4.  **Code review:** Examine design choices, edge cases, and failure
    modes.
5.  **Testing:** Add and run relevant tests.
6.  **Interview preparation:** Explain how to discuss the implementation
    in a senior engineering interview.
7.  **Documentation:** Update the README, API docs, or architecture
    decisions as appropriate.

Maintain: - Architecture Decision Records (ADRs). - Database ER
diagrams. - API documentation. - A phase-wise task checklist. - A list
of known issues and technical debt. - Setup and deployment instructions.

## 13. Initial architecture decisions

  Decision            Selected option
  ------------------- -----------------------------------
  Backend language    TypeScript
  Frontend            React + TypeScript
  Backend framework   Express.js
  Database            PostgreSQL
  Vector extension    pgvector
  ORM                 Prisma ORM
  Embedding model     Ollama `nomic-embed-text`
  Generation model    Ollama `qwen2.5-coder:14b`
  AI execution        Local-first
  API style           REST initially, SSE for streaming
  Deployment          Docker Compose initially

### Important implementation notes

-   Confirm the installed Ollama model names and API behavior before
    integration.
-   Verify the actual embedding dimension returned by the selected
    embedding model.
-   Keep the embedding model consistent between document and query
    embeddings.
-   Use parameterized SQL for pgvector queries.
-   Keep authorization inside retrieval and data-access operations.
-   Treat uploaded documents as untrusted input.
-   Keep the LLM and embedding provider behind interfaces so providers
    can be replaced later.
-   Do not introduce a separate vector database unless measurements
    demonstrate a need.

------------------------------------------------------------------------

## 14. Phase 1 starting checklist

The first implementation session should complete these tasks:

-   [ ] Create `enterprise-knowledge-assistant` Git repository.
-   [ ] Create the monorepo directory structure.
-   [ ] Initialize the Node.js and TypeScript workspace.
-   [ ] Create the Express API application.
-   [ ] Create the React application.
-   [ ] Configure linting and formatting.
-   [ ] Create Docker Compose with PostgreSQL and pgvector.
-   [ ] Configure environment variables safely.
-   [ ] Verify PostgreSQL connectivity.
-   [ ] Verify Ollama connectivity and installed models.
-   [ ] Implement `/api/health` and `/api/ready`.
-   [ ] Document local setup in the README.

**Phase 1 exit condition:** A developer can clone the repository, follow
the setup guide, start the frontend and backend, connect to PostgreSQL,
and verify Ollama availability.

------------------------------------------------------------------------

## Final project principle

**Understand first. Implement second. Optimize third.**

The goal is not merely to connect an LLM to a vector database. The goal
is to engineer a secure, observable, testable, and maintainable
enterprise application---and be able to explain every major design
decision in a technical interview.
