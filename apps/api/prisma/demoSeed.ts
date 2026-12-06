import { createHash } from "node:crypto";
import { getEnv, resolveUploadDir } from "../src/config/env.js";
import { createDatabasePool } from "../src/infrastructure/db/pool.js";
import { createPrismaClient } from "../src/infrastructure/db/prisma.js";
import { DEFAULT_EMBEDDING_DIMENSION } from "../src/infrastructure/db/vector.js";
import { createLocalFileStorage } from "../src/infrastructure/storage/fileStorage.js";
import { hashPassword } from "../src/modules/auth/password.js";
import { createDocumentRepository } from "../src/modules/documents/document.repository.js";
import { createOllamaEmbeddingProvider } from "../src/modules/embeddings/embedding.service.js";
import { createOrganizationRepository } from "../src/modules/organizations/organization.repository.js";
import { createChunkVectorRepository } from "../src/modules/retrieval/chunkVector.repository.js";
import { createUserRepository } from "../src/modules/users/user.repository.js";

interface DemoDocumentSpec {
  key: string;
  title: string;
  filename: string;
  isRestricted: boolean;
  chunks: string[];
}

const DEMO_DOCUMENTS: readonly DemoDocumentSpec[] = [
  {
    key: "hybrid-work",
    title: "Demo: Hybrid Work & Benefits Policy",
    filename: "demo-hybrid-work-benefits.txt",
    isRestricted: false,
    chunks: [
      "Employees may work remotely up to 3 days per week with manager approval and must maintain core collaboration hours between 10:00 AM and 3:00 PM local time.",
      "Every full-time employee receives a $1250 annual home-office equipment stipend and $100 monthly high-speed internet reimbursement.",
    ],
  },
  {
    key: "incident-runbook",
    title: "Demo: PostgreSQL & pgvector Incident Runbook",
    filename: "demo-pgvector-runbook.txt",
    isRestricted: false,
    chunks: [
      "If connection pooling alerts trigger error code ERR_PG_POOL_904, inspect active idle-in-transaction connections and confirm HNSW index readiness on document_chunks.",
      "For ERR_PGVECTOR_768_MISMATCH failures, confirm OLLAMA_EMBED_MODEL is set to nomic-embed-text (768 dimensions) before re-indexing failed documents.",
    ],
  },
  {
    key: "security-roadmap",
    title: "Demo: Restricted Executive Security Standard",
    filename: "demo-restricted-security-standard.txt",
    isRestricted: true,
    chunks: [
      "Restricted Internal Control SEC-EXEC-01: Access tokens expire after 900 seconds and refresh tokens rotate across a 7-day window using independent HMAC-SHA256 keys.",
      "All tenant audit events redact passwords, JWT tokens, and DATABASE_URL credentials prior to persistence in audit_logs.",
    ],
  },
];

function createFallbackVector(seed: number, dimension = DEFAULT_EMBEDDING_DIMENSION): number[] {
  const vec = new Array<number>(dimension).fill(0);
  const bucket = (seed * 17) % dimension;
  for (let i = 0; i < 16; i += 1) {
    vec[(bucket + i) % dimension] = 1 / Math.sqrt(16);
  }
  return vec;
}

