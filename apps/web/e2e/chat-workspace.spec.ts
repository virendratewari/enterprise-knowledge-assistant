import { expect, test } from "@playwright/test";

test.describe("Ask AI Chat Workspace & SSE Streaming E2E", () => {
  test("creates session, streams grounded answer, inspects citations, jumps to Source Library, and persists across reload", async ({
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

    const uniqueSuffix = Date.now();
    const docTitle = `Playwright Benefits Guide ${uniqueSuffix}`;

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await page.getByRole("button", { name: /Acme Admin/i }).click();

    // Upload and index a temporary document with distinct numeric facts
    await expect(page.getByRole("heading", { name: "Source Library" })).toBeVisible();
    await page.locator("#document-file-input").setInputFiles({
      name: `benefits-${uniqueSuffix}.txt`,
      mimeType: "text/plain",
      buffer: Buffer.from(
        `${docTitle}.\nEvery full-time engineer receives a $1250 annual home office stipend and a $2400 conference learning budget.`,
        "utf8",
      ),
    });
    await page.getByLabel("Document title").fill(docTitle);
    await page.getByRole("button", { name: "Upload & Index" }).click();
    await expect(page.getByRole("status")).toContainText(`Indexed "${docTitle}"`, {
      timeout: 30_000,
    });

    // Switch to Ask AI Workspace and wait for initial session list to settle
    await page.getByRole("button", { name: "Ask AI" }).click();
    await expect(page.getByRole("heading", { name: "Ask AI Workspace" })).toBeVisible();
    const sessionsSidebar = page.locator('aside[aria-label="Chat sessions"]');
    await expect(sessionsSidebar.getByText("Loading conversations...")).toBeHidden();

    // Verify dark obsidian theme and zero horizontal overflow on desktop & mobile
    const bgColor = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(bgColor).toBe("rgb(11, 14, 23)");
    const desktopOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(desktopOverflow).toBe(false);

    // Create an isolated session so existing workspace chats remain untouched
    const initialCount = await sessionsSidebar.locator("ul li").count();
    await page.getByRole("button", { name: "New Chat" }).click();
    await expect(sessionsSidebar.locator("ul li")).toHaveCount(initialCount + 1);

    // Ask question -> wait for full SSE stream completion ("done" persists to PostgreSQL)
    await page
      .locator("#chat-query-input")
      .fill("What is the annual home office stipend and conference learning budget?");
    await page.getByRole("main").getByRole("button", { name: "Ask AI", exact: true }).click();

    const thread = page.locator('section[aria-label="Conversation thread"]');
    await expect(thread).toContainText(/1,?250/, { timeout: 60_000 });
    await expect(thread).toContainText(/2,?400/);
    await expect(thread.getByText("Streaming...")).toBeHidden({ timeout: 30_000 });

    // Inspect clicked citation card in right-hand Sources panel
    const sourcesPanel = page.locator('aside[aria-label="Source citations"]');
    await expect(sourcesPanel).toContainText(docTitle);
    await sourcesPanel.locator("ul li button").first().click();

    const detailBox = sourcesPanel.locator('div[aria-label="Selected citation detail"]');
    await expect(detailBox).toBeVisible();
    await expect(detailBox).toContainText(docTitle);

    // Jump from citation back to Source Library details drawer
    await detailBox.getByRole("button", { name: "Open in Source Library" }).click();
    const drawer = page.getByRole("complementary", { name: "Document details" });
    await expect(drawer).toBeVisible();
    await expect(drawer).toContainText(docTitle);

    // Reload browser and confirm chat session & message history persisted
    await page.reload();
    await page.getByRole("button", { name: "Ask AI" }).click();
    await expect(sessionsSidebar.getByText("Loading conversations...")).toBeHidden();
    await expect(sessionsSidebar.locator("ul li").first()).toBeVisible();
    await expect(thread).toContainText(/1,?250/);

    // Verify mobile responsiveness with zero horizontal overflow
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByRole("heading", { name: "Ask AI Workspace" })).toBeVisible();
    const mobileOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(mobileOverflow).toBe(false);

    // Clean up: delete only our newly created test session & test document
    await page.setViewportSize({ width: 1280, height: 800 });
    await sessionsSidebar.locator('button[aria-label^="Delete session"]').first().click();
    await expect(sessionsSidebar.locator("ul li")).toHaveCount(initialCount);

    await page.getByRole("button", { name: "Source Library" }).click();
    await page
      .locator("ul li")
      .filter({ hasText: docTitle })
      .getByRole("button", { name: "Details" })
      .click();
    await drawer.getByRole("button", { name: "Delete" }).click();
    await drawer.getByRole("button", { name: "Confirm delete" }).click();
    await expect(page.getByRole("status")).toContainText("Document and associated chunks removed.");

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  }, 90_000);

  test("displays recoverable error alert cleanly when chat streaming fails", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await page.getByRole("button", { name: /Acme Admin/i }).click();
    await page.getByRole("button", { name: "Ask AI" }).click();

    const sessionsSidebar = page.locator('aside[aria-label="Chat sessions"]');
    await expect(sessionsSidebar.getByText("Loading conversations...")).toBeHidden();
    const initialCount = await sessionsSidebar.locator("ul li").count();

    await page.getByRole("button", { name: "New Chat" }).click();
    await expect(sessionsSidebar.locator("ul li")).toHaveCount(initialCount + 1);

    await page.route("**/api/chat/*/messages", async (route) => {
      if (route.request().method() === "POST") {
        await route.fulfill({
          status: 502,
          contentType: "application/json",
          body: JSON.stringify({
            success: false,
            error: {
              code: "LLM_GENERATION_FAILED",
              message: "Simulated Ollama timeout",
            },
            timestamp: new Date().toISOString(),
          }),
        });
        return;
      }
      await route.continue();
    });

    await page.locator("#chat-query-input").fill("Will this recover cleanly?");
    await page.getByRole("main").getByRole("button", { name: "Ask AI", exact: true }).click();

    await expect(page.getByRole("alert")).toContainText("Simulated Ollama timeout");

    // Cleanup session
    await sessionsSidebar.locator('button[aria-label^="Delete session"]').first().click();
    await expect(sessionsSidebar.locator("ul li")).toHaveCount(initialCount);
  });
});
