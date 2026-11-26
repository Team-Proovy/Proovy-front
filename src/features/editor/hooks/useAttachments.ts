import { useState, useCallback, useRef, useEffect } from "react";
import {
  validateFileAgainstPolicy,
  resolveUploadMimeType,
  formatFileSize,
  getFileTypeLabel,
  getFileIconColor,
} from "@/features/assets/utils/fileValidation";
import { useUploadPolicy } from "@/features/assets/hooks/useUploadPolicy";
import { showErrorToast } from "@/shared/lib/toast";

// 파일 표시 유틸 re-export (기존 import 경로 호환)
export { formatFileSize, getFileTypeLabel, getFileIconColor };

/** 첨부 파일 타입 */
export type AttachmentType = "file" | "canvas";

/** 첨부 항목 */
export interface Attachment {
  id: string;
  type: AttachmentType;
  name: string;
  size: number; // bytes
  mimeType: string;
  /** 이미지 미리보기용 objectURL 또는 canvas blob URL */
  previewUrl?: string;
  /** 원본 File 객체 (업로드용) */
  file?: File;
  /** canvas blob (업로드용) */
  blob?: Blob;
}

interface UseAttachmentsReturn {
  attachments: Attachment[];
  addFiles: (files: FileList | File[]) => void;
  addCanvasImage: (blob: Blob) => void;
  restoreAttachments: (attachments: Attachment[]) => void;
  removeAttachment: (id: string) => void;
  clearAttachments: () => void;
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  openFilePicker: () => void;
  /** 드래그앤드롭 */
  isDragOver: boolean;
  dragHandlers: {
    onDragEnter: (e: React.DragEvent) => void;
    onDragOver: (e: React.DragEvent) => void;
    onDragLeave: (e: React.DragEvent) => void;
    onDrop: (e: React.DragEvent) => void;
  };
}

let attachmentIdCounter = 0;
const generateId = () => `att_${Date.now()}_${++attachmentIdCounter}`;

/**
 * 첨부 파일 관리 훅
 * - 파일 추가/삭제
 * - 캔버스 이미지 추가
 * - 파일 탐색기 열기
 */
