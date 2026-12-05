import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import {
  DEFAULT_EMBEDDING_DIMENSION,
  formatPgVectorLiteral,
} from "../../infrastructure/db/vector.js";

export interface UpsertChunkEmbeddingInput {
  id?: string;
  documentId: string;
  organizationId: string;
  chunkIndex: number;
  content: string;
  tokenCount: number;
  embedding: readonly number[];
  metadata?: Record<string, unknown>;
}

export interface SearchSimilarChunksInput {
  organizationId: string;
  userId: string;
  queryEmbedding: readonly number[];
  topK: number;
  minSimilarity?: number;
  documentIds?: readonly string[] | undefined;
  hnswEfSearch?: number | undefined;
}

export interface SearchKeywordChunksInput {
  organizationId: string;
  userId: string;
  queryText: string;
  topK: number;
  documentIds?: readonly string[] | undefined;
}

export interface RetrievedChunkRow {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  documentOriginalName: string;
  chunkIndex: number;
  content: string;
  tokenCount: number;
  metadata: Record<string, unknown>;
  similarity: number;
}

export interface KeywordChunkRow {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  documentOriginalName: string;
  chunkIndex: number;
  content: string;
  tokenCount: number;
  metadata: Record<string, unknown>;
  keywordScore: number;
}

export interface UnembeddedChunkRow {
  id: string;
  chunkIndex: number;
  content: string;
}

export interface ChunkEmbeddingUpdate {
  chunkId: string;
  organizationId: string;
  embedding: readonly number[];
}

const AUTHORIZED_CHUNK_JOINS_AND_FILTERS = `
  FROM document_chunks dc
  INNER JOIN documents d ON d.id = dc.document_id
  INNER JOIN memberships viewer_m
    ON viewer_m.organization_id = $2::uuid
    AND viewer_m.user_id = $3::uuid
  WHERE dc.organization_id = $2::uuid
    AND d.organization_id = $2::uuid
    AND d.status = 'READY'
    AND ($4::uuid[] IS NULL OR dc.document_id = ANY($4::uuid[]))
    AND (
      d.is_restricted = false
      OR d.uploaded_by_id = $3::uuid
      OR EXISTS (
        SELECT 1
        FROM document_permissions dp
        LEFT JOIN membership_roles mr
          ON mr.membership_id = viewer_m.id
          AND dp.role_id = mr.role_id
        WHERE dp.document_id = d.id
          AND dp.organization_id = $2::uuid
          AND (dp.user_id = $3::uuid OR mr.role_id IS NOT NULL)
      )
    )
`;

