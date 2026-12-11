import type { AssetPurpose, UploadPolicyResponseData } from "../types/asset";

/** 업로드 허용 MIME 타입 */
export const ALLOWED_MIME_TYPES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
];

/** 확장자 기반 폴백 (file.type이 비어있을 때) */
export const ALLOWED_EXTENSIONS = [".pdf", ".png", ".jpg", ".jpeg", ".webp"];
const EXTENSION_TO_MIME: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
};

/**
 * Server `GET /api/assets/upload-policy` 조회 전/실패 시 사용하는 단일 기준 기본 정책.
 * 플랜별 차등 없이 형식별 단일 한도(PDF 20MB·100쪽, 이미지 15MB)를 적용한다.
 */
export const DEFAULT_UPLOAD_POLICY: UploadPolicyResponseData = {
  allowedMimeTypes: [...ALLOWED_MIME_TYPES],
  allowedPurposes: ["NOTE_ASSET", "TURN_ATTACHMENT"],
  pdf: {
    maxFileSizeBytes: 20 * 1024 * 1024,
    maxFileSizeMb: 20,
    maxPages: 100,
  },
  image: {
    maxFileSizeBytes: 15 * 1024 * 1024,
    maxFileSizeMb: 15,
    maxDimensionPx: 16384,
    maxPixels: 40_000_000,
  },
  turnAttachment: {
    maxAttachmentsPerTurn: 3,
    maxTotalSizeBytes: 31_457_280,
    maxPdfPages: 50,
    maxPdfSizeBytes: 20 * 1024 * 1024,
    maxImageSizeBytes: 15 * 1024 * 1024,
    maxImagePixels: 40_000_000,
  },
  noteStorageLimitBytes: 512 * 1024 * 1024,
};

const isPositiveFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value > 0;

/**
 * Server `GET /api/assets/upload-policy` 응답을 안전한 단일 정책 객체로 정규화한다.
 * 누락되거나 비정상적인 필드는 `DEFAULT_UPLOAD_POLICY` 값으로 폴백한다.
 */
export const normalizeUploadPolicy = (
  raw?: Partial<UploadPolicyResponseData> | null,
): UploadPolicyResponseData => {
  if (!raw || typeof raw !== "object") {
    return DEFAULT_UPLOAD_POLICY;
  }

  const allowedMimeTypes =
    Array.isArray(raw.allowedMimeTypes) &&
    raw.allowedMimeTypes.length > 0 &&
    raw.allowedMimeTypes.every((item) => typeof item === "string" && item.length > 0)
      ? raw.allowedMimeTypes
      : DEFAULT_UPLOAD_POLICY.allowedMimeTypes;

  const allowedPurposes =
    Array.isArray(raw.allowedPurposes) &&
    raw.allowedPurposes.length > 0 &&
    raw.allowedPurposes.every(
      (item) => item === "NOTE_ASSET" || item === "TURN_ATTACHMENT",
    )
      ? raw.allowedPurposes
      : DEFAULT_UPLOAD_POLICY.allowedPurposes;

  const rawPdf = raw.pdf;
  const rawImage = raw.image;
  const rawTurn = raw.turnAttachment;

  const pdfMaxFileSizeBytes = isPositiveFiniteNumber(rawPdf?.maxFileSizeBytes)
    ? rawPdf.maxFileSizeBytes
    : DEFAULT_UPLOAD_POLICY.pdf.maxFileSizeBytes;
  const imageMaxFileSizeBytes = isPositiveFiniteNumber(
    rawImage?.maxFileSizeBytes,
  )
    ? rawImage.maxFileSizeBytes
    : DEFAULT_UPLOAD_POLICY.image.maxFileSizeBytes;
  const imageMaxPixels = isPositiveFiniteNumber(rawImage?.maxPixels)
    ? rawImage.maxPixels
    : DEFAULT_UPLOAD_POLICY.image.maxPixels;

  return {
    allowedMimeTypes,
    allowedPurposes,
    pdf: {
      maxFileSizeBytes: pdfMaxFileSizeBytes,
      maxFileSizeMb: isPositiveFiniteNumber(rawPdf?.maxFileSizeMb)
        ? rawPdf.maxFileSizeMb
        : DEFAULT_UPLOAD_POLICY.pdf.maxFileSizeMb,
      maxPages: isPositiveFiniteNumber(rawPdf?.maxPages)
        ? rawPdf.maxPages
        : DEFAULT_UPLOAD_POLICY.pdf.maxPages,
    },
    image: {
      maxFileSizeBytes: imageMaxFileSizeBytes,
      maxFileSizeMb: isPositiveFiniteNumber(rawImage?.maxFileSizeMb)
        ? rawImage.maxFileSizeMb
        : DEFAULT_UPLOAD_POLICY.image.maxFileSizeMb,
      maxDimensionPx: isPositiveFiniteNumber(rawImage?.maxDimensionPx)
        ? rawImage.maxDimensionPx
        : DEFAULT_UPLOAD_POLICY.image.maxDimensionPx,
      maxPixels: imageMaxPixels,
    },
    turnAttachment: {
      maxAttachmentsPerTurn: isPositiveFiniteNumber(
        rawTurn?.maxAttachmentsPerTurn,
      )
        ? rawTurn.maxAttachmentsPerTurn
        : DEFAULT_UPLOAD_POLICY.turnAttachment.maxAttachmentsPerTurn,
      maxTotalSizeBytes: isPositiveFiniteNumber(rawTurn?.maxTotalSizeBytes)
        ? rawTurn.maxTotalSizeBytes
        : DEFAULT_UPLOAD_POLICY.turnAttachment.maxTotalSizeBytes,
      maxPdfPages: isPositiveFiniteNumber(rawTurn?.maxPdfPages)
        ? rawTurn.maxPdfPages
        : DEFAULT_UPLOAD_POLICY.turnAttachment.maxPdfPages,
      maxPdfSizeBytes: isPositiveFiniteNumber(rawTurn?.maxPdfSizeBytes)
        ? rawTurn.maxPdfSizeBytes
        : pdfMaxFileSizeBytes,
      maxImageSizeBytes: isPositiveFiniteNumber(rawTurn?.maxImageSizeBytes)
        ? rawTurn.maxImageSizeBytes
        : imageMaxFileSizeBytes,
      maxImagePixels: isPositiveFiniteNumber(rawTurn?.maxImagePixels)
        ? rawTurn.maxImagePixels
        : imageMaxPixels,
    },
    noteStorageLimitBytes: isPositiveFiniteNumber(raw.noteStorageLimitBytes)
      ? raw.noteStorageLimitBytes
      : DEFAULT_UPLOAD_POLICY.noteStorageLimitBytes,
  };
};

