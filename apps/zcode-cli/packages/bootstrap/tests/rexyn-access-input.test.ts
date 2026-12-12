import { describe, expect, it } from "vitest";
import { REXYN_DESKTOP_INPUT } from "@zcode/contracts";
import type { CommandEnvelope } from "@zcode/shared/zcode-protocol-v4";
import {
  inputIntentMetadata,
  inputIntentMetadataFromCanonical,
} from "../src/zcode-protocol-v4/commands/input-intent.js";

describe("Rexyn access input admission", () => {
  it.each(["createSession", "sendText"] as const)(
    "trusts only the current Host envelope for %s, including reconnect and retry",
    (type) => {
      const command: CommandEnvelope = {
        type,
        commandId: "cmd",
        sessionId: type === "createSession" ? null : "s",
        issuedAt: 0,
        clientId: "app",
        payload: { inputOrigin: "desktop" },
      };
      const options = {
        text: "test",
        requestedDelivery: "startNow" as const,
        inputOrigin: "desktop" as const,
      };
      const live = inputIntentMetadata({ ...command, inputOrigin: "desktop" }, options);
      const stale = inputIntentMetadata(command, options);
      expect(live[REXYN_DESKTOP_INPUT]).toBe(true);
      expect(stale[REXYN_DESKTOP_INPUT]).toBeUndefined();
      expect(JSON.parse(JSON.stringify(live))).toEqual(JSON.parse(JSON.stringify(stale)));
      for (const source of [command, { ...command, inputOrigin: "mobile" as const }]) {
        expect(
          inputIntentMetadataFromCanonical(source, {
            ...live,
            text: "retry",
            kind: "sendText",
          })[REXYN_DESKTOP_INPUT],
        ).toBeUndefined();
      }
    },
  );
});
