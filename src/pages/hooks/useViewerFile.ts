import { useState, useEffect, useRef } from "react";
import { useFileUpload } from "@/shared/hooks/useFileUpload";
import { validateFileAgainstPolicy } from "@/features/assets/utils/fileValidation";
import { useUploadPolicy } from "@/features/assets/hooks/useUploadPolicy";
import { showErrorToast } from "@/shared/lib/toast";

/**
 * 뷰어 파일 미리보기 관리 훅
 *
 * - 파일 선택 → Blob URL 생성 → 미리보기 표시
 * - Blob URL 메모리 누수 방지 (pdfUrl 변경·언마운트 시 revoke)
 * - viewerFileRef를 외부(useHomeSend)와 공유
 */
export const useViewerFile = (
  viewerFileRef: React.MutableRefObject<File | null>,
) => {
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [fileName, setFileName] = useState("");

  // Blob URL 메모리 누수 방지
  const prevUrlRef = useRef<string | null>(null);
  useEffect(() => {
    if (prevUrlRef.current && prevUrlRef.current !== pdfUrl) {
      URL.revokeObjectURL(prevUrlRef.current);
    }
    prevUrlRef.current = pdfUrl;
    return () => {
      if (pdfUrl) URL.revokeObjectURL(pdfUrl);
    };
  }, [pdfUrl]);

  const policy = useUploadPolicy();

  const {
    fileInputRef,
    openFileExplorer,
    handleFileChange,
    isDragging,
    dragProps,
  } = useFileUpload((file) => {
    if (!file) return;

    const check = validateFileAgainstPolicy(file, policy);
    if (!check.valid) {
      showErrorToast(check.message);
      return;
    }

    setFileName(file.name);
    viewerFileRef.current = file;
    setPdfUrl(URL.createObjectURL(file));
  });

  const handleRemove = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (pdfUrl) URL.revokeObjectURL(pdfUrl);
    setPdfUrl(null);
    setFileName("");
    viewerFileRef.current = null;
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  return {
    pdfUrl,
    fileName,
    fileInputRef,
    openFileExplorer,
    handleFileChange,
    handleRemove,
    isDragging,
    dragProps,
  };
};