/** <input accept>에 쓸 수 있는 문자열 */
export const FILE_ACCEPT = ALLOWED_EXTENSIONS.join(",");

/**
 * 파일 형식이 허용된 확장자/MIME인지 검사 (크기 제외)
 */
export const isValidFileType = (
  file: File,
  allowedMimeTypes: readonly string[] = ALLOWED_MIME_TYPES,
): boolean => {
  const resolved = resolveUploadMimeType(file);
  return resolved !== null && allowedMimeTypes.includes(resolved);
};

export type FilePolicyValidationResult =
  | { valid: true; mimeType: string }
  | { valid: false; message: string };

const formatLimitSizeLabel = (bytes: number): string => {
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) {
    return Number.isInteger(mb) ? `${mb}MB` : `${mb.toFixed(1)}MB`;
  }
  const kb = bytes / 1024;
  return kb >= 1 ? `${Math.round(kb)}KB` : `${bytes}B`;
};

/**
 * Server 업로드 정책(용도·형식·형식별 크기·파일명 길이) 기준으로 파일을 사전 검사한다.
 * - `NOTE_ASSET`: `policy.pdf` / `policy.image` 일반 상한 적용
 * - `TURN_ATTACHMENT`: `policy.turnAttachment.maxPdfSizeBytes` / `maxImageSizeBytes` 전용 상한 적용
 * 최종 검증은 Server가 소유한다.
 */
