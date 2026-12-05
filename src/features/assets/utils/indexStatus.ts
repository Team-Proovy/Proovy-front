/**
 * Note Asset PDF 색인 상태 유틸리티 (Task 2.25 / 2.27).
 *
 * Server DTO의 `indexStatus`, `indexedPages`, `totalPages`를 소비해
 * React Query 폴링 조건과 화면 표시 문구를 일관되게 계산한다.
 */

export const ASSET_INDEX_STATUSES = [
  "NOT_INDEXED",
  "INDEXING",
  "READY",
  "READY_WITH_LIMITATIONS",
  "FAILED",
] as const;

export type AssetIndexStatus = (typeof ASSET_INDEX_STATUSES)[number];

export interface AssetIndexProgress {
  indexStatus?: AssetIndexStatus | string | null;
  indexedPages?: number | null;
  totalPages?: number | null;
}

export const normalizeIndexStatus = (
  status: string | null | undefined,
): AssetIndexStatus | null => {
  if (!status) return null;
  const upper = status.toUpperCase();
  return (ASSET_INDEX_STATUSES as readonly string[]).includes(upper)
    ? (upper as AssetIndexStatus)
    : null;
};

/** `INDEXING` 상태일 때만 활성 폴링 대상이다. (`NOT_INDEXED`·terminal·비대상은 폴링하지 않는다.) */
export const isAssetIndexing = (
  asset: AssetIndexProgress | null | undefined,
): boolean => normalizeIndexStatus(asset?.indexStatus) === "INDEXING";

/** 색인 상태 배지/진행 문구. `READY`·`NOT_INDEXED`·비대상(null)은 null을 반환한다. */
export const formatAssetIndexStatusLabel = (
  asset: AssetIndexProgress,
): string | null => {
  const status = normalizeIndexStatus(asset.indexStatus);
  switch (status) {
    case "INDEXING": {
      const total = asset.totalPages;
      if (typeof total === "number" && total > 0) {
        const indexed = Math.max(0, Math.min(asset.indexedPages ?? 0, total));
        return `분석 중 ${indexed}/${total}쪽`;
      }
      return "분석 중...";
    }
    case "READY_WITH_LIMITATIONS":
      return "일부 페이지 제한";
    case "FAILED":
      return "실패";
    case "READY":
    case "NOT_INDEXED":
    case null:
      return null;
  }
};
