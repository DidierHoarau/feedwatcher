import { ConfigGet } from "../Config";
import { SourceGetHealth, SourceHealth } from "../model/SourceHealth";

// Single mapping from a source's persisted info to the API health field.
export function SourceHealthForInfo(info: any, config?: any): SourceHealth {
  const effectiveConfig = config ?? ConfigGet();
  return SourceGetHealth(
    info,
    effectiveConfig.SOURCE_STALE_THRESHOLD,
    effectiveConfig.SOURCE_ERROR_THRESHOLD,
  );
}
