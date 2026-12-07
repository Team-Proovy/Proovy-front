import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as pdfjsLib from "pdfjs-dist";
import { getDownloadUrl } from "@/features/assets/api/assetApi";
import { buildCandidateSelectionPrompt } from "./clarification_candidate_prompt";
import type { ClarificationCandidate } from "@/shared/contracts/browser_run_v1";
import {
  AssistantResponseView,
  type CompletedAssistantResponse,
} from ".";

vi.mock("@/features/assets/api/assetApi", () => ({
  getDownloadUrl: vi.fn(),
}));

vi.mock("pdfjs-dist", () => ({
  GlobalWorkerOptions: { workerSrc: "" },
  getDocument: vi.fn(),
}));

const mockedGetDownloadUrl = vi.mocked(getDownloadUrl);
const mockedGetDocument = vi.mocked(pdfjsLib.getDocument);

const makeClarificationResponse = (
  candidates?: ClarificationCandidate[],
): CompletedAssistantResponse => ({
  responseDisposition: "clarification_only",
  clarificationReason: "ambiguous_target",
  clarificationCandidates: candidates,
  assistantResponse: {
    plainText: "",
    responsePages: [
      {
        responsePageId: "p-clarify",
        presentation: "main",
        resultBlocks: [
          {
            blockId: "b-clarify",
            kind: "notice",
            body: "34번 문제가 여러 페이지에 있습니다. 풀려는 문제를 골라 주세요.",
          },
        ],
      },
    ],
  },
  verificationSummary: [],
});

const stubPdfJsSuccess = (
  numPages = 100,
  options?: { rejectDestroy?: boolean },
) => {
  const cancel = vi.fn();
  const getPage = vi.fn(async () => ({
    getViewport: ({ scale }: { scale: number }) => ({
      width: 600 * scale,
      height: 800 * scale,
    }),
    render: () => ({
      cancel,
      promise: Promise.resolve(),
    }),
  }));
  const docDestroy = vi.fn(async () => {});
  const taskDestroy = vi.fn(() =>
    options?.rejectDestroy
      ? Promise.reject(new Error("teardown rejected"))
      : Promise.resolve(),
  );

  mockedGetDocument.mockImplementation(
    () =>
      ({
        promise: Promise.resolve({ numPages, getPage, destroy: docDestroy }),
        destroy: taskDestroy,
      }) as unknown as ReturnType<typeof pdfjsLib.getDocument>,
  );

  return { getPage, docDestroy, taskDestroy, cancel };
};

describe("buildCandidateSelectionPrompt", () => {
  it("파일명·단원명 메타데이터를 포함하지 않고 선택한 쪽과 숫자 문제 번호만 생성한다", () => {
    expect(
      buildCandidateSelectionPrompt({
        assetId: "6",
        fileName: "52쪽_워크북.pdf",
        pageNumber: 2,
        unitTitle: "2단원 급수",
        problemNumber: "34",
      }),
    ).toBe("2쪽 34번 풀어주세요");

    expect(
      buildCandidateSelectionPrompt({
        assetId: "6",
        fileName: "12~16쪽.pdf",
        pageNumber: 2,
        unitTitle: null,
        problemNumber: "34번",
      }),
    ).toBe("2쪽 34번 풀어주세요");

    expect(
      buildCandidateSelectionPrompt({
        assetId: "6",
        fileName: "3번 기출.pdf",
        pageNumber: 2,
        unitTitle: "3단원",
        problemNumber: "34",
      }),
    ).toBe("2쪽 34번 풀어주세요");
  });

  it("Brain의 페이지 전용 후보(problemNumber: '2쪽')는 페이지 전용 문구로 유지한다", () => {
    expect(
      buildCandidateSelectionPrompt({
        assetId: "6",
        fileName: "workbook.pdf",
        pageNumber: 2,
        unitTitle: null,
        problemNumber: "2쪽",
      }),
    ).toBe("2쪽 풀어주세요");
  });
});

