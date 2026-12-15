import type { NetworkCaptureStatus, NetworkRequestRecord } from "../shared.js";

/** 请求列表由宿主更新，视图只上报明确的筛选和选择。 */
export interface NetworkPageProps {
  activeTraceId: string;
  error: string | null;
  filter: string;
  onFilterChange: (value: string) => void;
  onTraceSelect: (traceId: string) => void;
  requests: NetworkRequestRecord[];
  status: NetworkCaptureStatus | null;
}
