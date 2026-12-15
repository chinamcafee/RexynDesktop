import type { NetworkPageProps } from "./contract.js";

export function emptyCapture(
  onFilterChange: NetworkPageProps["onFilterChange"],
  onTraceSelect: NetworkPageProps["onTraceSelect"],
): NetworkPageProps {
  return {
    activeTraceId: "",
    error: null,
    filter: "",
    onFilterChange,
    onTraceSelect,
    requests: [],
    status: null,
  };
}
