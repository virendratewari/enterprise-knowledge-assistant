import { expect, test } from "@playwright/test";

test.describe("Source Library & UI/UX Validation", () => {
  test("renders dark knowledge workspace without console errors or layout overflow", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];

    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      }
    });
    page.on("pageerror", (err) => {
      pageErrors.push(err.message);
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");

    // Protected route shows Sign In until user authenticates
    await expect(page.getByRole("button", { name: /Acme Admin/i })).toBeVisible();
    await page.getByRole("button", { name: /Acme Admin/i }).click();

    await expect(page.getByRole("heading", { name: "Source Library" })).toBeVisible();
    await expect(page.locator("header").getByText("Acme Knowledge Corp")).toBeVisible();
    await expect(page.getByText("Platform Architecture Quickstart")).toBeVisible();

    // Verify dark obsidian background theme from reference UI
    const bgColor = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(bgColor).toBe("rgb(11, 14, 23)");

    // Verify zero horizontal overflow at desktop and mobile widths
    const desktopOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(desktopOverflow).toBe(false);

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByRole("button", { name: "Toggle navigation menu" })).toBeVisible();
    const mobileOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(mobileOverflow).toBe(false);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("validates file types, uploads, embeds via Ollama, inspects status, filters, and deletes", async ({
    page,
  }) => {
    const uniqueSuffix = Date.now();
    const docTitle = `Playwright RAG Policy ${uniqueSuffix}`;

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await page.getByRole("button", { name: /Acme Admin/i }).click();
    await expect(page.getByText("Platform Architecture Quickstart")).toBeVisible();

    // Client-side validation rejects unsupported extensions
    await page.locator("#document-file-input").setInputFiles({
      name: "bad-script.exe",
      mimeType: "application/octet-stream",
      buffer: Buffer.from("MZ", "ascii"),
    });
    await expect(page.getByRole("alert")).toContainText("Unsupported file format");

    // Upload valid TXT document and wait for live extraction + Ollama embedding
    await page.locator("#document-file-input").setInputFiles({
      name: `policy-${uniqueSuffix}.txt`,
      mimeType: "text/plain",
      buffer: Buffer.from(
        `Enterprise Knowledge Assistant Policy ${uniqueSuffix}.\n\n` +
          "All uploaded documents are normalized, chunked, and embedded into pgvector using nomic-embed-text.",
        "utf8",
      ),
    });

    await page.getByLabel("Document title").fill(docTitle);
    await page.getByRole("button", { name: "Upload & Index" }).click();

    // Confirm indexed banner and READY status in drawer
    await expect(page.getByRole("status")).toContainText(`Indexed "${docTitle}"`, {
      timeout: 30_000,
    });

    const drawer = page.getByRole("complementary", { name: "Document details" });
    await expect(drawer).toBeVisible();
    await expect(drawer).toContainText("Ready");
    await expect(drawer).toContainText("Completed");

    // Search filters down to the newly uploaded document
    await page.getByLabel("Search source library").fill(docTitle);
    await expect(page.locator("ul li").filter({ hasText: docTitle })).toHaveCount(1);

    // Delete and confirm cascading cleanup
    await drawer.getByRole("button", { name: "Delete" }).click();
    await drawer.getByRole("button", { name: "Confirm delete" }).click();

    await expect(page.getByRole("status")).toContainText("Document and associated chunks removed.");
    await page.getByLabel("Search source library").fill("");
    await expect(page.locator("ul li").filter({ hasText: docTitle })).toHaveCount(0);
  });

  test("navigates to System Readiness and Ask AI views cleanly", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await page.getByRole("button", { name: /Acme Admin/i }).click();

    await page.getByRole("button", { name: "Ask AI" }).click();
    await expect(page.getByRole("heading", { name: /Ask AI Workspace/i })).toBeVisible();

    await page.getByRole("button", { name: "System Readiness" }).click();
    await expect(page.getByRole("heading", { name: "System Diagnostics" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "API Liveness" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "PostgreSQL + pgvector" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Ollama Runtime" })).toBeVisible();
    await expect(page.getByText("Online").first()).toBeVisible();
    await expect(page.getByText("nomic-embed-text").first()).toBeVisible();
  });
});
