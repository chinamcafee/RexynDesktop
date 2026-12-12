import { describe, expect, it } from "vitest";
import { toolResultDisplayPayloadSchema } from "@zcode/contracts";
import { createToolResultDisplay } from "../src/tool/executor/result-display.js";
const base = {
  stdout: "head",
  stderr: "",
  interrupted: false,
  isImage: false,
  status: "completed",
};
describe("Bash result display", () => {
  it("preserves the bounded head, actual truncation and canonical file path", () => {
    const display = createToolResultDisplay("Bash", {
      ...base,
      stdout: "x".repeat(30000),
      stdoutTruncated: true,
      persistedOutputPath: "/中文 空格/output.log",
    });
    expect(display).toEqual({
      kind: "bash_output",
      output: "x".repeat(30000),
      truncated: true,
      outputPath: "/中文 空格/output.log",
    });
    expect(toolResultDisplayPayloadSchema.parse(display)).toEqual(display);
  });
  it("retains small-output and background/image rendering without introducing a display", () => {
    for (const output of [
      base,
      { ...base, stdout: "x".repeat(30000), stdoutTruncated: false },
      { ...base, status: "backgrounded", persistedOutputPath: "/file" },
      { ...base, isImage: true, persistedOutputPath: "/file" },
    ]) {
      expect(createToolResultDisplay("Bash", output)).toBeUndefined();
    }
  });
  it("shows truncation without promising a file after output-limit cleanup", () => {
    expect(
      createToolResultDisplay("Bash", { ...base, stdoutTruncated: true, stderr: "killed" }),
    ).toEqual({ kind: "bash_output", output: "head\nkilled", truncated: true });
  });
  it("preserves a desktop preview inside the fork's independent UTF-8 display limit", () => {
    const stdout = "中".repeat(60_000);
    const display = createToolResultDisplay("Bash", { ...base, stdout, persistedOutputPath: "/file" });
    expect(display).toMatchObject({kind:"bash_output",output:stdout,truncated:false});
  });
  it("bounds display independently of an oversized or multibyte handler result", () => {
    const display = createToolResultDisplay("Bash", {
      ...base,
      stdout: "中".repeat(3_333_334),
      persistedOutputPath: "/file",
    });
    if (display?.kind !== "bash_output") throw new Error("missing display");
    expect(display.truncated).toBe(true);
    // 10,000,000 bytes cut into the last three-byte character.
    expect(Buffer.byteLength(display.output)).toBe(9_999_999);
    expect(display.output).not.toContain("�");
  });
});
