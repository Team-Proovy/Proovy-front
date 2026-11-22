const UPLOAD_ERROR_MESSAGES: Record<string, string> = {
  ASSET4001: "파일 형식이 올바르지 않거나 손상·암호화된 파일입니다.",
  ASSET4002: "파일 크기·페이지 수 또는 해상도가 허용 한도를 초과했습니다.",
  ASSET4005: "파일명은 2자 이상 255자 이하로 입력해 주세요.",
  ASSET4006: "업로드가 완료되지 않은 파일입니다.",
  ASSET4007: "스토리지에 파일이 업로드되지 않았습니다. 다시 시도해 주세요.",
  ASSET4031: "해당 파일에 대한 접근 권한이 없습니다.",
  ASSET4041: "파일을 찾을 수 없습니다.",
  ASSET4091: "이미 업로드가 확정된 파일입니다.",
  ASSET4092: "답변 생성에 사용된 자료는 아직 삭제할 수 없습니다.",
  STORAGE4002: "파일 크기·페이지 수 또는 해상도가 허용 한도를 초과했습니다.",
  STORAGE4004: "허용되지 않은 파일 형식입니다.",
  STORAGE4005: "노트 저장 용량(512MB)을 초과했습니다.",
  NOTE4031: "노트에 대한 접근 권한이 없습니다.",
};

/** Server 업로드/확정 실패 코드(`ASSET*`/`STORAGE*`)를 사용자 안내 문구로 변환한다. */
export const resolveUploadErrorMessage = (
  error: unknown,
  fallback = "파일 업로드에 실패했습니다. 다시 시도해 주세요.",
): string => {
  if (error && typeof error === "object" && "response" in error) {
    const data = (error as { response?: { data?: { code?: string } } })
      .response?.data;
    if (data?.code && UPLOAD_ERROR_MESSAGES[data.code]) {
      return UPLOAD_ERROR_MESSAGES[data.code];
    }
    return fallback;
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return fallback;
};

/** Axios config/headers/signed URL을 제외하고 안전한 상태·코드·요약만 추출한다. */
export const summarizeUploadError = (
  error: unknown,
): { status?: number; code?: string; message: string } => {
  if (error && typeof error === "object") {
    const resp = (error as {
      response?: { status?: unknown; data?: { code?: unknown } };
      message?: unknown;
    }).response;
    const status = typeof resp?.status === "number" ? resp.status : undefined;
    const code =
      typeof resp?.data?.code === "string" ? resp.data.code : undefined;
    return {
      ...(status !== undefined && { status }),
      ...(code !== undefined && { code }),
      message: resolveUploadErrorMessage(error),
    };
  }
  return { message: "파일 업로드 중 오류가 발생했습니다." };
};
