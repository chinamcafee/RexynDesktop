/** Rexyn 任务阶段；只影响 Composer 可用的权限模式与安全默认值。 */
export type RexynPhase = "project-create" | "cluster-create" | "ops";

export function resolveAllowedPermissionModes(phase: RexynPhase | undefined): ReadonlySet<string> | null {
  if (phase === "project-create") return new Set(["build", "guarded"]);
  if (phase === "cluster-create") return new Set(["build", "guarded"]);
  return null;
}
