import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as pdfjsLib from "pdfjs-dist";
import { getDownloadUrl } from "@/features/assets/api/assetApi";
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

const stubPdfJsSuccess = (numPages = 100) => {
  const getPage = vi.fn(async () => ({
    getViewport: ({ scale }: { scale: number }) => ({
      width: 600 * scale,
      height: 800 * scale,
    }),
    render: () => ({
      cancel: vi.fn(),
      promise: Promise.resolve(),
    }),
  }));
  const destroy = vi.fn(async () => {});

  mockedGetDocument.mockImplementation(
    () =>
      ({
        promise: Promise.resolve({ numPages, getPage, destroy }),
        destroy: vi.fn(async () => {}),
      }) as unknown as ReturnType<typeof pdfjsLib.getDocument>,
  );

  return { getPage, destroy };
};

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
    const buttons = within(region).getAllByRole("button");
    expect(buttons).toHaveLength(2);
    expect(buttons[0]).toHaveAccessibleName(
      "미적분_기출문제집.pdf, 1단원 수열의 극한, 18쪽, 34번 선택",
    );
    expect(buttons[1]).toHaveAccessibleName(
      "미적분_기출문제집.pdf, 2단원 급수, 64쪽, 34번 선택",
    );
    expect(buttons[0]).toHaveTextContent("1단원 수열의 극한");
    expect(buttons[0]).toHaveTextContent("18쪽");
    expect(buttons[0]).toHaveTextContent("34번");

    // 동일 assetId는 다운로드 URL을 1회만 요청한다.
    await waitFor(() => {
      expect(mockedGetDownloadUrl).toHaveBeenCalledTimes(1);
      expect(mockedGetDownloadUrl).toHaveBeenCalledWith(101);
    });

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

  it("삭제되었거나 다운로드/렌더에 실패한 파일은 썸네일 없이 텍스트만 표시하고 signed URL을 로그에 남기지 않는다", async () => {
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
          downloadUrl: "https://storage.example.test/signed/303.pdf?sig=TOPSECRET",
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

    for (const call of errorSpy.mock.calls) {
      expect(JSON.stringify(call)).not.toContain("TOPSECRET");
    }
  });

  it("키보드(Enter) 및 클릭으로 후보를 선택할 수 있고, disabled 상태에서는 선택을 막는다", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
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
        availableAssetIds={new Set()}
        onSelectClarificationCandidate={onSelect}
      />,
    );

    const button = screen.getByRole("button", {
      name: "확통.pdf, 경우의 수, 12쪽, 7번 선택",
    });
    button.focus();
    await user.keyboard("{Enter}");
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith(candidate);

    rerender(
      <AssistantResponseView
        response={makeClarificationResponse([candidate])}
        availableAssetIds={new Set()}
        onSelectClarificationCandidate={onSelect}
        candidateSelectionDisabled={true}
      />,
    );

    expect(button).toBeDisabled();
    await user.click(button);
    expect(onSelect).toHaveBeenCalledTimes(1);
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
