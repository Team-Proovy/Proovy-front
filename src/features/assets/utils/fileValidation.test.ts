import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_UPLOAD_POLICY,
  formatTurnAttachmentPolicyHint,
  normalizeUploadPolicy,
  readImageDimensions,
  validateFileAgainstPolicy,
  validateTurnAttachmentImagePixels,
  validateTurnAttachmentsAgainstPolicy,
} from "./fileValidation";

const makeSizedFile = (name: string, type: string, size: number): File => {
  const file = new File([new Uint8Array(8)], name, { type });
  Object.defineProperty(file, "size", { value: size });
  return file;
};

describe("fileValidation — 채팅 전용 turnAttachment 상한 및 일반 NOTE_ASSET 경계", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("turnAttachment 전용 상한(PDF 8MiB·이미지 5MiB)이 일반 상한(20MiB·15MiB)보다 낮을 때 용도별로 정확히 분리 검사한다", () => {
    const policy = normalizeUploadPolicy({
      ...DEFAULT_UPLOAD_POLICY,
      turnAttachment: {
        maxAttachmentsPerTurn: 3,
        maxTotalSizeBytes: 30 * 1024 * 1024,
        maxPdfPages: 50,
        maxPdfSizeBytes: 8 * 1024 * 1024,
        maxImageSizeBytes: 5 * 1024 * 1024,
        maxImagePixels: 2_000_000,
      },
    });

    const pdf8M = makeSizedFile("ok.pdf", "application/pdf", 8 * 1024 * 1024);
    const pdf8M1 = makeSizedFile(
      "over.pdf",
      "application/pdf",
      8 * 1024 * 1024 + 1,
    );
    const img5M = makeSizedFile("ok.png", "image/png", 5 * 1024 * 1024);
    const img5M1 = makeSizedFile("over.png", "image/png", 5 * 1024 * 1024 + 1);

    // TURN_ATTACHMENT: 경계 통과, 1B 초과 차단
    expect(validateFileAgainstPolicy(pdf8M, policy, "TURN_ATTACHMENT").valid).toBe(true);
    expect(validateFileAgainstPolicy(pdf8M1, policy, "TURN_ATTACHMENT").valid).toBe(false);
    expect(validateFileAgainstPolicy(img5M, policy, "TURN_ATTACHMENT").valid).toBe(true);
    expect(validateFileAgainstPolicy(img5M1, policy, "TURN_ATTACHMENT").valid).toBe(false);
    expect(
      validateTurnAttachmentsAgainstPolicy([pdf8M1], policy).valid,
    ).toBe(false);

    // NOTE_ASSET: 일반 상한(20MiB / 15MiB) 기준이므로 8MiB+1 / 5MiB+1 모두 통과
    expect(validateFileAgainstPolicy(pdf8M1, policy, "NOTE_ASSET").valid).toBe(true);
    expect(validateFileAgainstPolicy(img5M1, policy, "NOTE_ASSET").valid).toBe(true);
  });

  it("구형 정책 응답에서 turnAttachment 전용 필드가 누락되면 일반 한도로 안전하게 폴백하고 안내 문구가 깨지지 않는다", () => {
    const normalized = normalizeUploadPolicy({
      pdf: { maxFileSizeBytes: 12 * 1024 * 1024, maxFileSizeMb: 12, maxPages: 80 },
      image: {
        maxFileSizeBytes: 6 * 1024 * 1024,
        maxFileSizeMb: 6,
        maxDimensionPx: 8192,
        maxPixels: 10_000_000,
      },
      turnAttachment: { maxAttachmentsPerTurn: 10 } as never,
    });

    expect(normalized.turnAttachment.maxPdfSizeBytes).toBe(12 * 1024 * 1024);
    expect(normalized.turnAttachment.maxImageSizeBytes).toBe(6 * 1024 * 1024);
    expect(normalized.turnAttachment.maxImagePixels).toBe(10_000_000);
    expect(normalized.turnAttachment.maxTotalSizeBytes).toBe(
      DEFAULT_UPLOAD_POLICY.turnAttachment.maxTotalSizeBytes,
    );
    expect(normalized.turnAttachment.maxPdfPages).toBe(
      DEFAULT_UPLOAD_POLICY.turnAttachment.maxPdfPages,
    );

    const hint = formatTurnAttachmentPolicyHint(normalized);
    expect(hint).not.toContain("NaN");
    expect(hint).not.toContain("undefined");
    expect(hint).toContain("PDF 12MB");
    expect(hint).toContain("이미지 6MB");
  });

  it("디코딩 가능한 이미지가 turnAttachment.maxImagePixels를 초과하면 차단하고 이하는 허용한다", async () => {
    const policy = normalizeUploadPolicy({
      ...DEFAULT_UPLOAD_POLICY,
      turnAttachment: {
        ...DEFAULT_UPLOAD_POLICY.turnAttachment,
        maxImagePixels: 1_000_000,
      },
    });

    vi.stubGlobal(
      "createImageBitmap",
      vi
        .fn()
        .mockResolvedValueOnce({ width: 1000, height: 1000, close: vi.fn() })
        .mockResolvedValueOnce({ width: 1001, height: 1000, close: vi.fn() }),
    );

    const blob = new Blob([new Uint8Array(16)], { type: "image/png" });
    expect((await validateTurnAttachmentImagePixels(blob, policy)).valid).toBe(
      true,
    );
    const over = await validateTurnAttachmentImagePixels(blob, policy);
    expect(over.valid).toBe(false);
    if (!over.valid) {
      expect(over.message).toContain("1,000,000px");
    }
  });

  it("jsdom 등에서 이미지 디코더가 onload/onerror를 발생시키지 않아도 제한 시간 내 null로 안전 종료한다", async () => {
    vi.stubGlobal("createImageBitmap", undefined);
    const revokeSpy = vi.fn();
    vi.stubGlobal("URL", {
      createObjectURL: vi.fn(() => "blob:hung-image"),
      revokeObjectURL: revokeSpy,
    });
    vi.stubGlobal(
      "Image",
      class {
        onload: (() => void) | null = null;
        onerror: (() => void) | null = null;
        set src(_value: string) {
          // 의도적으로 onload/onerror를 호출하지 않음
        }
      },
    );

    const dims = await readImageDimensions(
      new Blob([new Uint8Array(8)], { type: "image/png" }),
      20,
    );
    expect(dims).toBeNull();
    expect(revokeSpy).toHaveBeenCalledWith("blob:hung-image");
  });

  it("createImageBitmap이 제한 시간 내 응답하지 않으면 null로 반환하고, 뒤늦게 도착한 bitmap은 1회 close한다", async () => {
    const closeSpy = vi.fn();
    let resolveLateBitmap!: (value: {
      width: number;
      height: number;
      close: () => void;
    }) => void;

    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(
        () =>
          new Promise((resolve) => {
            resolveLateBitmap = resolve;
          }),
      ),
    );

    const dims = await readImageDimensions(
      new Blob([new Uint8Array(8)], { type: "image/png" }),
      15,
    );
    expect(dims).toBeNull();
    expect(closeSpy).not.toHaveBeenCalled();

    // 제한 시간 이후 뒤늦게 bitmap이 도착하면 누수 방지를 위해 1회 close한다.
    resolveLateBitmap({ width: 100, height: 100, close: closeSpy });
    await Promise.resolve();
    expect(closeSpy).toHaveBeenCalledTimes(1);
  });
});
