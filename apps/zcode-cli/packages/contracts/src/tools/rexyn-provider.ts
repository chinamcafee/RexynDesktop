import { z } from "zod";
import { toToolJsonSchema } from "./json-schema.js";

export const REXYN_PROVIDER_STATUS_TOOL_NAME = "RexynProviderStatus";

/**
 * Secret-free provider credential status. The model must call this before
 * asking a user to create an API credential or choosing console fallback.
 */
export const RexynProviderStatusInputSchema = z.object({}).strict();
export type RexynProviderStatusInput = z.infer<typeof RexynProviderStatusInputSchema>;
export const RexynProviderStatusInputJsonSchema = toToolJsonSchema(RexynProviderStatusInputSchema);
export const RexynProviderStatusRuntimeInputSchema = RexynProviderStatusInputSchema;

export const RexynProviderCredentialSchema = z
  .object({
    id: z.string(),
    label: z.string(),
    status: z.string(),
    configured: z.boolean(),
    source: z.string(),
    can_create: z.boolean(),
    file_path: z.string().optional(),
    note: z.string().optional(),
  })
  .passthrough();

export const RexynProviderStatusOutputSchema = z
  .object({
    credentials: z.array(RexynProviderCredentialSchema),
    error: z.string().optional(),
  })
  .passthrough();
export type RexynProviderStatusOutput = z.infer<typeof RexynProviderStatusOutputSchema>;
export const RexynProviderStatusOutputJsonSchema = toToolJsonSchema(RexynProviderStatusOutputSchema);
export const RexynProviderStatusRuntimeOutputSchema = RexynProviderStatusOutputSchema;
