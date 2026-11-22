import { useQuery } from "@tanstack/react-query";
import { getUploadPolicy } from "../api/assetApi";
import type { UploadPolicyResponseData } from "../types/asset";
import { DEFAULT_UPLOAD_POLICY } from "../utils/fileValidation";

export const uploadPolicyQueryKey = ["assets", "upload-policy"] as const;

/**
 * Server 공개 업로드 정책(`GET /api/assets/upload-policy`) 조회 훅.
 * 조회 전·실패 시에는 Server 단일 기준과 동일한 `DEFAULT_UPLOAD_POLICY`를 사용한다.
 */
export const useUploadPolicy = (): UploadPolicyResponseData => {
  const { data } = useQuery({
    queryKey: uploadPolicyQueryKey,
    queryFn: async () => {
      const response = await getUploadPolicy();
      return response.result;
    },
    staleTime: 1000 * 60 * 5,
    gcTime: 1000 * 60 * 15,
    refetchOnWindowFocus: false,
    retry: 1,
  });

  return data ?? DEFAULT_UPLOAD_POLICY;
};
