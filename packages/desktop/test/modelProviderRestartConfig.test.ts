import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { NodePersonalProviderConfigRepository } from "@zcode/provider-node";
import { seedPersonalProviderConfig } from "../test/e2e/helpers/model-provider-restart-config.js";

describe("E2E Personal Provider seed", () => {
  it("keeps a custom provider across repository restarts", async () => {
    const directory = await mkdtemp(join(tmpdir(), "rexyn-provider-persist-"));
    const filePath = join(directory, "provider_config.json");
    const first = new NodePersonalProviderConfigRepository({
      filePath,
      pollingIntervalMs: false,
    });
    try {
      await seedPersonalProviderConfig(filePath, {
        id: "persisted-provider",
        label: "Persisted provider",
        apiFormat: "openai-chat-completions",
        apiKey: "persisted-key",
        baseURL: "https://provider.example.com/v1",
        models: [{ id: "persisted-model" }],
      });
    } finally {
      first.dispose();
    }
    // 重编译/重启只替换进程和产物；新 Repository 必须从同一文件恢复用户配置。
    const reopened = new NodePersonalProviderConfigRepository({
      filePath,
      pollingIntervalMs: false,
    });
    try {
      const config = await reopened.read();
      expect(config.providers.getRule("persisted-provider")?.providerName).toBe(
        "Persisted provider",
      );
      expect(config.models.getExact("persisted-provider", "persisted-model")?.enabled).toBe(true);
    } finally {
      reopened.dispose();
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("persists a disabled model without disabling its visible sibling", async () => {
    const directory = await mkdtemp(join(tmpdir(), "e2e-provider-seed-"));
    const filePath = join(directory, "provider_config.json");
    const repository = new NodePersonalProviderConfigRepository({
      filePath,
      pollingIntervalMs: false,
    });
    try {
      await seedPersonalProviderConfig(filePath, {
        id: "e2e-model-filter",
        label: "Model filter",
        apiFormat: "anthropic-messages",
        apiKey: "e2e-key",
        baseURL: "https://provider.example.com",
        models: [{ id: "visible-model" }, { id: "disabled-model", enabled: false }],
      });
      const config = await repository.read();
      expect(config.models.getExact("e2e-model-filter", "visible-model")?.enabled).toBe(true);
      expect(config.models.getExact("e2e-model-filter", "disabled-model")?.enabled).toBe(false);
    } finally {
      repository.dispose();
      await rm(directory, { recursive: true, force: true });
    }
  });
});
