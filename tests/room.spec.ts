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
