import { useCallback, useEffect, useMemo, useState } from "react";
import { getDownloadUrl } from "@/features/assets/api/assetApi";
import type { ClarificationCandidate } from "@/shared/contracts/browser_run_v1";
import { PdfPageThumbnail } from "./PdfPageThumbnail";

const parsePositiveAssetId = (raw: string | number): number | null => {
  const parsed =
    typeof raw === "number" ? raw : /^\d+$/.test(raw) ? Number(raw) : NaN;
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
};

const formatProblemNumber = (problemNumber: string): string => {
  const trimmed = problemNumber.trim();
  if (!trimmed) return "";
  // Brain의 페이지 전용 후보("2쪽" 등)는 쪽 표시와 중복되므로 문제 번호로 중복 표기하지 않는다.
  if (/^\d+\s*(쪽|페이지|p\.?)$/i.test(trimmed)) return "";
  return trimmed.endsWith("번") ? trimmed : `${trimmed}번`;
};

const buildCandidateKey = (
  candidate: ClarificationCandidate,
  index: number,
): string =>
  `${candidate.assetId}:${candidate.pageNumber}:${candidate.problemNumber ?? ""}:${index}`;

type CandidateEligibility = "eligible" | "pending" | "deleted" | "unavailable";

const buildCandidateAriaLabel = (
  candidate: ClarificationCandidate,
  eligibility: CandidateEligibility,
): string => {
  const parts = [candidate.fileName];
  if (candidate.unitTitle) parts.push(candidate.unitTitle);
  parts.push(`${candidate.pageNumber}쪽`);
  if (candidate.problemNumber) {
    const label = formatProblemNumber(candidate.problemNumber);
    if (label) parts.push(label);
  }
  switch (eligibility) {
    case "deleted":
      return `${parts.join(", ")} (삭제된 파일, 선택할 수 없음)`;
    case "unavailable":
      return `${parts.join(", ")} (사용할 수 없는 파일, 선택할 수 없음)`;
    case "pending":
      return `${parts.join(", ")} (파일 확인 중)`;
    case "eligible":
      return `${parts.join(", ")} 선택`;
  }
};

interface ClarificationCandidateListProps {
  candidates: readonly ClarificationCandidate[];
  onSelectCandidate?: (candidate: ClarificationCandidate) => void;
  /** 현재 노트에 존재하는 활성 자산 ID 집합. 전달된 경우 목록에 없는 자산은 삭제된 파일로 간주해 텍스트만 표시하고 선택을 비활성화한다. */
  availableAssetIds?: ReadonlySet<string>;
  disabled?: boolean;
}

type AssetUrlEntry =
  | { status: "ready"; url: string }
  | { status: "unavailable" };

/**
 * 되묻기 구조화 후보 목록.
 * 각 후보 카드에 파일명·단원·쪽·번호와 `pdf.js` 단일 페이지 썸네일을 표시한다.
 * - 자산 다운로드 가능 여부가 확정될 때까지(`pending`) 뷰어 이동·POST를 막는다.
 * - 삭제되었거나 다운로드할 수 없는 자산은 텍스트만 유지하고 선택 불가 상태로 표시해 뷰어 이동·POST를 막는다.
 * - 유효한 자산(`eligible`)의 PDF 캔버스 렌더 실패는 썸네일만 생략하고 후보 선택 가능 상태는 유지한다.
 */
