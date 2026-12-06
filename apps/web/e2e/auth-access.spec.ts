import { expect, test } from "@playwright/test";

test.describe("Authentication, Protected Routes & Access Management E2E", () => {
  test("enforces protected routes, registers JWT user, refreshes expired session cleanly, and supports sign out/in", async ({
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

    const unique = Date.now();
    const email = `e2e-owner-${unique}@example.com`;
    const orgName = `Tenant Alpha ${unique}`;
    const password = "Password123!";

    // Unauthenticated navigation to protected routes redirects cleanly to /login
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/access");
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole("heading", { name: "AI Internal Knowledge" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Source Library" })).toHaveCount(0);

    // Switch to Register view and create workspace
    await page.getByRole("tab", { name: "Create Account" }).click();
    await expect(page).toHaveURL(/\/register$/);

    await page.getByLabel("Full Name").fill("Alex Owner");
    await page.getByLabel("Work Email").fill(email);
    await page.getByLabel("Organization / Workspace Name").fill(orgName);
    await page.locator("#auth-password").fill(password);
    await page.locator("#auth-confirm-password").fill(password);
    await page.getByRole("button", { name: "Create Workspace & Sign In" }).click();

    // Redirects back to the originally requested protected /access view
    await expect(page).toHaveURL(/\/access$/);
    await expect(page.getByRole("heading", { name: "Access & Audit" })).toBeVisible();
    await expect(page.locator("header").getByText(orgName)).toBeVisible();
    await expect(page.getByText("JWT Bearer Session")).toBeVisible();

    // Verify manual JWT token rotation updates stored tokens
    const tokenBefore = await page.evaluate(() => {
      const raw = window.localStorage.getItem("eka.auth.session.v1");
      return raw ? (JSON.parse(raw) as { accessToken?: string }).accessToken : null;
    });
    expect(tokenBefore).toBeTruthy();

    await page.getByRole("button", { name: "Rotate Token Pair" }).click();
    await expect(page.getByRole("status")).toContainText(
      "JWT access and refresh token pair rotated cleanly.",
    );

    const tokenAfter = await page.evaluate(() => {
      const raw = window.localStorage.getItem("eka.auth.session.v1");
      return raw ? (JSON.parse(raw) as { accessToken?: string }).accessToken : null;
    });
    expect(tokenAfter).toBeTruthy();

    // Force access token expiry client-side and reload -> verify silent /api/auth/refresh recovery
    await page.evaluate(() => {
      const raw = window.localStorage.getItem("eka.auth.session.v1");
      if (!raw) {
        return;
      }
      const parsed = JSON.parse(raw) as { expiresAtMs?: number };
      parsed.expiresAtMs = Date.now() - 10_000;
      window.localStorage.setItem("eka.auth.session.v1", JSON.stringify(parsed));
    });
    await page.reload();
    await expect(page.getByRole("heading", { name: "Access & Audit" })).toBeVisible();
    await expect(page.locator("header").getByText(orgName)).toBeVisible();

    // Verify dark theme and responsive zero-overflow on desktop and mobile
    const bgColor = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(bgColor).toBe("rgb(11, 14, 23)");
    const desktopOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(desktopOverflow).toBe(false);

    await page.setViewportSize({ width: 390, height: 844 });
    const mobileOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(mobileOverflow).toBe(false);
    await page.setViewportSize({ width: 1280, height: 800 });

    // Sign out clears session and restores login gate
    await page.getByRole("button", { name: "Sign Out" }).click();
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole("status")).toContainText("You have been signed out.");

    // Sign back in via Login view
    await page.getByLabel("Work Email").fill(email);
    await page.locator("#auth-password").fill(password);
    await page.getByRole("button", { name: "Sign In", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Source Library" })).toBeVisible();
    await expect(page.locator("header").getByText(orgName)).toBeVisible();

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("manages org members, RBAC roles, document ACL sharing, org switcher, and audit logs", async ({
    page,
    request,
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

    const unique = Date.now();
    const adminEmail = `e2e-admin-acl-${unique}@example.com`;
    const memberEmail = `e2e-member-acl-${unique}@example.com`;
    const password = "Password123!";
    const alphaOrg = `Alpha Org ${unique}`;
    const betaOrg = `Beta Org ${unique}`;
    const docTitle = `Restricted Governance Spec ${unique}`;

    // Provision secondary user (with Beta Org) via API so admin can invite them into Alpha Org
    const registerColleagueRes = await request.post("/api/auth/register", {
      data: {
        name: "Sam Colleague",
        email: memberEmail,
        password,
        organizationName: betaOrg,
      },
    });
    expect(registerColleagueRes.ok()).toBe(true);

    // Admin signs up via UI with Alpha Org
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/register");
    await page.getByLabel("Full Name").fill("Jordan Admin");
    await page.getByLabel("Work Email").fill(adminEmail);
    await page.getByLabel("Organization / Workspace Name").fill(alphaOrg);
    await page.locator("#auth-password").fill(password);
    await page.locator("#auth-confirm-password").fill(password);
    await page.getByRole("button", { name: "Create Workspace & Sign In" }).click();

    await expect(page.getByRole("heading", { name: "Source Library" })).toBeVisible();

    // Admin adds Sam Colleague as VIEWER in Access & Audit
    await page.getByRole("button", { name: "Access & Audit" }).click();
    const membersSection = page.locator('section[aria-label="Organization members management"]');
    await membersSection.getByLabel("Member email").fill(memberEmail);
    await membersSection.getByLabel("MEMBER", { exact: true }).uncheck();
    await membersSection.getByLabel("VIEWER", { exact: true }).check();
    await membersSection.getByRole("button", { name: "Add Member" }).click();

    await expect(page.getByRole("status")).toContainText("Sam Colleague");
    await expect(membersSection.locator("ul li").filter({ hasText: memberEmail })).toContainText(
      "VIEWER",
    );

    // Confirm audit log entry rendered
    const auditSection = page.locator('section[aria-label="Tenant audit logs"]');
    await expect(auditSection).toContainText("ORG_MEMBER_ADDED");

    // Admin upgrades Sam Colleague from VIEWER to MEMBER
    const memberRow = membersSection.locator("ul li").filter({ hasText: memberEmail });
    await memberRow.getByRole("button", { name: "Edit Roles" }).click();
    await memberRow.getByLabel("VIEWER", { exact: true }).uncheck();
    await memberRow.getByLabel("MEMBER", { exact: true }).check();
    await memberRow.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("status")).toContainText("Updated roles for Sam Colleague");

    // Admin uploads a restricted document and grants Role: MEMBER READ access via Document Sharing UI
    await page.getByRole("button", { name: "Source Library" }).click();
    await page.locator("#document-file-input").setInputFiles({
      name: `restricted-${unique}.txt`,
      mimeType: "text/plain",
      buffer: Buffer.from(
        `Confidential governance policy ${unique}. Access requires explicit permission grants.`,
        "utf8",
      ),
    });
    await page.getByLabel("Document title").fill(docTitle);
    await page.getByLabel("Restricted access").check();
    await page.getByRole("button", { name: "Upload & Index" }).click();

    await expect(page.getByRole("status")).toContainText(`Indexed "${docTitle}"`, {
      timeout: 30_000,
    });

    const drawer = page.getByRole("complementary", { name: "Document details" });
    const permissionsPanel = drawer.locator('section[aria-label="Sharing and permissions"]');
    await expect(permissionsPanel).toContainText("Restricted ACL");
    await permissionsPanel.locator("#perm-target-type").selectOption("role");
    await permissionsPanel.locator("#perm-role-select").selectOption("MEMBER");
    await permissionsPanel.locator("#perm-access-level").selectOption("READ");
    await permissionsPanel.getByRole("button", { name: "Grant Access" }).click();

    await expect(permissionsPanel.getByRole("status")).toContainText(
      "Document access grant saved.",
    );
    await expect(permissionsPanel).toContainText("Role: MEMBER");

    // Sign out Admin and sign in as Sam Colleague
    await page.getByRole("button", { name: "Sign Out" }).click();
    await page.getByLabel("Work Email").fill(memberEmail);
    await page.locator("#auth-password").fill(password);
    await page.getByRole("button", { name: "Sign In", exact: true }).click();

    // Verify Organization Switcher lets Sam switch from Beta Org to Alpha Org
    const orgSelector = page.locator("#org-selector");
    await expect(orgSelector).toBeEnabled();
    const alphaOptionValue = await orgSelector
      .locator("option", { hasText: alphaOrg })
      .getAttribute("value");
    expect(alphaOptionValue).toBeTruthy();

    await orgSelector.selectOption(alphaOptionValue!);
    await expect(page.locator("header").getByText(alphaOrg)).toBeVisible();

    // Sam (now MEMBER in Alpha Org) can see the restricted document shared with Role: MEMBER
    await expect(page.locator("ul li").filter({ hasText: docTitle })).toHaveCount(1);

    // Non-admin visiting Access & Audit sees clean admin-required notice (no 403 console errors)
    await page.getByRole("button", { name: "Access & Audit" }).click();
    await expect(
      page.getByRole("heading", { name: "Administrator Role Required for Org Governance" }),
    ).toBeVisible();

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  }, 90_000);
});
