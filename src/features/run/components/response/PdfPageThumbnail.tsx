import { useEffect, useRef } from "react";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import pdfjsWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { cn } from "@/shared/utils/cn";

let pdfjsModulePromise: Promise<typeof import("pdfjs-dist")> | null = null;

const loadPdfJs = () => {
  if (!pdfjsModulePromise) {
    pdfjsModulePromise = import("pdfjs-dist").catch((error) => {
      pdfjsModulePromise = null;
      throw error;
    });
  }
  return pdfjsModulePromise;
};

const summarizePdfError = (error: unknown) => {
  const err =
    typeof error === "object" && error !== null
      ? (error as { name?: unknown; status?: unknown })
      : null;
  return {
    name: typeof err?.name === "string" && err.name ? err.name : "PdfError",
    status: typeof err?.status === "number" ? err.status : null,
  };
};

interface PdfPageThumbnailProps {
  fileUrl: string;
  pageNumber: number;
  width?: number;
  className?: string;
  onError?: () => void;
}

/**
 * PDF의 지정된 단일 페이지(`pageNumber`)만 `pdf.js`로 직접 렌더링하는 썸네일.
 * `pdfjs-dist`는 실제 썸네일이 마운트될 때 동적 import해 비-PDF 응답·테스트 환경에 부담을 주지 않는다.
 * 로드·페이지 조회·렌더 실패 시 `onError`를 호출해 호출부가 텍스트 전용 fallback으로 전환할 수 있게 한다.
 * 정리(teardown) 시 `loadingTask.destroy()`를 최대 1회만 호출하고 거부된 프로미스를 안전하게 처리한다.
 */
export const PdfPageThumbnail = ({
  fileUrl,
  pageNumber,
  width = 88,
  className,
  onError,
}: PdfPageThumbnailProps) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const onErrorRef = useRef(onError);
  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  useEffect(() => {
    if (!fileUrl || !Number.isInteger(pageNumber) || pageNumber < 1) {
      onErrorRef.current?.();
      return;
    }

    let cancelled = false;
    let destroyed = false;
    let renderTask: RenderTask | null = null;
    let loadingTask: {
      promise: Promise<PDFDocumentProxy>;
      destroy?: () => Promise<void> | void;
    } | null = null;

    const destroyLoadingTaskOnce = () => {
      if (destroyed || !loadingTask) return;
      destroyed = true;
      try {
        void Promise.resolve(loadingTask.destroy?.()).catch(() => {});
      } catch {
        // 정리 중 동기 예외는 무시한다.
      }
    };

    const renderSinglePage = async () => {
      try {
        const pdfjsLib = await loadPdfJs();
        if (cancelled) return;

        if (pdfjsLib.GlobalWorkerOptions) {
          pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorkerUrl;
        }

        const task = pdfjsLib.getDocument(fileUrl);
        loadingTask = task;
        const pdf = await task.promise;
        if (cancelled) {
          destroyLoadingTaskOnce();
          return;
        }

        if (
          typeof pdf.numPages === "number" &&
          (pageNumber < 1 || pageNumber > pdf.numPages)
        ) {
          onErrorRef.current?.();
          return;
        }

        const page = await pdf.getPage(pageNumber);
        if (cancelled) return;

        const canvas = canvasRef.current;
        if (!canvas) return;

        const unscaledViewport = page.getViewport({ scale: 1 });
        const scale =
          unscaledViewport.width > 0 ? width / unscaledViewport.width : 1;
        const viewport = page.getViewport({ scale });

        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));

        const canvasContext = canvas.getContext("2d");
        if (!canvasContext) {
          onErrorRef.current?.();
          return;
        }

        renderTask = page.render({
          canvas,
          canvasContext,
          viewport,
        });
        await renderTask.promise;
      } catch (error: unknown) {
        const isRenderCancel =
          typeof error === "object" &&
          error !== null &&
          (error as { name?: unknown }).name === "RenderingCancelledException";
        if (!cancelled && !isRenderCancel) {
          console.error(
            "PDF 페이지 썸네일 렌더링 실패:",
            summarizePdfError(error),
          );
          onErrorRef.current?.();
        }
      }
    };

    void renderSinglePage();

    return () => {
      cancelled = true;
      renderTask?.cancel();
      destroyLoadingTaskOnce();
    };
  }, [fileUrl, pageNumber, width]);

  return (
    <div
      data-pdf-thumbnail-page={pageNumber}
      className={cn(
        "flex shrink-0 items-center justify-center overflow-hidden rounded-[6px] border border-[#D1D6DE] bg-white",
        className,
      )}
    >
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="block max-w-full"
      />
    </div>
  );
};