export const useAttachments = (): UseAttachmentsReturn => {
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const attachmentsRef = useRef(attachments);
  useEffect(() => {
    attachmentsRef.current = attachments;
  }, [attachments]);
  const [isDragOver, setIsDragOver] = useState(false);
  const policy = useUploadPolicy();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dragCounterRef = useRef(0);

  /** 파일 탐색기 열기 */
  const openFilePicker = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  /** 파일 추가 (클립 버튼 또는 드래그앤드롭) */
  const addFiles = useCallback(
    (files: FileList | File[]) => {
      const maxPerTurn = policy.turnAttachment.maxAttachmentsPerTurn;
      const maxTotalBytes = policy.turnAttachment.maxTotalSizeBytes;
      const maxTotalMb = Math.round(maxTotalBytes / (1024 * 1024));
      const currentAttachments = attachmentsRef.current;
      const remainingSlots = Math.max(0, maxPerTurn - currentAttachments.length);
      if (remainingSlots === 0) {
        showErrorToast(
          `턴당 최대 ${maxPerTurn}개의 파일만 첨부할 수 있습니다.`,
        );
        return;
      }

      const incoming = Array.from(files);
      const validFiles: File[] = [];
      let currentBytes = currentAttachments.reduce(
        (sum, item) => sum + item.size,
        0,
      );
      let limitExceeded = false;
      let totalSizeExceeded = false;

      for (const file of incoming) {
        if (validFiles.length >= remainingSlots) {
          limitExceeded = true;
          break;
        }
        const check = validateFileAgainstPolicy(
          file,
          policy,
          "TURN_ATTACHMENT",
        );
        if (!check.valid) {
          showErrorToast(check.message);
          continue;
        }
        if (currentBytes + file.size > maxTotalBytes) {
          totalSizeExceeded = true;
          continue;
        }
        currentBytes += file.size;
        validFiles.push(file);
      }

      if (limitExceeded) {
        showErrorToast(
          `턴당 최대 ${maxPerTurn}개의 파일만 첨부할 수 있습니다.`,
        );
      }
      if (totalSizeExceeded) {
        showErrorToast(
          `턴당 첨부 파일 총 크기는 최대 ${maxTotalMb}MB까지 가능합니다.`,
        );
      }

      if (validFiles.length === 0) return;

      const newAttachments: Attachment[] = validFiles.map((file) => {
        const mimeType = resolveUploadMimeType(file) ?? file.type;
        const isImage = mimeType.startsWith("image/");
        return {
          id: generateId(),
          type: "file" as AttachmentType,
          name: file.name,
          size: file.size,
          mimeType,
          previewUrl: isImage ? URL.createObjectURL(file) : undefined,
          file,
        };
      });
      setAttachments((prev) => [...prev, ...newAttachments]);
    },
    [policy],
  );

  /** 캔버스 이미지 추가 */
  const addCanvasImage = useCallback(
    (blob: Blob) => {
      const maxPerTurn = policy.turnAttachment.maxAttachmentsPerTurn;
      const maxTotalBytes = policy.turnAttachment.maxTotalSizeBytes;
      const currentAttachments = attachmentsRef.current;
      if (currentAttachments.length >= maxPerTurn) {
        showErrorToast(
          `턴당 최대 ${maxPerTurn}개의 파일만 첨부할 수 있습니다.`,
        );
        return;
      }
      if (blob.size > policy.turnAttachment.maxImageSizeBytes) {
        const maxImageMb = Math.max(
          1,
          Math.round(policy.turnAttachment.maxImageSizeBytes / (1024 * 1024)),
        );
        showErrorToast(
          `이미지 파일 크기는 최대 ${maxImageMb}MB까지 업로드 가능합니다.`,
        );
        return;
      }
      const currentBytes = currentAttachments.reduce(
        (sum, item) => sum + item.size,
        0,
      );
      if (currentBytes + blob.size > maxTotalBytes) {
        const maxTotalMb = Math.round(maxTotalBytes / (1024 * 1024));
        showErrorToast(
          `턴당 첨부 파일 총 크기는 최대 ${maxTotalMb}MB까지 가능합니다.`,
        );
        return;
      }
      const url = URL.createObjectURL(blob);
      const attachment: Attachment = {
        id: generateId(),
        type: "canvas",
        name: `캔버스 드로잉`,
        size: blob.size,
        mimeType: "canvas/drawing",
        previewUrl: url,
        blob,
      };
      setAttachments((prev) => [...prev, attachment]);
    },
    [policy],
  );

  /** 첨부 삭제 */
  const removeAttachment = useCallback((id: string) => {
    setAttachments((prev) => {
      const item = prev.find((a) => a.id === id);
      if (item?.previewUrl) {
        URL.revokeObjectURL(item.previewUrl);
      }
      return prev.filter((a) => a.id !== id);
    });
  }, []);

  /** 전체 삭제 */
  const clearAttachments = useCallback(() => {
    setAttachments((prev) => {
      prev.forEach((a) => {
        if (a.previewUrl) URL.revokeObjectURL(a.previewUrl);
      });
      return [];
    });
  }, []);

  /** 실패 복구용 첨부 병합 (대기 중 새로 추가한 첨부는 보존하고 ID 기준으로 없는 항목만 앞에 복원) */
  const restoreAttachments = useCallback((nextAttachments: Attachment[]) => {
    setAttachments((prev) => {
      const existingIds = new Set(prev.map((item) => item.id));
      const toRestore = nextAttachments
        .filter((attachment) => !existingIds.has(attachment.id))
        .map((attachment) => {
          let previewUrl: string | undefined;

          if (attachment.type === "canvas" && attachment.blob) {
            previewUrl = URL.createObjectURL(attachment.blob);
          } else if (
            attachment.mimeType.startsWith("image/") &&
            attachment.file
          ) {
            previewUrl = URL.createObjectURL(attachment.file);
          }

          return {
            ...attachment,
            id: attachment.id || generateId(),
            previewUrl,
          };
        });

      return toRestore.length > 0 ? [...toRestore, ...prev] : prev;
    });
  }, []);

  /** 드래그앤드롭 핸들러 */
  const handleDragEnter = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current++;
    if (e.dataTransfer.types.includes("Files")) {
      setIsDragOver(true);
    }
  }, []);

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current--;
    if (dragCounterRef.current === 0) {
      setIsDragOver(false);
    }
  }, []);

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      dragCounterRef.current = 0;
      setIsDragOver(false);

      const files = e.dataTransfer.files;
      if (!files || files.length === 0) return;

      // addFiles 내부에서 유효성 검사 수행
      addFiles(files);
    },
    [addFiles],
  );

  const dragHandlers = {
    onDragEnter: handleDragEnter,
    onDragOver: handleDragOver,
    onDragLeave: handleDragLeave,
    onDrop: handleDrop,
  };

  // Unmount 시 남아있는 previewUrl 해제 (메모리 누수 방지)
  useEffect(() => {
    return () => {
      attachmentsRef.current.forEach((a) => {
        if (a.previewUrl) URL.revokeObjectURL(a.previewUrl);
      });
    };
  }, []);

  return {
    attachments,
    addFiles,
    addCanvasImage,
    restoreAttachments,
    removeAttachment,
    clearAttachments,
    fileInputRef,
    openFilePicker,
    isDragOver,
    dragHandlers,
  };
};
