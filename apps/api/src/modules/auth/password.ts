import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";

const SCRYPT_PREFIX = "scrypt";
const SALT_BYTES = 16;
const KEY_LENGTH = 64;
const SCRYPT_PARAMS = {
  N: 16384,
  r: 8,
  p: 1,
} as const;

function deriveScryptKey(password: string, saltHex: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(password, Buffer.from(saltHex, "hex"), KEY_LENGTH, SCRYPT_PARAMS, (err, key) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(key);
    });
  });
}

/**
 * Hashes a plaintext password using memory-hard scrypt with a per-user random 128-bit salt.
 */
export async function hashPassword(password: string): Promise<string> {
  const saltHex = randomBytes(SALT_BYTES).toString("hex");
  const derivedKey = await deriveScryptKey(password, saltHex);
  return `${SCRYPT_PREFIX}$${saltHex}$${derivedKey.toString("hex")}`;
}

/**
 * Verifies a plaintext password against a stored scrypt hash using constant-time comparison.
 */
export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split("$");
  if (parts.length !== 3) {
    return false;
  }

  const [prefix, saltHex, hashHex] = parts;
  if (
    prefix !== SCRYPT_PREFIX ||
    !saltHex ||
    !hashHex ||
    saltHex.length !== SALT_BYTES * 2 ||
    hashHex.length !== KEY_LENGTH * 2
  ) {
    return false;
  }

  let expectedBuffer: Buffer;
  try {
    expectedBuffer = Buffer.from(hashHex, "hex");
  } catch {
    return false;
  }

  if (expectedBuffer.length !== KEY_LENGTH) {
    return false;
  }

  const derivedBuffer = await deriveScryptKey(password, saltHex);
  return timingSafeEqual(derivedBuffer, expectedBuffer);
}
