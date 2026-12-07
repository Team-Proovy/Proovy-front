import type { ClarificationCandidate } from "@/shared/contracts/browser_run_v1";

/**
 * 되묻기 후보 선택 시 새 run에 보낼 canonical 질문 문구.
 * 파일명·단원명은 Brain 규칙 파서(`parser.py`)가 다른 페이지·번호로 오인할 수 있으므로 포함하지 않고,
 * 선택한 쪽과 숫자 문제 번호만 넣는다(자산 식별은 `viewerFocus.noteAssetId`로 고정).
 * Brain의 페이지 전용 후보(`problemNumber: "2쪽"`)는 페이지 전용 문구로 유지한다.
 */
export const buildCandidateSelectionPrompt = (
  candidate: ClarificationCandidate,
): string => {
  const page = Math.max(1, Math.floor(candidate.pageNumber) || 1);
  const rawProblem = candidate.problemNumber.trim();
  const isPageOnlyToken = /^\d+\s*(쪽|페이지|p\.?)$/i.test(rawProblem);
  const problemMatch = !isPageOnlyToken
    ? rawProblem.match(/^(\d+(?:-\d+)?)(?:\s*번)?$/)
    : null;
  if (problemMatch) {
    return `${page}쪽 ${problemMatch[1]}번 풀어주세요`;
  }
  return `${page}쪽 풀어주세요`;
};