export const validateFileAgainstPolicy = (
  file: File,
  policy: UploadPolicyResponseData = DEFAULT_UPLOAD_POLICY,
  purpose: AssetPurpose = "NOTE_ASSET",
): FilePolicyValidationResult => {
  const safe = normalizeUploadPolicy(policy);
  const mimeType = resolveUploadMimeType(file);
  if (!mimeType || !safe.allowedMimeTypes.includes(mimeType)) {
    return {
      valid: false,
      message:
        "지원하지 않는 파일 형식입니다. PDF, PNG, JPEG, WEBP 파일만 업로드 가능합니다.",
    };
  }

  if (file.name.length < 2) {
    return {
      valid: false,
      message: "파일명은 최소 2자 이상이어야 합니다.",
    };
  }

  const maxPdfBytes =
    purpose === "TURN_ATTACHMENT"
      ? safe.turnAttachment.maxPdfSizeBytes
      : safe.pdf.maxFileSizeBytes;
  const maxImageBytes =
    purpose === "TURN_ATTACHMENT"
      ? safe.turnAttachment.maxImageSizeBytes
      : safe.image.maxFileSizeBytes;

  if (mimeType === "application/pdf") {
    if (file.size > maxPdfBytes) {
      return {
        valid: false,
        message: `PDF 파일 크기는 최대 ${formatLimitSizeLabel(maxPdfBytes)}까지 업로드 가능합니다.`,
      };
    }
  } else if (file.size > maxImageBytes) {
    return {
      valid: false,
      message: `이미지 파일 크기는 최대 ${formatLimitSizeLabel(maxImageBytes)}까지 업로드 가능합니다.`,
    };
  }

  return { valid: true, mimeType };
};

/**
 * 파일이 허용된 형식/크기인지 boolean 반환 (UI 필터링용)
 */
export const isFileAllowed = (
  file: File,
  policy: UploadPolicyResponseData = DEFAULT_UPLOAD_POLICY,
): boolean => validateFileAgainstPolicy(file, policy).valid;

/**
 * 업로드에 사용할 MIME 타입 결정
 * - file.type이 유효하면 그대로 사용
 * - 비어있거나 비정상이면 확장자 기반으로 복원
 */
export const resolveUploadMimeType = (file: File): string | null => {
  if (file.type && ALLOWED_MIME_TYPES.includes(file.type)) {
    return file.type;
  }
  const ext = file.name.toLowerCase().split(".").pop();
  if (!ext) return null;
  return EXTENSION_TO_MIME[ext] ?? null;
};

/**
 * 파일 유효성 검증 (업로드 API 호출 전 사용)
 * - 실패 시 Error throw
 */
export const validateFile = (
  file: File,
  policy: UploadPolicyResponseData = DEFAULT_UPLOAD_POLICY,
) => {
  const result = validateFileAgainstPolicy(file, policy);
  if (!result.valid) {
    throw new Error(result.message);
  }
  return true;
};

/** 업로드 정책 안내 문구 포맷 (보관함 Note Asset 기준) */
export const formatUploadPolicyHint = (
  policy: UploadPolicyResponseData = DEFAULT_UPLOAD_POLICY,
): string =>
  `PDF 최대 ${policy.pdf.maxFileSizeMb}MB(${policy.pdf.maxPages}쪽) · 이미지 최대 ${policy.image.maxFileSizeMb}MB`;

/** 채팅창 턴 첨부 정책 안내 문구 포맷 */
export const formatTurnAttachmentPolicyHint = (
  policy: UploadPolicyResponseData = DEFAULT_UPLOAD_POLICY,
): string => {
  const safe = normalizeUploadPolicy(policy);
  const totalLabel = formatLimitSizeLabel(safe.turnAttachment.maxTotalSizeBytes);
  const pdfLabel = formatLimitSizeLabel(safe.turnAttachment.maxPdfSizeBytes);
  const imageLabel = formatLimitSizeLabel(safe.turnAttachment.maxImageSizeBytes);
  return `최대 ${safe.turnAttachment.maxAttachmentsPerTurn}개 · 총 ${totalLabel} · PDF ${pdfLabel}(PDF당 최대 ${safe.turnAttachment.maxPdfPages}쪽) · 이미지 ${imageLabel}`;
};

/** 턴 첨부 목록(개수·개별 한도·합산 바이트) 사전 검사 */
export const validateTurnAttachmentsAgainstPolicy = (
  files: readonly { name: string; size: number; type?: string }[],
  policy: UploadPolicyResponseData = DEFAULT_UPLOAD_POLICY,
): { valid: true } | { valid: false; message: string } => {
  const safe = normalizeUploadPolicy(policy);
  const maxCount = safe.turnAttachment.maxAttachmentsPerTurn;
  if (files.length > maxCount) {
    return {
      valid: false,
      message: `턴당 최대 ${maxCount}개의 파일만 첨부할 수 있습니다.`,
    };
  }

  let totalBytes = 0;
  for (const file of files) {
    if (file instanceof File) {
      const check = validateFileAgainstPolicy(file, safe, "TURN_ATTACHMENT");
      if (!check.valid) return check;
    }
    totalBytes += file.size;
  }

  const maxTotalBytes = safe.turnAttachment.maxTotalSizeBytes;
  if (totalBytes > maxTotalBytes) {
    return {
      valid: false,
      message: `턴당 첨부 파일 총 크기는 최대 ${formatLimitSizeLabel(maxTotalBytes)}까지 가능합니다.`,
    };
  }

  return { valid: true };
};

