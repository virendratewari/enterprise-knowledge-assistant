import { createHash } from "node:crypto";
import { getEnv } from "../src/config/env.js";
import { createDatabasePool } from "../src/infrastructure/db/pool.js";
import { createPrismaClient } from "../src/infrastructure/db/prisma.js";
import { DEFAULT_EMBEDDING_DIMENSION } from "../src/infrastructure/db/vector.js";
import { createDocumentRepository } from "../src/modules/documents/document.repository.js";
import { createOrganizationRepository } from "../src/modules/organizations/organization.repository.js";
import { createChunkVectorRepository } from "../src/modules/retrieval/chunkVector.repository.js";
import { createUserRepository } from "../src/modules/users/user.repository.js";

function createDeterministicUnitVector(
  dominantBucket: number,
  dimension = DEFAULT_EMBEDDING_DIMENSION,
): number[] {
  const vector = new Array<number>(dimension).fill(0);
  const start = (dominantBucket * 16) % dimension;
  for (let i = 0; i < 16; i += 1) {
    vector[(start + i) % dimension] = 1 / Math.sqrt(16);
  }
  return vector;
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

    const [adminRole, memberRole] = await Promise.all([
      orgRepo.ensureRole({
        name: "ADMIN",
        description: "Organization administrator with full document and membership access",
      }),
      orgRepo.ensureRole({
        name: "MEMBER",
        description: "Standard organization member with read/chat access",
      }),
      orgRepo.ensureRole({
        name: "VIEWER",
        description: "Read-only knowledge consumer",
      }),
    ]);

    const org = await orgRepo.upsertOrganization({
      name: "Acme Knowledge Corp",
      slug: "acme-corp",
    });

    const [adminUser, memberUser] = await Promise.all([
      userRepo.upsertUser({
        email: "admin@acme.local",
        name: "Acme Admin",
        passwordHash: "DEV_SEED_PLACEHOLDER_HASH_NOT_FOR_LOGIN",
      }),
      userRepo.upsertUser({
        email: "member@acme.local",
        name: "Acme Member",
        passwordHash: "DEV_SEED_PLACEHOLDER_HASH_NOT_FOR_LOGIN",
      }),
    ]);

    const [adminMembership, memberMembership] = await Promise.all([
      orgRepo.ensureMembership(adminUser.id, org.id),
      orgRepo.ensureMembership(memberUser.id, org.id),
    ]);

    await Promise.all([
      orgRepo.assignRole(adminMembership.id, adminRole.id),
      orgRepo.assignRole(memberMembership.id, memberRole.id),
    ]);

    const sampleContent =
      "Enterprise Knowledge Assistant runs PostgreSQL 17 with pgvector (768-dim nomic-embed-text) and Qwen 2.5 Coder 14B via Ollama.";
    const contentHash = createHash("sha256").update(sampleContent).digest("hex");

    const doc = await docRepo.upsertDocumentByHash({
      organizationId: org.id,
      uploadedById: adminUser.id,
      title: "Platform Architecture Quickstart",
      originalName: "platform-architecture-quickstart.txt",
      mimeType: "text/plain",
      sizeBytes: Buffer.byteLength(sampleContent, "utf8"),
      contentHash,
      storageKey: `seed/${org.slug}/platform-architecture-quickstart.txt`,
      isRestricted: false,
    });

    await docRepo.updateStatus(doc.id, org.id, "READY");

    await chunkRepo.upsertChunkWithEmbedding({
      documentId: doc.id,
      organizationId: org.id,
      chunkIndex: 0,
      content:
        "PostgreSQL 17 with pgvector stores document_chunks with 768-dimensional nomic-embed-text vectors and an HNSW cosine-distance index.",
      tokenCount: 22,
      embedding: createDeterministicUnitVector(0, env.OLLAMA_EMBED_DIMENSION),
      metadata: { source: "seed", section: "vector-storage" },
    });

    await chunkRepo.upsertChunkWithEmbedding({
      documentId: doc.id,
      organizationId: org.id,
      chunkIndex: 1,
      content:
        "All retrieval queries enforce organization_id and document_permissions inside parameterized SQL queries.",
      tokenCount: 16,
      embedding: createDeterministicUnitVector(1, env.OLLAMA_EMBED_DIMENSION),
      metadata: { source: "seed", section: "security" },
    });

    console.log(
      JSON.stringify({
        seeded: true,
        organization: org.slug,
        users: [adminUser.email, memberUser.email],
        documentId: doc.id,
      }),
    );
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

void main().catch((error) => {
  console.error("Seed failed:", error);
  process.exit(1);
});