export const ClarificationCandidateList = ({
  candidates,
  onSelectCandidate,
  availableAssetIds,
  disabled = false,
}: ClarificationCandidateListProps) => {
  const [assetUrls, setAssetUrls] = useState<Record<string, AssetUrlEntry>>({});
  const [failedThumbnails, setFailedThumbnails] = useState<
    Record<string, boolean>
  >({});

  const fetchableAssetIds = useMemo(() => {
    const ids = new Set<string>();
    for (const candidate of candidates) {
      const idStr = String(candidate.assetId);
      if (availableAssetIds && !availableAssetIds.has(idStr)) continue;
      if (parsePositiveAssetId(idStr) === null) continue;
      ids.add(idStr);
    }
    return [...ids];
  }, [candidates, availableAssetIds]);

  useEffect(() => {
    if (fetchableAssetIds.length === 0) return;

    let cancelled = false;

    for (const assetIdStr of fetchableAssetIds) {
      const numericId = parsePositiveAssetId(assetIdStr);
      if (numericId === null) continue;

      void getDownloadUrl(numericId)
        .then((response) => {
          if (cancelled) return;
          const url = response?.result?.downloadUrl;
          setAssetUrls((prev) => ({
            ...prev,
            [assetIdStr]: url
              ? { status: "ready", url }
              : { status: "unavailable" },
          }));
        })
        .catch(() => {
          if (cancelled) return;
          setAssetUrls((prev) => ({
            ...prev,
            [assetIdStr]: { status: "unavailable" },
          }));
        });
    }

    return () => {
      cancelled = true;
    };
  }, [fetchableAssetIds]);

  const handleThumbnailError = useCallback((candidateKey: string) => {
    setFailedThumbnails((prev) =>
      prev[candidateKey] ? prev : { ...prev, [candidateKey]: true },
    );
  }, []);

  if (candidates.length === 0) return null;

  return (
    <section
      aria-label="문제 후보 목록"
      data-clarification-candidates=""
      className="flex flex-col gap-2"
    >
      <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {candidates.map((candidate, index) => {
          const key = buildCandidateKey(candidate, index);
          const assetIdStr = String(candidate.assetId);
          const hasValidAssetId = parsePositiveAssetId(assetIdStr) !== null;
          const isKnownMissing =
            availableAssetIds !== undefined &&
            !availableAssetIds.has(assetIdStr);
          const urlEntry = assetUrls[assetIdStr];

          let eligibility: CandidateEligibility;
          if (isKnownMissing) {
            eligibility = "deleted";
          } else if (!hasValidAssetId || urlEntry?.status === "unavailable") {
            eligibility = "unavailable";
          } else if (urlEntry?.status === "ready") {
            eligibility = "eligible";
          } else {
            eligibility = "pending";
          }

          const isAssetUnavailable =
            eligibility === "deleted" || eligibility === "unavailable";
          const statusBadge =
            eligibility === "deleted"
              ? "삭제된 파일"
              : eligibility === "unavailable"
                ? "사용할 수 없는 파일"
                : eligibility === "pending"
                  ? "확인 중..."
                  : null;
          const canRenderThumbnail =
            eligibility === "eligible" &&
            !failedThumbnails[key] &&
            urlEntry?.status === "ready";
          const isButtonDisabled = disabled || eligibility !== "eligible";
          const problemLabel = candidate.problemNumber
            ? formatProblemNumber(candidate.problemNumber)
            : "";

          return (
            <li key={key}>
              <button
                type="button"
                disabled={isButtonDisabled}
                aria-disabled={isButtonDisabled || undefined}
                aria-busy={eligibility === "pending" || undefined}
                aria-label={buildCandidateAriaLabel(candidate, eligibility)}
                data-candidate-asset-id={assetIdStr}
                data-candidate-page={candidate.pageNumber}
                data-candidate-eligibility={eligibility}
                data-candidate-unavailable={
                  isAssetUnavailable ? "true" : undefined
                }
                onClick={() => {
                  if (isButtonDisabled) return;
                  onSelectCandidate?.(candidate);
                }}
                className="flex w-full cursor-pointer items-start gap-3 rounded-[10px] border border-[#D1D6DE] bg-[#F8FAFC] p-2.5 text-left transition-colors hover:border-[#2A6AFF] hover:bg-[#EFF5FF] focus-visible:ring-2 focus-visible:ring-[#2A6AFF] focus-visible:ring-offset-1 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
              >
                {canRenderThumbnail && (
                  <PdfPageThumbnail
                    fileUrl={urlEntry.url}
                    pageNumber={candidate.pageNumber}
                    width={72}
                    onError={() => handleThumbnailError(key)}
                  />
                )}
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate text-[14px] font-semibold text-gray-900">
                    {candidate.fileName}
                  </span>
                  {candidate.unitTitle && (
                    <span className="truncate text-[12px] text-[#4A5A78]">
                      {candidate.unitTitle}
                    </span>
                  )}
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[12px] font-medium text-[#2A6AFF]">
                    <span>{candidate.pageNumber}쪽</span>
                    {problemLabel && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{problemLabel}</span>
                      </>
                    )}
                    {statusBadge && (
                      <span className="rounded bg-[#F3F4F6] px-1.5 py-0.5 text-[11px] font-medium text-[#6B7280]">
                        {statusBadge}
                      </span>
                    )}
                  </div>
                </div>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
};