describe("ClarificationCandidateList", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
      {} as CanvasRenderingContext2D,
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("후보 카드에 파일명·단원·쪽·번호와 pdf.js 단일 페이지 썸네일을 렌더링한다", async () => {
    const { getPage } = stubPdfJsSuccess(100);
    mockedGetDownloadUrl.mockResolvedValue({
      isSuccess: true,
      code: "COMMON200",
      message: "ok",
      result: {
        assetId: 101,
        fileName: "미적분_기출문제집.pdf",
        downloadUrl: "https://storage.example.test/signed/101.pdf?sig=secret",
        expiresAt: "2026-12-06T01:00:00Z",
      },
    });

    const candidates: ClarificationCandidate[] = [
      {
        assetId: "101",
        fileName: "미적분_기출문제집.pdf",
        pageNumber: 18,
        unitTitle: "1단원 수열의 극한",
        problemNumber: "34",
      },
      {
        assetId: "101",
        fileName: "미적분_기출문제집.pdf",
        pageNumber: 64,
        unitTitle: "2단원 급수",
        problemNumber: "34",
      },
    ];

    render(
      <AssistantResponseView
        response={makeClarificationResponse(candidates)}
        availableAssetIds={new Set(["101"])}
      />,
    );

    const region = screen.getByRole("region", { name: "문제 후보 목록" });
    await waitFor(() => {
      expect(mockedGetDownloadUrl).toHaveBeenCalledTimes(1);
      expect(mockedGetDownloadUrl).toHaveBeenCalledWith(101);
    });

    const buttons = within(region).getAllByRole("button");
    expect(buttons).toHaveLength(2);
    await waitFor(() => {
      expect(buttons[0]).toHaveAccessibleName(
        "미적분_기출문제집.pdf, 1단원 수열의 극한, 18쪽, 34번 선택",
      );
      expect(buttons[1]).toHaveAccessibleName(
        "미적분_기출문제집.pdf, 2단원 급수, 64쪽, 34번 선택",
      );
    });
    expect(buttons[0]).toHaveTextContent("1단원 수열의 극한");
    expect(buttons[0]).toHaveTextContent("18쪽");
    expect(buttons[0]).toHaveTextContent("34번");

    // 각 후보는 해당 쪽(18쪽, 64쪽)만 pdf.js로 직접 렌더링한다.
    await waitFor(() => {
      expect(getPage).toHaveBeenCalledWith(18);
      expect(getPage).toHaveBeenCalledWith(64);
    });
    expect(getPage).not.toHaveBeenCalledWith(1);

    const canvases = region.querySelectorAll("canvas");
    expect(canvases).toHaveLength(2);
    canvases.forEach((canvas) => {
      expect(canvas).toHaveAttribute("aria-hidden", "true");
    });
  });

  it("삭제·다운로드 불가 파일은 텍스트만 유지하고 선택 불가 처리하되, 유효 자산의 PDF 렌더 실패는 선택 가능 상태를 유지한다", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockedGetDownloadUrl.mockImplementation(async (assetId) => {
      if (assetId === 202) {
        throw new Error("404 Not Found");
      }
      return {
        isSuccess: true,
        code: "COMMON200",
        message: "ok",
        result: {
          assetId: 303,
          fileName: "깨진파일.pdf",
          downloadUrl:
            "https://storage.example.test/signed/303.pdf?sig=TOPSECRET",
          expiresAt: "2026-12-06T01:00:00Z",
        },
      };
    });
    mockedGetDocument.mockImplementation(
      () =>
        ({
          promise: Promise.reject(
            new Error(
              "Failed to load https://storage.example.test/signed/303.pdf?sig=TOPSECRET",
            ),
          ),
          destroy: vi.fn(async () => {}),
        }) as unknown as ReturnType<typeof pdfjsLib.getDocument>,
    );

    const candidates: ClarificationCandidate[] = [
      {
        assetId: "999",
        fileName: "삭제된_문제집.pdf",
        pageNumber: 5,
        unitTitle: "1단원",
        problemNumber: "12",
      },
      {
        assetId: "202",
        fileName: "만료된_문제집.pdf",
        pageNumber: 9,
        unitTitle: null,
        problemNumber: "12",
      },
      {
        assetId: "303",
        fileName: "깨진파일.pdf",
        pageNumber: 3,
        unitTitle: "3단원",
        problemNumber: "12",
      },
    ];

    render(
      <AssistantResponseView
        response={makeClarificationResponse(candidates)}
        availableAssetIds={new Set(["202", "303"])}
        onSelectClarificationCandidate={onSelect}
      />,
    );

    const region = screen.getByRole("region", { name: "문제 후보 목록" });
    expect(within(region).getByText("삭제된_문제집.pdf")).toBeVisible();
    expect(within(region).getByText("만료된_문제집.pdf")).toBeVisible();
    expect(within(region).getByText("깨진파일.pdf")).toBeVisible();

    // 목록에 없는 삭제 파일(999)은 getDownloadUrl조차 호출하지 않는다.
    await waitFor(() => {
      expect(mockedGetDownloadUrl).toHaveBeenCalledWith(202);
      expect(mockedGetDownloadUrl).toHaveBeenCalledWith(303);
    });
    expect(mockedGetDownloadUrl).not.toHaveBeenCalledWith(999);

    // 404 및 PDF 로드 실패 모두 canvas 없이 텍스트 전용으로 fallback된다.
    await waitFor(() => {
      expect(region.querySelectorAll("canvas")).toHaveLength(0);
    });

    // 삭제된 파일(999)과 다운로드 실패(202)는 비활성화되며 클릭해도 선택 콜백을 부르지 않는다.
    const deletedButton = screen.getByRole("button", {
      name: "삭제된_문제집.pdf, 1단원, 5쪽, 12번 (삭제된 파일, 선택할 수 없음)",
    });
    const unresolvableButton = screen.getByRole("button", {
      name: "만료된_문제집.pdf, 9쪽, 12번 (사용할 수 없는 파일, 선택할 수 없음)",
    });
    const renderFailedValidButton = screen.getByRole("button", {
      name: "깨진파일.pdf, 3단원, 3쪽, 12번 선택",
    });

    expect(deletedButton).toBeDisabled();
    expect(deletedButton).toHaveAttribute("data-candidate-unavailable", "true");
    expect(unresolvableButton).toBeDisabled();
    expect(unresolvableButton).toHaveAttribute(
      "data-candidate-unavailable",
      "true",
    );
    // 유효한 자산의 썸네일 렌더 오류는 선택 가능 상태를 유지한다.
    expect(renderFailedValidButton).toBeEnabled();

    await user.click(deletedButton);
    await user.click(unresolvableButton);
    expect(onSelect).not.toHaveBeenCalled();

    await user.click(renderFailedValidButton);
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith(candidates[2]);

    for (const call of errorSpy.mock.calls) {
      expect(JSON.stringify(call)).not.toContain("TOPSECRET");
    }
  });

  it("언마운트 시 loadingTask.destroy를 1회만 호출하고 거부된 정리 프로미스를 안전하게 처리한다", async () => {
    const { getPage, docDestroy, taskDestroy } = stubPdfJsSuccess(10, {
      rejectDestroy: true,
    });
    mockedGetDownloadUrl.mockResolvedValue({
      isSuccess: true,
      code: "COMMON200",
      message: "ok",
      result: {
        assetId: 101,
        fileName: "미적분.pdf",
        downloadUrl: "https://storage.example.test/signed/101.pdf",
        expiresAt: "2026-12-06T01:00:00Z",
      },
    });

    const { unmount } = render(
      <AssistantResponseView
        response={makeClarificationResponse([
          {
            assetId: "101",
            fileName: "미적분.pdf",
            pageNumber: 4,
            unitTitle: null,
            problemNumber: "4쪽",
          },
        ])}
        availableAssetIds={new Set(["101"])}
      />,
    );

    // 페이지 전용 후보("4쪽")는 "4쪽번"으로 중복 표기하지 않는다.
    const button = await screen.findByRole("button", {
      name: "미적분.pdf, 4쪽 선택",
    });
    expect(button).not.toHaveTextContent("4쪽번");

    await waitFor(() => {
      expect(getPage).toHaveBeenCalledWith(4);
    });

    unmount();
    expect(taskDestroy).toHaveBeenCalledTimes(1);
    expect(docDestroy).not.toHaveBeenCalled();
  });

  it("키보드(Enter) 및 클릭으로 후보를 선택할 수 있고, disabled 상태에서는 선택을 막는다", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    stubPdfJsSuccess(20);
    mockedGetDownloadUrl.mockResolvedValue({
      isSuccess: true,
      code: "COMMON200",
      message: "ok",
      result: {
        assetId: 101,
        fileName: "확통.pdf",
        downloadUrl: "https://storage.example.test/signed/101.pdf",
        expiresAt: "2026-12-06T01:00:00Z",
      },
    });
    const candidate: ClarificationCandidate = {
      assetId: "101",
      fileName: "확통.pdf",
      pageNumber: 12,
      unitTitle: "경우의 수",
      problemNumber: "7",
    };

    const { rerender } = render(
      <AssistantResponseView
        response={makeClarificationResponse([candidate])}
        availableAssetIds={new Set(["101"])}
        onSelectClarificationCandidate={onSelect}
      />,
    );

    const button = await screen.findByRole("button", {
      name: "확통.pdf, 경우의 수, 12쪽, 7번 선택",
    });
    button.focus();
    await user.keyboard("{Enter}");
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith(candidate);

    rerender(
      <AssistantResponseView
        response={makeClarificationResponse([candidate])}
        availableAssetIds={new Set(["101"])}
        onSelectClarificationCandidate={onSelect}
        candidateSelectionDisabled={true}
      />,
    );

    expect(button).toBeDisabled();
    await user.click(button);
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it("다운로드 가능 여부 확인 중(delayed-404)에는 선택을 차단하고, 404 확정 후에도 텍스트만 남기고 차단 상태를 유지한다", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    let rejectDownload!: (reason?: unknown) => void;
    mockedGetDownloadUrl.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          rejectDownload = reject;
        }),
    );

    const candidate: ClarificationCandidate = {
      assetId: "404",
      fileName: "지연삭제.pdf",
      pageNumber: 7,
      unitTitle: "1단원",
      problemNumber: "19",
    };

    render(
      <AssistantResponseView
        response={makeClarificationResponse([candidate])}
        availableAssetIds={new Set(["404"])}
        onSelectClarificationCandidate={onSelect}
      />,
    );

    // 다운로드 응답 전(pending)에는 클릭이 차단된다.
    const pendingButton = screen.getByRole("button", {
      name: "지연삭제.pdf, 1단원, 7쪽, 19번 (파일 확인 중)",
    });
    expect(pendingButton).toBeDisabled();
    expect(pendingButton).toHaveAttribute("aria-busy", "true");
    expect(pendingButton).toHaveAttribute(
      "data-candidate-eligibility",
      "pending",
    );
    await user.click(pendingButton);
    expect(onSelect).not.toHaveBeenCalled();

    // 지연된 404가 도착하면 텍스트는 유지하되 사용할 수 없는 파일로 비활성화된다.
    rejectDownload(new Error("404 Not Found"));
    const unavailableButton = await screen.findByRole("button", {
      name: "지연삭제.pdf, 1단원, 7쪽, 19번 (사용할 수 없는 파일, 선택할 수 없음)",
    });
    expect(unavailableButton).toBeDisabled();
    expect(unavailableButton).toHaveAttribute(
      "data-candidate-eligibility",
      "unavailable",
    );
    expect(unavailableButton).toHaveAttribute(
      "data-candidate-unavailable",
      "true",
    );
    expect(unavailableButton.querySelector("canvas")).toBeNull();
    await user.click(unavailableButton);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("substantive 응답에서는 후보 목록을 그리지 않는다", () => {
    render(
      <AssistantResponseView
        response={{
          responseDisposition: "substantive",
          clarificationCandidates: [
            {
              assetId: "101",
              fileName: "미적분.pdf",
              pageNumber: 1,
              problemNumber: "1",
            },
          ],
          assistantResponse: {
            plainText: "",
            responsePages: [
              {
                responsePageId: "p1",
                presentation: "main",
                resultBlocks: [
                  { blockId: "b1", kind: "rich_text", body: "풀이 본문" },
                ],
              },
            ],
          },
          verificationSummary: [],
        }}
      />,
    );

    expect(
      screen.queryByRole("region", { name: "문제 후보 목록" }),
    ).toBeNull();
  });
});