async function main(): Promise<void> {
  const env = getEnv();
  const pool = createDatabasePool(env.DATABASE_URL);
  const prisma = createPrismaClient(pool);

  try {
    const orgRepo = createOrganizationRepository(prisma);
    const userRepo = createUserRepository(prisma);
    const docRepo = createDocumentRepository(prisma);
    const chunkRepo = createChunkVectorRepository(pool, env.OLLAMA_EMBED_DIMENSION);
    const fileStorage = createLocalFileStorage(resolveUploadDir(env.UPLOAD_DIR));

    const [adminRole, memberRole, viewerRole] = await Promise.all([
      orgRepo.ensureRole({ name: "ADMIN", description: "Organization administrator" }),
      orgRepo.ensureRole({ name: "MEMBER", description: "Standard organization contributor" }),
      orgRepo.ensureRole({ name: "VIEWER", description: "Read-only consumer" }),
    ]);

    const demoOrg = await orgRepo.upsertOrganization({
      name: "Acme Enterprise Demo",
      slug: "acme-demo",
    });

    const passwordHash = await hashPassword("DemoPass123!");
    const [demoAdmin, demoMember, demoViewer] = await Promise.all([
      userRepo.upsertUser({
        email: "demo.admin@acme.local",
        name: "Demo Admin",
        passwordHash,
      }),
      userRepo.upsertUser({
        email: "demo.member@acme.local",
        name: "Demo Member",
        passwordHash,
      }),
      userRepo.upsertUser({
        email: "demo.viewer@acme.local",
        name: "Demo Viewer",
        passwordHash,
      }),
    ]);

    const [adminM, memberM, viewerM] = await Promise.all([
      orgRepo.ensureMembership(demoAdmin.id, demoOrg.id),
      orgRepo.ensureMembership(demoMember.id, demoOrg.id),
      orgRepo.ensureMembership(demoViewer.id, demoOrg.id),
    ]);

    await Promise.all([
      orgRepo.assignRole(adminM.id, adminRole.id),
      orgRepo.assignRole(memberM.id, memberRole.id),
      orgRepo.assignRole(viewerM.id, viewerRole.id),
    ]);

    const ollamaProvider = createOllamaEmbeddingProvider({
      baseUrl: env.OLLAMA_BASE_URL,
      modelName: env.OLLAMA_EMBED_MODEL,
      expectedDimension: env.OLLAMA_EMBED_DIMENSION,
      timeoutMs: env.OLLAMA_TIMEOUT_MS,
      batchSize: env.OLLAMA_EMBED_BATCH_SIZE,
      maxRetries: 1,
      retryDelayMs: 250,
    });

    let embeddingSource = "ollama";
    const docIds: string[] = [];

    for (let dIdx = 0; dIdx < DEMO_DOCUMENTS.length; dIdx += 1) {
      const spec = DEMO_DOCUMENTS[dIdx]!;
      const fullText = spec.chunks.join("\n\n");
      const contentHash = createHash("sha256").update(fullText).digest("hex");
      const storageKey = `demo/${demoOrg.slug}/${spec.filename}`;

      await fileStorage.save(storageKey, Buffer.from(fullText, "utf8"));

      const doc = await docRepo.upsertDocumentByHash({
        organizationId: demoOrg.id,
        uploadedById: demoAdmin.id,
        title: spec.title,
        originalName: spec.filename,
        mimeType: "text/plain",
        sizeBytes: Buffer.byteLength(fullText, "utf8"),
        contentHash,
        storageKey,
        isRestricted: spec.isRestricted,
      });
      await docRepo.updateStatus(doc.id, demoOrg.id, "READY");
      docIds.push(doc.id);

      let vectors: number[][];
      try {
        vectors = await ollamaProvider.embedBatch(spec.chunks);
      } catch {
        embeddingSource = "deterministic-fallback";
        vectors = spec.chunks.map((_, cIdx) =>
          createFallbackVector(dIdx * 10 + cIdx, env.OLLAMA_EMBED_DIMENSION),
        );
      }

      for (let cIdx = 0; cIdx < spec.chunks.length; cIdx += 1) {
        const text = spec.chunks[cIdx]!;
        await chunkRepo.upsertChunkWithEmbedding({
          documentId: doc.id,
          organizationId: demoOrg.id,
          chunkIndex: cIdx,
          content: text,
          tokenCount: Math.max(1, Math.ceil(text.length / 4)),
          embedding: vectors[cIdx]!,
          metadata: { source: "demo-seed", key: spec.key },
        });
      }

      if (spec.isRestricted) {
        await docRepo.upsertPermission({
          documentId: doc.id,
          organizationId: demoOrg.id,
          roleId: memberRole.id,
          accessLevel: "READ",
        });
      }
    }

    console.log(
      JSON.stringify({
        demoSeeded: true,
        organization: demoOrg.slug,
        credentialsPassword: "DemoPass123!",
        users: [demoAdmin.email, demoMember.email, demoViewer.email],
        documentCount: docIds.length,
        embeddingSource,
      }),
    );
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

void main().catch((error) => {
  console.error("Demo seed failed:", error);
  process.exit(1);
});
