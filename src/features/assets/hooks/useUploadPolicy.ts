import { useQuery } from "@tanstack/react-query";
import { getUploadPolicy } from "../api/assetApi";
import type { UploadPolicyResponseData } from "../types/asset";
import { normalizeUploadPolicy } from "../utils/fileValidation";

export const uploadPolicyQueryKey = ["assets", "upload-policy"] as const;

/**
 * Server 공개 업로드 정책(`GET /api/assets/upload-policy`) 조회 훅.
 * 조회 전·실패 또는 일부 필드 누락 시 `normalizeUploadPolicy`로 단일 기준 기본값을 보완한다.
 */
export const useUploadPolicy = (): UploadPolicyResponseData => {
  const { data } = useQuery({
    queryKey: uploadPolicyQueryKey,
    queryFn: async () => {
      const response = await getUploadPolicy();
      return normalizeUploadPolicy(response.result);
    },
    staleTime: 1000 * 60 * 5,
    gcTime: 1000 * 60 * 15,
    refetchOnWindowFocus: false,
    retry: 1,
  });

  return normalizeUploadPolicy(data);
};
