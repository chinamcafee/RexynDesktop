import { z } from "zod";
import { toToolJsonSchema } from "./json-schema.js";

export const REXYN_ACCESS_ACTIONS = [
  "list",
  "preview",
  "open",
  "status",
  "inspect",
  "release",
] as const;
export type RexynAccessAction = (typeof REXYN_ACCESS_ACTIONS)[number];

// IDs and protocol labels are opaque. Never accept client-supplied URLs,
// commands, approval references, credentials or private material.
const ref = z.string().regex(/^(?!\.{1,2}$)[A-Za-z0-9_:@.-]{1,128}$/u);
const positive = z.number().int().positive();
const action = z.enum(["service.health", "cluster.nodes.summary"]);
const goal = { project_id: ref, environment_id: ref };
const lease = { lease_id: ref, generation: positive.optional() };
const select = z.strictObject({
  ...goal,
  entry_id: ref.optional(),
  lease_id: ref.optional(),
  generation: positive.optional(),
});
const inputs = {
  list: z.strictObject(goal),
  preview: select,
  open: select.extend({ handoff_id: ref.optional() }),
  status: z.strictObject({ ...goal, lease_id: ref.optional(), generation: positive.optional() }),
  inspect: z.strictObject({ ...goal, ...lease, action: action.optional() }),
  release: z.strictObject({ ...goal, ...lease, scope: z.enum(["binding", "lease"]).optional() }),
};
export type RexynAccessInput = z.infer<(typeof inputs)[keyof typeof inputs]>;
const level = z.enum(["transport", "service", "operation", "unknown"]);
const iso = z.iso.datetime({ offset: true });
const delegated = z.object({
  entryId: ref,
  leaseId: ref,
  bindingId: ref,
  version: positive,
  bindingVersion: positive,
  generation: positive,
  protocol: z.enum([
    "kubernetes",
    "web",
    "http",
    "headlamp",
    "grafana",
    "registry",
    "redis",
    "mysql",
    "postgres",
    "tcp",
  ]),
  state: z.literal("ready"),
  expiresAt: iso,
  verifiedLevel: level,
  allowClose: z.boolean(),
});
const counts = z.object({
  total: z.number().int().nonnegative(),
  ready: z.number().int().nonnegative(),
  notReady: z.number().int().nonnegative(),
});
export const RexynAccessOutputSchema = z.object({
  kind: z.literal("rexyn.access.v1"),
  tool: z.enum(REXYN_ACCESS_ACTIONS),
  projectId: ref,
  environmentId: ref,
  operationId: ref,
  sessionId: z.string().regex(/^agent-[a-f0-9]{16}$/u),
  observedAt: iso,
  expiresAt: iso.optional(),
  entryId: ref.optional(),
  leaseId: ref.optional(),
  generation: positive.optional(),
  bindingId: ref.optional(),
  previewId: ref.optional(),
  state: z.enum(["ready", "verified", "delegation_required", "pending_review", "closed", "detached"]),
  items: z.array(delegated).max(100).optional(),
  lease: delegated.optional(),
  action: action.optional(),
  result: z.union([counts, z.object({ verifiedLevel: level })]).optional(),
  detached: z.literal(true).optional(),
  closed: z.literal(true).optional(),
});
export type RexynAccessOutput = z.infer<typeof RexynAccessOutputSchema>;
const outputSchema = toToolJsonSchema(RexynAccessOutputSchema);
export function rexynAccessSchema(verb: RexynAccessAction) {
  const runtimeInputSchema = inputs[verb];
  return {
    runtimeInputSchema,
    inputSchema: toToolJsonSchema(runtimeInputSchema),
    runtimeOutputSchema: RexynAccessOutputSchema,
    outputSchema,
  };
}
