import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getEnv } from "../src/config/env.js";
import { createDatabasePool } from "../src/infrastructure/db/pool.js";
import { createPrismaClient, type PrismaClient } from "../src/infrastructure/db/prisma.js";
import { DEFAULT_EMBEDDING_DIMENSION } from "../src/infrastructure/db/vector.js";
import { createChatRepository } from "../src/modules/chat/chat.repository.js";
import { createDocumentRepository } from "../src/modules/documents/document.repository.js";
import { createOrganizationRepository } from "../src/modules/organizations/organization.repository.js";
import { createChunkVectorRepository } from "../src/modules/retrieval/chunkVector.repository.js";
import { createUserRepository } from "../src/modules/users/user.repository.js";
import type { Pool } from "pg";

function makeBasisVector(
  primaryIndex: number,
  secondaryWeight = 0,
  secondaryIndex = 1,
  dimension = DEFAULT_EMBEDDING_DIMENSION,
): number[] {
  const vec = new Array<number>(dimension).fill(0);
  vec[primaryIndex] = 1;
  if (secondaryWeight > 0) {
    vec[secondaryIndex] = secondaryWeight;
  }
  const norm = Math.hypot(...vec);
  return vec.map((v) => v / norm);
}

describe("Database repositories & pgvector integration", () => {
  const runId = randomUUID().slice(0, 8);
  const createdOrgIds: string[] = [];
  const createdUserIds: string[] = [];
  const createdRoleIds: string[] = [];

  let pool: Pool;
  let prisma: PrismaClient;

  beforeAll(async () => {
    const env = getEnv();
    pool = createDatabasePool(env.DATABASE_URL);
    prisma = createPrismaClient(pool);
    await pool.query("SELECT 1");
  });

  afterAll(async () => {
    if (createdOrgIds.length > 0) {
      await prisma.organization.deleteMany({
        where: { id: { in: createdOrgIds } },
      });
    }
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({
        where: { id: { in: createdUserIds } },
      });
    }
    if (createdRoleIds.length > 0) {
      await prisma.role.deleteMany({
        where: { id: { in: createdRoleIds } },
      });
    }
    await prisma.$disconnect();
    await pool.end();
  });

  it("supports relational CRUD, chat persistence, and cascading document deletion", async () => {
    const orgRepo = createOrganizationRepository(prisma);
    const userRepo = createUserRepository(prisma);
    const docRepo = createDocumentRepository(prisma);
    const chatRepo = createChatRepository(prisma);
    const chunkRepo = createChunkVectorRepository(pool);

    const org = await orgRepo.createOrganization({
      name: `Test Org ${runId}`,
      slug: `test-org-crud-${runId}`,
    });
    createdOrgIds.push(org.id);

    const user = await userRepo.createUser({
      email: `crud-${runId}@example.test`,
      name: "CRUD Tester",
      passwordHash: "test_hash_value",
    });
    createdUserIds.push(user.id);

    await orgRepo.ensureMembership(user.id, org.id);

    const doc = await docRepo.createDocument({
      organizationId: org.id,
      uploadedById: user.id,
      title: "CRUD Document",
      originalName: "crud.txt",
      mimeType: "text/plain",
      sizeBytes: 128,
      contentHash: `hash-crud-${runId}`,
      storageKey: `tests/${runId}/crud.txt`,
    });

    const job = await docRepo.createIngestionJob(doc.id, org.id);
    expect(job.status).toBe("QUEUED");

    await docRepo.updateIngestionJobStatus(job.id, org.id, "COMPLETED", {
      attempts: 1,
      startedAt: new Date(),
      completedAt: new Date(),
    });
    await docRepo.updateStatus(doc.id, org.id, "READY");

    await chunkRepo.upsertChunkWithEmbedding({
      documentId: doc.id,
      organizationId: org.id,
      chunkIndex: 0,
      content: "Sample persisted chunk",
      tokenCount: 3,
      embedding: makeBasisVector(0),
    });

    const session = await chatRepo.createSession({
      organizationId: org.id,
      userId: user.id,
      title: "Architecture Q&A",
    });
    await chatRepo.appendMessage({
      sessionId: session.id,
      role: "USER",
      content: "What is stored in pgvector?",
    });
    await chatRepo.appendMessage({
      sessionId: session.id,
      role: "ASSISTANT",
      content: "Chunk embeddings with 768 dimensions.",
      citations: [{ documentId: doc.id, chunkIndex: 0 }],
    });

    const messages = await chatRepo.listMessages(session.id);
    expect(messages).toHaveLength(2);
    expect(messages[0]?.role).toBe("USER");
    expect(messages[1]?.role).toBe("ASSISTANT");

    const deletedCount = await docRepo.deleteForOrg(doc.id, org.id);
    expect(deletedCount).toBe(1);

    const remainingChunks = await prisma.documentChunk.count({ where: { documentId: doc.id } });
    const remainingJobs = await prisma.ingestionJob.count({ where: { documentId: doc.id } });
    expect(remainingChunks).toBe(0);
    expect(remainingJobs).toBe(0);
  });

  it("orders pgvector results by cosine similarity and enforces tenant + document permissions", async () => {
    const orgRepo = createOrganizationRepository(prisma);
    const userRepo = createUserRepository(prisma);
    const docRepo = createDocumentRepository(prisma);
    const chunkRepo = createChunkVectorRepository(pool);

    const orgA = await orgRepo.createOrganization({
      name: `Org A ${runId}`,
      slug: `test-org-a-${runId}`,
    });
    const orgB = await orgRepo.createOrganization({
      name: `Org B ${runId}`,
      slug: `test-org-b-${runId}`,
    });
    createdOrgIds.push(orgA.id, orgB.id);

    const alice = await userRepo.createUser({
      email: `alice-${runId}@example.test`,
      name: "Alice",
      passwordHash: "test_hash",
    });
    const bob = await userRepo.createUser({
      email: `bob-${runId}@example.test`,
      name: "Bob",
      passwordHash: "test_hash",
    });
    const outsider = await userRepo.createUser({
      email: `outsider-${runId}@example.test`,
      name: "Outsider",
      passwordHash: "test_hash",
    });
    createdUserIds.push(alice.id, bob.id, outsider.id);

    const aliceMembership = await orgRepo.ensureMembership(alice.id, orgA.id);
    await orgRepo.ensureMembership(bob.id, orgA.id);
    await orgRepo.ensureMembership(outsider.id, orgB.id);

    const securityRole = await orgRepo.ensureRole({
      name: `SECURITY_AUDITOR_${runId}`,
      description: "Test role for restricted document access",
    });
    createdRoleIds.push(securityRole.id);
    await orgRepo.assignRole(aliceMembership.id, securityRole.id);

    const publicDoc = await docRepo.createDocument({
      organizationId: orgA.id,
      uploadedById: alice.id,
      title: "Public Handbook",
      originalName: "public.txt",
      mimeType: "text/plain",
      sizeBytes: 64,
      contentHash: `pub-${runId}`,
      storageKey: `tests/${runId}/public.txt`,
      isRestricted: false,
    });
    await docRepo.updateStatus(publicDoc.id, orgA.id, "READY");

    const restrictedDoc = await docRepo.createDocument({
      organizationId: orgA.id,
      uploadedById: alice.id,
      title: "Restricted Security Audit",
      originalName: "restricted.txt",
      mimeType: "text/plain",
      sizeBytes: 64,
      contentHash: `res-${runId}`,
      storageKey: `tests/${runId}/restricted.txt`,
      isRestricted: true,
    });
    await docRepo.updateStatus(restrictedDoc.id, orgA.id, "READY");
    await docRepo.grantPermission({
      documentId: restrictedDoc.id,
      organizationId: orgA.id,
      roleId: securityRole.id,
      accessLevel: "READ",
    });

    // Chunk 0 aligns closest to query vector [1, 0, 0, ...], Chunk 1 is orthogonal [0, 1, 0, ...]
    await chunkRepo.upsertChunkWithEmbedding({
      documentId: publicDoc.id,
      organizationId: orgA.id,
      chunkIndex: 0,
      content: "Primary matching public chunk",
      tokenCount: 4,
      embedding: makeBasisVector(0, 0.25, 2),
    });
    await chunkRepo.upsertChunkWithEmbedding({
      documentId: publicDoc.id,
      organizationId: orgA.id,
      chunkIndex: 1,
      content: "Orthogonal public chunk",
      tokenCount: 3,
      embedding: makeBasisVector(1),
    });
    await chunkRepo.upsertChunkWithEmbedding({
      documentId: restrictedDoc.id,
      organizationId: orgA.id,
      chunkIndex: 0,
      content: "Exact matching restricted audit chunk",
      tokenCount: 5,
      embedding: makeBasisVector(0),
    });

    const queryEmbedding = makeBasisVector(0);

    // Alice has SECURITY_AUDITOR role -> sees exact restricted match first, then closer public match, then orthogonal public match
    const aliceResults = await chunkRepo.searchSimilarChunks({
      organizationId: orgA.id,
      userId: alice.id,
      queryEmbedding,
      topK: 5,
    });
    expect(aliceResults.map((r) => r.content)).toEqual([
      "Exact matching restricted audit chunk",
      "Primary matching public chunk",
      "Orthogonal public chunk",
    ]);
    expect(aliceResults[0]!.similarity).toBeGreaterThan(aliceResults[1]!.similarity);
    expect(aliceResults[1]!.similarity).toBeGreaterThan(aliceResults[2]!.similarity);

    // Bob is in Org A without SECURITY_AUDITOR role -> never sees restricted document
    const bobResults = await chunkRepo.searchSimilarChunks({
      organizationId: orgA.id,
      userId: bob.id,
      queryEmbedding,
      topK: 5,
    });
    expect(bobResults.map((r) => r.content)).toEqual([
      "Primary matching public chunk",
      "Orthogonal public chunk",
    ]);

    // Outsider in Org B querying Org A -> receives zero chunks
    const outsiderResults = await chunkRepo.searchSimilarChunks({
      organizationId: orgA.id,
      userId: outsider.id,
      queryEmbedding,
      topK: 5,
    });
    expect(outsiderResults).toEqual([]);
  });
});
