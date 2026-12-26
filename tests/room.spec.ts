import { test, expect } from "@playwright/test";
test("mobile invitation opens the original room on MyBoard", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: "Mozilla/5.0 (Linux; Android 14) Chrome/125.0 Mobile Safari/537.36" });
  const page = await context.newPage();
  await page.route("https://example.supabase.co/**", route => route.fulfill({ status: 200, contentType: "application/json", body: "[]" }));
  await page.goto("/room/76de590c-8fe3-4a5a-bf9b-de1c95af3067");
  await expect(page).toHaveURL(/\?room=76de590c-8fe3-4a5a-bf9b-de1c95af3067/);
  await expect(page.locator("canvas.upper-canvas")).toHaveCount(3);
  await context.close();
});
test("independent home visits generate distinct room identifiers", async ({ browser }) => {
  const a = await browser.newPage(), b = await browser.newPage();
  await Promise.all([a.goto("/"), b.goto("/")]);
  await expect(a).toHaveURL(/\?room=[\da-f-]{36}/);
  await expect(b).toHaveURL(/\?room=[\da-f-]{36}/);
  expect(new URL(a.url()).searchParams.get("room")).not.toBe(new URL(b.url()).searchParams.get("room"));
  await a.close(); await b.close();
});

test("share dialog generates an invitation QR locally", async ({ page }) => {
  await page.route("https://example.supabase.co/**", route => route.fulfill({ status: 200, contentType: "application/json", body: "[]" }));
  await page.goto("/");
  await expect(page.locator("canvas.upper-canvas")).toHaveCount(3);
  await page.getByRole("button", { name: "More: share, privacy, save, download" }).click();
  await page.getByRole("menuitem", { name: "Share", exact: true }).click();
  await page.getByRole("button", { name: "Invitation QR code" }).click();
  await expect(page.getByRole("img", { name: "Invitation QR code" })).toHaveAttribute("src", /^data:image\/png;base64,/);
});
test("editable project import opens a separate local room", async ({ page }) => {
  await page.route("https://example.supabase.co/**", route => route.fulfill({ status: 200, contentType: "application/json", body: "[]" }));
  await page.goto("/");
  await expect(page.locator("canvas.upper-canvas")).toHaveCount(3);
  const original = new URL(page.url()).searchParams.get("room");
  const data = { format: "myboard", version: 1, name: "QA import", snapshot: {
    canvasWidth: 653, canvasHeight: 800, imgLayer: { objects: [] }, textLayer: { objects: [] },
    drawLayer: { objects: [{ type: "Path", path: [["M", 40, 50], ["L", 350, 500]], stroke: "#FF0000", strokeWidth: 6, fill: "transparent" }] },
  }};
  page.on("dialog", dialog => dialog.accept());
  await page.locator('input[accept=".myboard,application/json"]').setInputFiles({
    name: "test.myboard", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(data)),
  });
  await expect.poll(() => new URL(page.url()).searchParams.get("room")).not.toBe(original);
  await expect(page.locator("canvas.upper-canvas")).toHaveCount(3);
  // The new room persists on reload.
  const newRoom = new URL(page.url()).searchParams.get("room");
  await page.reload();
  await expect(page.locator("canvas.upper-canvas")).toHaveCount(3);
  expect(new URL(page.url()).searchParams.get("room")).toBe(newRoom);
});
