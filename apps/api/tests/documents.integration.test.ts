import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Express } from "express";
import type { Pool } from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { getEnv } from "../src/config/env.js";
import { createDatabasePool } from "../src/infrastructure/db/pool.js";
import { createPrismaClient, type PrismaClient } from "../src/infrastructure/db/prisma.js";
import { createLocalFileStorage } from "../src/infrastructure/storage/fileStorage.js";
import { createMembershipContextResolver } from "../src/middleware/requestContext.js";
import { createDocumentRepository } from "../src/modules/documents/document.repository.js";
import { createDocumentService } from "../src/modules/documents/document.service.js";
import { createOrganizationRepository } from "../src/modules/organizations/organization.repository.js";
import { createUserRepository } from "../src/modules/users/user.repository.js";

describe("Documents API integration", () => {
  const runId = randomUUID().slice(0, 8);
  const maxUploadBytes = 2048;

  let tempUploadDir: string;
  let pool: Pool;
  let prisma: PrismaClient;
  let app: Express;

  let orgAId: string;
  let orgBId: string;
  let aliceId: string;
  let bobId: string;
  let outsiderId: string;

  beforeAll(async () => {
    const env = getEnv();
    tempUploadDir = await mkdtemp(path.join(os.tmpdir(), "eka-docs-api-"));
    pool = createDatabasePool(env.DATABASE_URL);
    prisma = createPrismaClient(pool);

    const orgRepo = createOrganizationRepository(prisma);
    const userRepo = createUserRepository(prisma);
    const documentRepo = createDocumentRepository(prisma);
    const fileStorage = createLocalFileStorage(tempUploadDir);
    const documentService = createDocumentService(documentRepo, fileStorage, {
      maxUploadBytes,
    });

    app = createApp({
      environment: "test",
      corsOrigin: "http://localhost:5173",
      checkDatabase: async () => ({ status: "up", latencyMs: 1 }),
      checkOllama: async () => ({ status: "up", latencyMs: 1 }),
      documents: {
        documentService,
        resolveAuthContext: createMembershipContextResolver(orgRepo),
        maxUploadBytes,
      },
    });

    const orgA = await orgRepo.createOrganization({
      name: `Upload Org A ${runId}`,
      slug: `upload-org-a-${runId}`,
    });
    const orgB = await orgRepo.createOrganization({
      name: `Upload Org B ${runId}`,
      slug: `upload-org-b-${runId}`,
    });
    orgAId = orgA.id;
    orgBId = orgB.id;

    const alice = await userRepo.createUser({
      email: `alice-up-${runId}@example.test`,
      name: "Alice Uploader",
      passwordHash: "test_hash",
    });
    const bob = await userRepo.createUser({
      email: `bob-up-${runId}@example.test`,
      name: "Bob Member",
      passwordHash: "test_hash",
    });
    const outsider = await userRepo.createUser({
      email: `outsider-up-${runId}@example.test`,
      name: "Outsider",
      passwordHash: "test_hash",
    });
    aliceId = alice.id;
    bobId = bob.id;
    outsiderId = outsider.id;

    await orgRepo.ensureMembership(aliceId, orgAId);
    await orgRepo.ensureMembership(bobId, orgAId);
    await orgRepo.ensureMembership(outsiderId, orgBId);
  });

  afterAll(async () => {
    const orgIds = [orgAId, orgBId].filter(Boolean);
    const userIds = [aliceId, bobId, outsiderId].filter(Boolean);
    if (orgIds.length > 0) {
      await prisma.organization.deleteMany({
        where: { id: { in: orgIds } },
      });
    }
    if (userIds.length > 0) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds } },
      });
    }
    await prisma.$disconnect();
    await pool.end();
    await rm(tempUploadDir, { recursive: true, force: true });
  });

  it("enforces authentication and organization membership headers", async () => {
    const unauthRes = await request(app).get("/api/documents");
    expect(unauthRes.status).toBe(401);

    const wrongOrgRes = await request(app)
      .get("/api/documents")
      .set("x-user-id", outsiderId)
      .set("x-organization-id", orgAId);
    expect(wrongOrgRes.status).toBe(403);
  });

  it("uploads, lists, fetches details/status, blocks duplicates and unauthorized access, and deletes cleanly", async () => {
    const uploadRes = await request(app)
      .post("/api/documents/upload")
      .set("x-user-id", aliceId)
      .set("x-organization-id", orgAId)
      .field("title", "Architecture Notes")
      .attach("file", Buffer.from("Enterprise RAG ingestion design notes.", "utf8"), {
        filename: "architecture.txt",
        contentType: "text/plain",
      });

    expect(uploadRes.status).toBe(201);
    expect(uploadRes.body.success).toBe(true);
    const uploadedDoc = uploadRes.body.data.document;
    expect(uploadedDoc).toMatchObject({
      organizationId: orgAId,
      uploadedById: aliceId,
      title: "Architecture Notes",
      originalName: "architecture.txt",
      mimeType: "text/plain",
      status: "PENDING",
      isRestricted: false,
    });
    // Ensure internal storageKey is not exposed in API DTO
    expect(uploadedDoc.storageKey).toBeUndefined();
    expect(uploadRes.body.data.ingestionJob).toMatchObject({
      status: "QUEUED",
    });

    const orgFiles = await readdir(path.join(tempUploadDir, orgAId));
    expect(orgFiles).toHaveLength(1);

    // Duplicate content upload in same org returns 409 Conflict
    const dupRes = await request(app)
      .post("/api/documents/upload")
      .set("x-user-id", aliceId)
      .set("x-organization-id", orgAId)
      .attach("file", Buffer.from("Enterprise RAG ingestion design notes.", "utf8"), {
        filename: "duplicate.txt",
        contentType: "text/plain",
      });
    expect(dupRes.status).toBe(409);

    // List, get, status
    const listRes = await request(app)
      .get("/api/documents")
      .set("x-user-id", bobId)
      .set("x-organization-id", orgAId);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data.documents).toHaveLength(1);

    const getRes = await request(app)
      .get(`/api/documents/${uploadedDoc.id}`)
      .set("x-user-id", bobId)
      .set("x-organization-id", orgAId);
    expect(getRes.status).toBe(200);
    expect(getRes.body.data.id).toBe(uploadedDoc.id);

    const statusRes = await request(app)
      .get(`/api/documents/${uploadedDoc.id}/status`)
      .set("x-user-id", bobId)
      .set("x-organization-id", orgAId);
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.data).toMatchObject({
      documentId: uploadedDoc.id,
      status: "PENDING",
      latestJob: {
        status: "QUEUED",
        attempts: 0,
      },
    });

    // Cross-tenant outsider cannot read or delete Org A's document
    const crossTenantRes = await request(app)
      .get(`/api/documents/${uploadedDoc.id}`)
      .set("x-user-id", outsiderId)
      .set("x-organization-id", orgBId);
    expect(crossTenantRes.status).toBe(404);

    // Restricted document uploaded by Alice is hidden from Bob
    const restrictedRes = await request(app)
      .post("/api/documents/upload")
      .set("x-user-id", aliceId)
      .set("x-organization-id", orgAId)
      .field("isRestricted", "true")
      .attach("file", Buffer.from("%PDF-1.4\nRestricted content", "ascii"), {
        filename: "secret.pdf",
        contentType: "application/pdf",
      });
    expect(restrictedRes.status).toBe(201);
    const restrictedId = restrictedRes.body.data.document.id as string;

    const bobRestrictedRes = await request(app)
      .get(`/api/documents/${restrictedId}`)
      .set("x-user-id", bobId)
      .set("x-organization-id", orgAId);
    expect(bobRestrictedRes.status).toBe(404);

    // Delete documents and confirm stored files & DB jobs are removed
    const delPublic = await request(app)
      .delete(`/api/documents/${uploadedDoc.id}`)
      .set("x-user-id", aliceId)
      .set("x-organization-id", orgAId);
    expect(delPublic.status).toBe(200);
    expect(delPublic.body.data).toEqual({ deleted: true, documentId: uploadedDoc.id });

    const delRestricted = await request(app)
      .delete(`/api/documents/${restrictedId}`)
      .set("x-user-id", aliceId)
      .set("x-organization-id", orgAId);
    expect(delRestricted.status).toBe(200);

    const remainingFiles = await readdir(path.join(tempUploadDir, orgAId));
    expect(remainingFiles).toHaveLength(0);

    const remainingJobs = await prisma.ingestionJob.count({
      where: { documentId: { in: [uploadedDoc.id, restrictedId] } },
    });
    expect(remainingJobs).toBe(0);
  });

  it("rejects oversized and forged files cleanly", async () => {
    const bigRes = await request(app)
      .post("/api/documents/upload")
      .set("x-user-id", aliceId)
      .set("x-organization-id", orgAId)
      .attach("file", Buffer.alloc(maxUploadBytes + 100, "a"), {
        filename: "huge.txt",
        contentType: "text/plain",
      });
    expect(bigRes.status).toBe(413);
    expect(bigRes.body.error.code).toBe("PAYLOAD_TOO_LARGE");

    const badPdfRes = await request(app)
      .post("/api/documents/upload")
      .set("x-user-id", aliceId)
      .set("x-organization-id", orgAId)
      .attach("file", Buffer.from("malicious payload", "utf8"), {
        filename: "bad.pdf",
        contentType: "application/pdf",
      });
    expect(badPdfRes.status).toBe(400);
    expect(badPdfRes.body.error.code).toBe("VALIDATION_ERROR");

    const badUuidRes = await request(app)
      .get("/api/documents/not-a-uuid")
      .set("x-user-id", aliceId)
      .set("x-organization-id", orgAId);
    expect(badUuidRes.status).toBe(400);
  });
});
