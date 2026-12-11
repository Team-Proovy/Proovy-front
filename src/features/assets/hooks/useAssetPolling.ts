import { useQuery } from "@tanstack/react-query";
import { getAssetDetail } from "../api/assetApi";
import type { AssetDetailResponseData } from "../types/asset";
import { isAssetIndexing } from "../utils/indexStatus";
import { assetKeys } from "@/features/storage/hooks/useAssets";

/**
 * 단일 자산의 색인 상태(`indexStatus`) React Query 폴링 훅.
 * `INDEXING` 상태일 때만 폴링하고, `READY`·`READY_WITH_LIMITATIONS`·`FAILED`·`NOT_INDEXED`·비대상이면 중단한다.
 */
export const useAssetPolling = (assetId: number | null, interval = 2000) => {
  const query = useQuery<AssetDetailResponseData>({
    queryKey: assetId !== null ? assetKeys.detail(assetId) : ["assets", "idle"],
    queryFn: async () => {
      const response = await getAssetDetail(assetId!);
      return response.result;
    },
    enabled: assetId !== null && assetId > 0,
    refetchInterval: (q) => (isAssetIndexing(q.state.data) ? interval : false),
    refetchOnWindowFocus: false,
  });

  const asset = query.data ?? null;
  return {
    asset,
    isProcessing: isAssetIndexing(asset),
    isLoading: query.isLoading,
    error: query.error ? "자산 정보를 불러오는 중 오류가 발생했다." : null,
  };
};
