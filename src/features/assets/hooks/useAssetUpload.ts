import axios from "axios";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { AssetPurpose, UploadUrlRequest } from "../types/asset";
import {
  getUploadUrl,
  uploadToS3,
  confirmUpload,
  getAssetDetail,
} from "../api/assetApi";
import { noteKeys } from "@/features/notes/hooks/useNotes";
import { assetKeys } from "@/features/storage/hooks/useAssets";
import { resolveUploadMimeType } from "../utils/fileValidation";
import { summarizeUploadError } from "../utils/uploadErrorMessage";

export interface UploadAssetOptions {
  purpose?: AssetPurpose;
  signal?: AbortSignal;
  /** 이미 S3 PUT까지 완료된 자산 ID (confirm 응답 유실 시 재확정/상세 조회 복구용) */
  resumeAssetId?: number;
  /** S3 PUT 완료 직후 발급된 assetId 알림 */
  onS3Uploaded?: (assetId: number) => void;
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

      let assetId = options?.resumeAssetId;
      if (assetId == null) {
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
        assetId = uploadUrlResponse.result.assetId;

        // 2. S3에 파일 업로드 (진행률 반영, assetApi 사용)
        await uploadToS3(
          uploadUrlResponse.result.uploadUrl,
          file,
          mimeType,
          (percentage) => {
            setProgress(percentage);
          },
          signal,
        );
        throwIfAborted(signal);
        options?.onS3Uploaded?.(assetId);
      } else {
        setProgress(100);
      }

      // 3. 서버에 업로드 완료 확정 알림 (응답 유실 후 재호출 시 ASSET4091이면 상세 조회로 복구)
      let confirmResult;
      try {
        const confirmResponse = await confirmUpload(assetId, signal);
        confirmResult = confirmResponse.result;
      } catch (confirmError) {
        const errorCode =
          axios.isAxiosError(confirmError) &&
          typeof confirmError.response?.data?.code === "string"
            ? confirmError.response.data.code
            : undefined;
        if (errorCode === "ASSET4091") {
          throwIfAborted(signal);
          const detailResponse = await getAssetDetail(assetId, signal);
          confirmResult = detailResponse.result;
        } else {
          throw confirmError;
        }
      }

      throwIfAborted(signal);
      console.log("✅ 업로드 확정 완료:", {
        assetId,
        purpose: confirmResult.purpose ?? purpose,
        fileName: confirmResult.fileName,
        indexStatus: confirmResult.indexStatus ?? null,
        indexedPages: confirmResult.indexedPages ?? null,
        totalPages: confirmResult.totalPages ?? null,
        thumbnailUrl: confirmResult.thumbnailUrl,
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
      return confirmResult;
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
