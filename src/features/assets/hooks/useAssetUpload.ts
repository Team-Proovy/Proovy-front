import axios from "axios";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { AssetPurpose, UploadUrlRequest } from "../types/asset";
import { getUploadUrl, uploadToS3, confirmUpload } from "../api/assetApi";
import { noteKeys } from "@/features/notes/hooks/useNotes";
import { assetKeys } from "@/features/storage/hooks/useAssets";
import { resolveUploadMimeType } from "../utils/fileValidation";
import { summarizeUploadError } from "../utils/uploadErrorMessage";

export interface UploadAssetOptions {
  purpose?: AssetPurpose;
  signal?: AbortSignal;
}

const throwIfAborted = (signal?: AbortSignal) => {
  if (signal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }
};

export const useAssetUpload = () => {
  const queryClient = useQueryClient();
  const [isUploading, setIsUploading] = useState(false); // 업로드 여부
  const [progress, setProgress] = useState(0); // 업로드 진해률(퍼센트로 나타남)

  // 파일을 업로드 시키는 함수!
  const uploadAsset = async (
    noteId: number,
    file: File,
    options?: UploadAssetOptions,
  ) => {
    const purpose: AssetPurpose = options?.purpose ?? "NOTE_ASSET";
    const signal = options?.signal;
    setIsUploading(true);
    setProgress(0);

    try {
      throwIfAborted(signal);
      const mimeType = resolveUploadMimeType(file);
      if (!mimeType) {
        throw new Error("지원하지 않는 파일 형식입니다.");
      }

      const requestParams: UploadUrlRequest = {
        noteId: noteId,
        fileName: file.name,
        mimeType,
        fileSize: file.size,
        purpose,
      };

      // 1. Presigned URL 발급 API 호출
      const uploadUrlResponse = await getUploadUrl(requestParams, signal);
      throwIfAborted(signal);
      const { uploadUrl, assetId } = uploadUrlResponse.result;

      // 2. S3에 파일 업로드 (진행률 반영, assetApi 사용)
      await uploadToS3(
        uploadUrl,
        file,
        mimeType,
        (percentage) => {
          setProgress(percentage);
        },
        signal,
      );
      throwIfAborted(signal);

      // 3. 서버에 업로드 완료 확정 알림 (assetApi 사용)
      const confirmResponse = await confirmUpload(assetId, signal);
      throwIfAborted(signal);
      console.log("✅ 업로드 확정 완료:", {
        assetId,
        purpose: confirmResponse.result.purpose ?? purpose,
        fileName: confirmResponse.result.fileName,
        ocrStatus: confirmResponse.result.ocrStatus,
        thumbnailUrl: confirmResponse.result.thumbnailUrl,
      });

      // NOTE_ASSET만 보관함/노트 자산 목록에 노출되므로 TURN_ATTACHMENT는 보관함 쿼리를 갱신하지 않는다.
      if (purpose !== "TURN_ATTACHMENT") {
        await Promise.all([
          queryClient.refetchQueries({
            queryKey: noteKeys.detail(String(noteId)),
          }),
          queryClient.refetchQueries({
            queryKey: assetKeys.storage,
          }),
        ]);
      }

      // 4. 업로드 성공 후 반환
      return confirmResponse.result;
    } catch (error) {
      if (!signal?.aborted && !axios.isCancel(error)) {
        console.error("업로드 과정 중 오류 발생:", summarizeUploadError(error));
      }
      throw error;
    } finally {
      // 5. 파일 업로드 완료 후 로딩 상태 해제
      setIsUploading(false);
    }
  };

  return { uploadAsset, isUploading, progress };
};