export function createChunkVectorRepository(
  pool: Pool,
  expectedDimension = DEFAULT_EMBEDDING_DIMENSION,
) {
  return {
    async upsertChunkWithEmbedding(input: UpsertChunkEmbeddingInput): Promise<string> {
      const id = input.id ?? randomUUID();
      const vectorLiteral = formatPgVectorLiteral(input.embedding, expectedDimension);
      const metadataJson = JSON.stringify(input.metadata ?? {});

      const result = await pool.query<{ id: string }>(
        `
        INSERT INTO document_chunks (
          id,
          document_id,
          organization_id,
          chunk_index,
          content,
          token_count,
          embedding,
          metadata
        )
        VALUES ($1::uuid, $2::uuid, $3::uuid, $4::int, $5::text, $6::int, $7::vector, $8::jsonb)
        ON CONFLICT (document_id, chunk_index) DO UPDATE
        SET
          content = EXCLUDED.content,
          token_count = EXCLUDED.token_count,
          embedding = EXCLUDED.embedding,
          metadata = EXCLUDED.metadata
        RETURNING id
        `,
        [
          id,
          input.documentId,
          input.organizationId,
          input.chunkIndex,
          input.content,
          input.tokenCount,
          vectorLiteral,
          metadataJson,
        ],
      );

      const row = result.rows[0];
      if (!row) {
        throw new Error("Failed to upsert document chunk with embedding");
      }
      return row.id;
    },

    async searchSimilarChunks(input: SearchSimilarChunksInput): Promise<RetrievedChunkRow[]> {
      if (input.documentIds && input.documentIds.length === 0) {
        return [];
      }

      const vectorLiteral = formatPgVectorLiteral(input.queryEmbedding, expectedDimension);
      const topK = Math.max(1, Math.min(100, Math.floor(input.topK)));
      const minSimilarity = input.minSimilarity ?? -1;
      const scopedDocumentIds = input.documentIds ? [...input.documentIds] : null;
      const efSearch =
        input.hnswEfSearch !== undefined
          ? Math.max(10, Math.min(500, Math.floor(input.hnswEfSearch)))
          : null;

      const sql = `
        SELECT
          dc.id AS chunk_id,
          dc.document_id,
          d.title AS document_title,
          d.original_name AS document_original_name,
          dc.chunk_index,
          dc.content,
          dc.token_count,
          dc.metadata,
          (1 - (dc.embedding <=> $1::vector))::double precision AS similarity
        ${AUTHORIZED_CHUNK_JOINS_AND_FILTERS}
          AND dc.embedding IS NOT NULL
          AND (1 - (dc.embedding <=> $1::vector)) >= $5::double precision
        ORDER BY dc.embedding <=> $1::vector ASC
        LIMIT $6::int
      `;
      const params = [
        vectorLiteral,
        input.organizationId,
        input.userId,
        scopedDocumentIds,
        minSimilarity,
        topK,
      ];

      let rows: Array<{
        chunk_id: string;
        document_id: string;
        document_title: string;
        document_original_name: string;
        chunk_index: number;
        content: string;
        token_count: number;
        metadata: Record<string, unknown>;
        similarity: number;
      }>;

      if (efSearch !== null) {
        const client = await pool.connect();
        try {
          await client.query("BEGIN");
          await client.query("SELECT set_config('hnsw.ef_search', $1::text, true)", [
            String(efSearch),
          ]);
          const result = await client.query<(typeof rows)[number]>(sql, params);
          await client.query("COMMIT");
          rows = result.rows;
        } catch (error) {
          await client.query("ROLLBACK");
          throw error;
        } finally {
          client.release();
        }
      } else {
        const result = await pool.query<(typeof rows)[number]>(sql, params);
        rows = result.rows;
      }

      return rows.map((row) => ({
        chunkId: row.chunk_id,
        documentId: row.document_id,
        documentTitle: row.document_title,
        documentOriginalName: row.document_original_name,
        chunkIndex: row.chunk_index,
        content: row.content,
        tokenCount: row.token_count,
        metadata: row.metadata,
        similarity: row.similarity,
      }));
    },

    async searchKeywordChunks(input: SearchKeywordChunksInput): Promise<KeywordChunkRow[]> {
      if (input.documentIds && input.documentIds.length === 0) {
        return [];
      }

      const trimmedQuery = input.queryText.trim();
      if (trimmedQuery.length === 0) {
        return [];
      }

      const topK = Math.max(1, Math.min(100, Math.floor(input.topK)));
      const scopedDocumentIds = input.documentIds ? [...input.documentIds] : null;

      const result = await pool.query<{
        chunk_id: string;
        document_id: string;
        document_title: string;
        document_original_name: string;
        chunk_index: number;
        content: string;
        token_count: number;
        metadata: Record<string, unknown>;
        keyword_score: number;
      }>(
        `
        SELECT
          dc.id AS chunk_id,
          dc.document_id,
          d.title AS document_title,
          d.original_name AS document_original_name,
          dc.chunk_index,
          dc.content,
          dc.token_count,
          dc.metadata,
          ts_rank_cd(
            to_tsvector('english', dc.content),
            websearch_to_tsquery('english', $1::text)
          )::double precision AS keyword_score
        ${AUTHORIZED_CHUNK_JOINS_AND_FILTERS}
          AND to_tsvector('english', dc.content) @@ websearch_to_tsquery('english', $1::text)
        ORDER BY keyword_score DESC, dc.chunk_index ASC
        LIMIT $5::int
        `,
        [trimmedQuery, input.organizationId, input.userId, scopedDocumentIds, topK],
      );

      return result.rows.map((row) => ({
        chunkId: row.chunk_id,
        documentId: row.document_id,
        documentTitle: row.document_title,
        documentOriginalName: row.document_original_name,
        chunkIndex: row.chunk_index,
        content: row.content,
        tokenCount: row.token_count,
        metadata: row.metadata,
        keywordScore: row.keyword_score,
      }));
    },

    async findUnembeddedChunks(
      documentId: string,
      organizationId: string,
    ): Promise<UnembeddedChunkRow[]> {
      const result = await pool.query<{
        id: string;
        chunk_index: number;
        content: string;
      }>(
        `
        SELECT id, chunk_index, content
        FROM document_chunks
        WHERE document_id = $1::uuid
          AND organization_id = $2::uuid
          AND embedding IS NULL
        ORDER BY chunk_index ASC
        `,
        [documentId, organizationId],
      );

      return result.rows.map((row) => ({
        id: row.id,
        chunkIndex: row.chunk_index,
        content: row.content,
      }));
    },

    async countUnembeddedChunks(documentId: string, organizationId: string): Promise<number> {
      const result = await pool.query<{ count: string }>(
        `
        SELECT COUNT(*)::text AS count
        FROM document_chunks
        WHERE document_id = $1::uuid
          AND organization_id = $2::uuid
          AND embedding IS NULL
        `,
        [documentId, organizationId],
      );
      return Number(result.rows[0]?.count ?? 0);
    },

    async updateChunkEmbeddingsBatch(items: readonly ChunkEmbeddingUpdate[]): Promise<void> {
      if (items.length === 0) {
        return;
      }

      const formattedItems = items.map((item) => ({
        chunkId: item.chunkId,
        organizationId: item.organizationId,
        vectorLiteral: formatPgVectorLiteral(item.embedding, expectedDimension),
      }));

      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        for (const item of formattedItems) {
          await client.query(
            `
            UPDATE document_chunks
            SET embedding = $1::vector
            WHERE id = $2::uuid
              AND organization_id = $3::uuid
            `,
            [item.vectorLiteral, item.chunkId, item.organizationId],
          );
        }
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },
  };
}

export type ChunkVectorRepository = ReturnType<typeof createChunkVectorRepository>;
