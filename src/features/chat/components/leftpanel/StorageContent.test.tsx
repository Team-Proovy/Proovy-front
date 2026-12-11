import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getNoteDetail } from "@/features/notes/api/notes_api";
import { getDownloadUrl } from "@/features/assets/api/assetApi";
import type { NoteDetailResponse } from "@/features/notes/api/notes_types";
import { StorageContent } from "./StorageContent";

vi.mock("@/features/notes/api/notes_api", () => ({
  getNoteDetail: vi.fn(),
  getNoteList: vi.fn(),
  updateNoteTitle: vi.fn(),
  deleteNotesBulk: vi.fn(),
  deleteNote: vi.fn(),
}));

vi.mock("@/features/assets/api/assetApi", () => ({
  deleteAssets: vi.fn(),
  getDownloadUrl: vi.fn(),
  getUploadPolicy: vi.fn(async () => ({
    isSuccess: true,
    code: "COMMON200",
    message: "ok",
    result: {
      allowedMimeTypes: ["application/pdf", "image/png"],
      allowedPurposes: ["NOTE_ASSET", "TURN_ATTACHMENT"],
      pdf: { maxFileSizeBytes: 50_000_000, maxFileSizeMb: 50, maxPages: 100 },
      image: {
        maxFileSizeBytes: 10_000_000,
        maxFileSizeMb: 10,
        maxDimensionPx: 4096,
        maxPixels: 16_000_000,
      },
      turnAttachment: {
        maxAttachmentsPerTurn: 4,
        maxTotalSizeBytes: 20_000_000,
        maxPdfPages: 50,
        maxPdfSizeBytes: 20_000_000,
        maxImageSizeBytes: 10_000_000,
        maxImagePixels: 16_000_000,
      },
      noteStorageLimitBytes: 512 * 1024 * 1024,
    },
  })),
}));

vi.mock("@/shared/components/pdf-preview/PdfPreview", () => ({
  PdfPreview: ({ fileUrl }: { fileUrl: string }) => (
    <div data-testid="pdf-preview">{fileUrl}</div>
  ),
}));

const mockedGetNoteDetail = vi.mocked(getNoteDetail);
const mockedGetDownloadUrl = vi.mocked(getDownloadUrl);

const makeNoteDetail = (
  assets: NoteDetailResponse["assets"],
): { isSuccess: true; code: string; message: string; result: NoteDetailResponse } => ({
  isSuccess: true,
  code: "COMMON200",
  message: "ok",
  result: {
    noteId: 10,
    title: "미적분 노트",
    usage: {
      conversationCount: 1,
      conversationLimit: 100,
      conversationUsagePercent: 1,
    },
    assets,
    conversations: [],
    conversationPageInfo: {
      page: 0,
      size: 20,
      totalElements: 0,
      totalPages: 0,
      hasNext: false,
      hasPrevious: false,
    },
    createdAt: "2026-12-06T00:00:00Z",
    lastUsedAt: "2026-12-06T00:00:00Z",
  },
});

const renderStorageContent = () => {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: 0 },
    },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <StorageContent
        noteId="10"
        onTabChange={vi.fn()}
      />
    </QueryClientProvider>,
  );
};

describe("StorageContent indexStatus polling & badges", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedGetDownloadUrl.mockResolvedValue({
      isSuccess: true,
      code: "COMMON200",
      message: "ok",
      result: {
        assetId: 1,
        fileName: "sample.pdf",
        downloadUrl: "https://storage.example.test/sample.pdf",
        expiresAt: "2026-12-06T01:00:00Z",
      },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("INDEXING 중에는 분석 중 n/전체쪽을 표시하고 React Query로 폴링하다가 READY가 되면 폴링을 중단한다", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let callCount = 0;
    mockedGetNoteDetail.mockImplementation(async () => {
      callCount += 1;
      if (callCount === 1) {
        return makeNoteDetail([
          {
            assetId: 1,
            fileName: "미적분_기출.pdf",
            fileType: "pdf",
            fileSize: 1024 * 1024,
            indexStatus: "INDEXING",
            indexedPages: 17,
            totalPages: 100,
            thumbnailUrl: null,
            createdAt: "2026-12-06T00:00:00Z",
          },
        ]);
      }
      if (callCount === 2) {
        return makeNoteDetail([
          {
            assetId: 1,
            fileName: "미적분_기출.pdf",
            fileType: "pdf",
            fileSize: 1024 * 1024,
            indexStatus: "INDEXING",
            indexedPages: 64,
            totalPages: 100,
            thumbnailUrl: null,
            createdAt: "2026-12-06T00:00:00Z",
          },
        ]);
      }
      return makeNoteDetail([
        {
          assetId: 1,
          fileName: "미적분_기출.pdf",
          fileType: "pdf",
          fileSize: 1024 * 1024,
          indexStatus: "READY",
          indexedPages: 100,
          totalPages: 100,
          thumbnailUrl: null,
          createdAt: "2026-12-06T00:00:00Z",
        },
      ]);
    });

    renderStorageContent();

    await waitFor(() => {
      expect(screen.getByText("분석 중 17/100쪽")).toBeVisible();
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    await waitFor(() => {
      expect(screen.getByText("분석 중 64/100쪽")).toBeVisible();
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    await waitFor(() => {
      expect(screen.queryByText(/분석 중/)).toBeNull();
    });

    const countAfterReady = callCount;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    expect(callCount).toBe(countAfterReady);
  });

  it("READY_WITH_LIMITATIONS와 FAILED 배지를 표시하고, 구형 ocrStatus=processing만 있을 때는 폴링하지 않는다", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mockedGetNoteDetail.mockResolvedValue(
      makeNoteDetail([
        {
          assetId: 2,
          fileName: "스캔_부분제한.pdf",
          fileType: "pdf",
          fileSize: 2048,
          indexStatus: "READY_WITH_LIMITATIONS",
          indexedPages: 18,
          totalPages: 20,
          ocrStatus: "processing",
          thumbnailUrl: null,
          createdAt: "2026-12-06T00:00:00Z",
        },
        {
          assetId: 3,
          fileName: "색인_실패.pdf",
          fileType: "pdf",
          fileSize: 2048,
          indexStatus: "FAILED",
          indexedPages: 0,
          totalPages: 20,
          ocrStatus: "processing",
          thumbnailUrl: null,
          createdAt: "2026-12-06T00:00:00Z",
        },
        {
          assetId: 4,
          fileName: "일반_이미지.png",
          fileType: "png",
          fileSize: 1024,
          indexStatus: null,
          indexedPages: null,
          totalPages: null,
          ocrStatus: "processing",
          thumbnailUrl: "https://storage.example.test/img.png",
          createdAt: "2026-12-06T00:00:00Z",
        },
      ]),
    );

    renderStorageContent();

    await waitFor(() => {
      expect(screen.getByText("일부 페이지 제한")).toBeVisible();
      expect(screen.getByText("실패")).toBeVisible();
    });
    expect(screen.queryByText(/분석 중/)).toBeNull();
    expect(mockedGetNoteDetail).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    // 구형 ocrStatus="processing"에 의존하지 않으므로 추가 폴링이 발생하지 않는다.
    expect(mockedGetNoteDetail).toHaveBeenCalledTimes(1);
  });
});
