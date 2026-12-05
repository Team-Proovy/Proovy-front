import type {
  AssetIndexStatus,
  AssetPurpose,
} from "@/features/assets/types/asset";

// ============================================================
// 요청 (Request) 타입
// ============================================================

/** 업로드 URL 발급 요청 */
export interface UploadUrlRequest {
  noteId: number;
  fileName: string;
  mimeType: string;
  /** 파일 크기 (bytes) */
  fileSize: number;
  /** 업로드 용도 (미지정 시 Server 기본 NOTE_ASSET) */
  purpose?: AssetPurpose;
}

/** 자산 일괄 삭제 요청 */
export interface BulkDeleteRequest {
  /** 최대 30개 */
  assetIds: number[];
}

// ============================================================
// 응답 (Response) 타입
// ============================================================

/** 업로드 URL 발급 응답 */
export interface UploadUrlResponse {
  assetId: number;
  uploadUrl: string;
  expiresAt: string;
  purpose?: AssetPurpose;
}

/** 업로드 확인 응답 */
export interface UploadConfirmResponse {
  assetId: number;
  purpose?: AssetPurpose;
  attachmentId?: string | null;
  fileName: string;
  fileSize: number;
  mimeType: string;
  source: string;
  indexStatus?: AssetIndexStatus | null;
  indexedPages?: number | null;
  totalPages?: number | null;
  /** @deprecated indexStatus로 대체됨 */
  ocrStatus?: "pending" | "processing" | "completed" | "failed";
  createdAt: string;
}

/** 페이지별 OCR 텍스트 */
export interface PageText {
  page: number;
  text: string;
}

/** OCR 텍스트 정보 */
export interface OcrTextDto {
  pages: PageText[];
  fullText: string;
  model: string;
}

/** 자산 상세 정보 응답 */
export interface AssetDetailResponse {
  assetId: number;
  noteId: number;
  source: "upload" | "ai_generated";
  fileName: string;
  fileSize: number;
  mimeType: string;
  totalPages: number | null;
  indexStatus?: AssetIndexStatus | null;
  indexedPages?: number | null;
  /** @deprecated indexStatus로 대체됨 */
  ocrStatus?: "pending" | "processing" | "completed" | "failed";
  ocrText: OcrTextDto | null;
  ocrProcessedAt: string | null;
  createdAt: string;
}

/** 다운로드 URL 응답 */
export interface DownloadUrlResponse {
  assetId: number;
  fileName: string;
  downloadUrl: string;
  expiresAt: string;
}

/** 일괄 삭제 응답 */
export interface BulkDeleteResponse {
  deletedCount: number;
  deletedAssetIds: number[];
}

// ============================================================
// API 함수용 타입 (alias)
// ============================================================

/** Presigned URL 응답 */
export interface PresignedUrlResponse {
  presignedUrl: string;
  assetId: string;
}

/** 업로드 확인 요청 */
export interface UploadConfirmRequest {
  assetId: string;
  filename: string;
  contentType: string;
  size: number;
}

/** 에셋 상세 정보 (API 응답용) */
export type AssetDetail = AssetDetailResponse;

/** 에셋 삭제 요청 */
export interface AssetDeleteRequest {
  assetIds: string[];
}

// ============================================================
// Storage API 타입
// ============================================================

/** 자산 요약 정보 (스토리지 페이지용) */
export interface AssetSummaryDto {
  assetId: number;
  fileName: string;
  fileSize: number;
  mimeType: string;
  fileCategory: "document" | "image";
  source: "upload" | "ai_generated";
  indexStatus?: AssetIndexStatus | null;
  indexedPages?: number | null;
  totalPages?: number | null;
  /** @deprecated indexStatus로 대체됨 */
  ocrStatus?: "pending" | "processing" | "completed" | "failed";
  thumbnailUrl: string | null;
  createdAt: string;
}

/** 노트별 스토리지 정보 */
export interface NoteStorageDto {
  noteId: number;
  title: string;
  storageUsed: number; // MB 단위
  storageLimit: number; // MB 단위 (고정 512MB)
  storageUsedDisplay: string; // "120MB"
  storageLimitDisplay: string; // "512MB"
  assets: AssetSummaryDto[];
}

/** 플랜 정보 */
export interface PlanDto {
  planType: "free" | "standard" | "pro";
  isActive: boolean;
}

/** 스토리지 사용량 조회 응답 */
export interface StorageResponse {
  totalUsed: number; // MB 단위
  totalLimit: number; // MB 단위
  totalUsedDisplay: string; // "240MB" or "1.5GB"
  totalLimitDisplay: string; // "1GB", "5GB", "10GB"
  usagePercent: number; // 0-100
  plan: PlanDto;
  notes: NoteStorageDto[];
}