const IMAGE_DECODE_TIMEOUT_MS = 1500;

/** 브라우저에서 디코딩 가능한 이미지의 픽셀 크기를 단일 제한 시간 내에 읽는다. 디코딩 불가·타임아웃 시 null 반환. */
export const readImageDimensions = (
  blob: Blob,
  timeoutMs: number = IMAGE_DECODE_TIMEOUT_MS,
): Promise<{ width: number; height: number } | null> =>
  new Promise((resolve) => {
    let settled = false;
    let imgCleanup: (() => void) | null = null;

    const settle = (dims: { width: number; height: number } | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      imgCleanup?.();
      imgCleanup = null;
      resolve(dims);
    };

    const timer = setTimeout(() => settle(null), Math.max(0, timeoutMs));

    const runImageFallback = () => {
      if (settled) return;
      if (
        typeof Image === "undefined" ||
        typeof URL.createObjectURL !== "function"
      ) {
        settle(null);
        return;
      }
      const objectUrl = URL.createObjectURL(blob);
      const img = new Image();
      imgCleanup = () => {
        img.onload = null;
        img.onerror = null;
        URL.revokeObjectURL(objectUrl);
      };
      img.onload = () => {
        settle(
          img.naturalWidth > 0 && img.naturalHeight > 0
            ? { width: img.naturalWidth, height: img.naturalHeight }
            : null,
        );
      };
      img.onerror = () => settle(null);
      img.src = objectUrl;
    };

    if (typeof createImageBitmap === "function") {
      createImageBitmap(blob)
        .then((bitmap) => {
          if (settled) {
            bitmap.close?.();
            return;
          }
          const dims =
            bitmap.width > 0 && bitmap.height > 0
              ? { width: bitmap.width, height: bitmap.height }
              : null;
          bitmap.close?.();
          settle(dims);
        })
        .catch(() => {
          runImageFallback();
        });
      return;
    }

    runImageFallback();
  });

/** 디코딩 가능한 턴 첨부 이미지의 총 픽셀 수(`turnAttachment.maxImagePixels`) 사전 검사 */
export const validateTurnAttachmentImagePixels = async (
  blob: Blob,
  policy: UploadPolicyResponseData = DEFAULT_UPLOAD_POLICY,
): Promise<{ valid: true } | { valid: false; message: string }> => {
  const safe = normalizeUploadPolicy(policy);
  const dims = await readImageDimensions(blob);
  if (!dims) return { valid: true };
  const pixels = dims.width * dims.height;
  if (pixels > safe.turnAttachment.maxImagePixels) {
    return {
      valid: false,
      message: `이미지 해상도(${pixels.toLocaleString("ko-KR")}px)가 턴 첨부 허용 한도(${safe.turnAttachment.maxImagePixels.toLocaleString("ko-KR")}px)를 초과했습니다.`,
    };
  }
  return { valid: true };
};

// ============================================================
// 파일 표시 유틸 (포맷, 라벨, 색상)
// ============================================================

/** 바이트 → 사람이 읽기 쉬운 크기 문자열 */
export const formatFileSize = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

/** MIME → 표시 라벨 (첨부 프리뷰용) */
export const getFileTypeLabel = (mimeType: string): string => {
  if (mimeType === "application/pdf") return "PDF";
  if (mimeType.startsWith("image/")) return "IMG";
  if (mimeType === "canvas/drawing") return "IMG";
  return "FILE";
};

/** MIME → 아이콘 배경색 Tailwind 클래스 (첨부 프리뷰용) */
export const getFileIconColor = (mimeType: string): string => {
  if (mimeType === "application/pdf") return "bg-red-500";
  if (mimeType.startsWith("image/") || mimeType === "canvas/drawing")
    return "bg-green-500";
  return "bg-gray-500";
};

/** 서버 fileType → 뱃지 배경색 Tailwind 클래스 (#멘션 메뉴용) */
export const getFileTypeColor = (fileType: string): string => {
  switch (fileType.toLowerCase()) {
    case "pdf":
      return "bg-red-400";
    case "docx":
      return "bg-blue-400";
    case "image":
      return "bg-green-400";
    case "code":
      return "bg-purple-400";
    default:
      return "bg-gray-400";
  }
};
