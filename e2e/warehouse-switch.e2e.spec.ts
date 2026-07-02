import { expect, test } from "@playwright/test";

const mockWarehouses = [
  {
    id: "wh-alpha",
    code: "ALPHA",
    name: "Warehouse Alpha",
    city: "Sao Paulo",
    state: "SP",
    address: "Rua Um, 100",
    isActive: true,
    createdAt: "2026-01-01T10:00:00.000Z",
    updatedAt: "2026-01-01T10:00:00.000Z",
  },
  {
    id: "wh-beta",
    code: "BETA",
    name: "Warehouse Beta",
    city: "Campinas",
    state: "SP",
    address: "Rua Dois, 200",
    isActive: true,
    createdAt: "2026-01-02T10:00:00.000Z",
    updatedAt: "2026-01-02T10:00:00.000Z",
  },
];

test.describe("Warehouse Switch E2E", () => {
  test("troca de warehouse e persiste a seleção via sessão (auth/me)", async ({
    page,
  }) => {
    const switchWarehousePayloads: string[] = [];
    // Mirrors the backend: switch-warehouse re-scopes the session token, and the
    // frontend rehydrates the active warehouse from auth/me on (re)load.
    let currentWarehouseId: string | null = null;

    await page.route("**/api/warehouses", async (route) => {
      if (route.request().method() !== "GET") {
        await route.continue();
        return;
      }

      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ success: true, data: mockWarehouses }),
      });
    });

    await page.route("**/api/auth/me", async (route) => {
      if (route.request().method() !== "GET") {
        await route.continue();
        return;
      }

      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          success: true,
          data: {
            id: "user-e2e",
            tenantId: "tenant-e2e",
            email: "e2e@stockshift.test",
            fullName: "E2E User",
            mustChangePassword: false,
            roles: ["ADMIN"],
            permissions: ["*"],
            warehouseId: currentWarehouseId,
          },
        }),
      });
    });

    await page.route("**/api/auth/switch-warehouse", async (route) => {
      if (route.request().method() !== "POST") {
        await route.continue();
        return;
      }

      const payload = route.request().postData() ?? "";
      switchWarehousePayloads.push(payload);
      try {
        const parsed = JSON.parse(payload) as { warehouseId?: string };
        currentWarehouseId = parsed.warehouseId ?? currentWarehouseId;
      } catch {
        // keep previous warehouse if the payload can't be parsed
      }

      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ success: true, message: "Warehouse alterado" }),
      });
    });

    const selectWarehouse = async (name: string) => {
      await page.goto("/warehouses");
      await expect(page.getByRole("heading", { name: "Armazéns" })).toBeVisible();

      const switchResponse = page.waitForResponse(
        (response) =>
          response.url().includes("/auth/switch-warehouse") &&
          response.request().method() === "POST",
      );
      await page.getByRole("heading", { name }).click();
      await switchResponse;
      await expect(page).toHaveURL(/\/sales$/, { timeout: 15_000 });
    };

    await selectWarehouse(mockWarehouses[0].name);
    // Reabrir o app (reload) NÃO deve exigir escolher o armazém de novo:
    // a seleção sobrevive porque vem da sessão, não do storage do cliente.
    await page.reload();
    await expect(page).toHaveURL(/\/sales$/, { timeout: 15_000 });

    await selectWarehouse(mockWarehouses[1].name);
    await page.reload();
    await expect(page).toHaveURL(/\/sales$/, { timeout: 15_000 });

    const payloadWarehouseIds = switchWarehousePayloads.flatMap((payload) => {
      try {
        const parsed = JSON.parse(payload) as { warehouseId?: string };
        return parsed.warehouseId ? [parsed.warehouseId] : [];
      } catch {
        return [];
      }
    });

    expect(payloadWarehouseIds).toContain(mockWarehouses[0].id);
    expect(payloadWarehouseIds).toContain(mockWarehouses[1].id);
    expect(currentWarehouseId).toBe(mockWarehouses[1].id);
  });
});
