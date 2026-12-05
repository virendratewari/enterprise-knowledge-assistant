import { mkdir, readFile, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { ValidationError } from "../../shared/errors.js";

export interface FileStorage {
  save(key: string, data: Buffer): Promise<void>;
  read(key: string): Promise<Buffer>;
  delete(key: string): Promise<void>;
  exists(key: string): Promise<boolean>;
}

/**
 * Local disk file storage with strict path traversal protection.
 */
export function createLocalFileStorage(baseDirectory: string): FileStorage {
  const rootDir = path.resolve(baseDirectory);

  function resolveSafePath(key: string): string {
    if (!key || key.includes("\0") || path.isAbsolute(key)) {
      throw new ValidationError("Invalid storage key");
    }

    const targetPath = path.resolve(rootDir, key);
    if (targetPath !== rootDir && !targetPath.startsWith(`${rootDir}${path.sep}`)) {
      throw new ValidationError("Storage key escapes configured upload directory");
    }
    return targetPath;
  }

  return {
    async save(key: string, data: Buffer): Promise<void> {
      const targetPath = resolveSafePath(key);
      await mkdir(path.dirname(targetPath), { recursive: true });
      await writeFile(targetPath, data);
    },

    async read(key: string): Promise<Buffer> {
      const targetPath = resolveSafePath(key);
      return readFile(targetPath);
    },

    async delete(key: string): Promise<void> {
      const targetPath = resolveSafePath(key);
      try {
        await unlink(targetPath);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
          throw error;
        }
      }
    },

    async exists(key: string): Promise<boolean> {
      const targetPath = resolveSafePath(key);
      try {
        await stat(targetPath);
        return true;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
          return false;
        }
        throw error;
      }
    },
  };
}
