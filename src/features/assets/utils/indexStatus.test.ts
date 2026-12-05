import { describe, expect, it } from "vitest";
import {
  formatAssetIndexStatusLabel,
  isAssetIndexing,
  normalizeIndexStatus,
} from "./indexStatus";

describe("indexStatus utils", () => {
  it("normalizes all 2.25 public indexStatus enum values and rejects unknown values", () => {
    expect(normalizeIndexStatus("NOT_INDEXED")).toBe("NOT_INDEXED");
    expect(normalizeIndexStatus("INDEXING")).toBe("INDEXING");
    expect(normalizeIndexStatus("READY")).toBe("READY");
    expect(normalizeIndexStatus("READY_WITH_LIMITATIONS")).toBe(
      "READY_WITH_LIMITATIONS",
    );
    expect(normalizeIndexStatus("FAILED")).toBe("FAILED");
    expect(normalizeIndexStatus("indexing")).toBe("INDEXING");
    expect(normalizeIndexStatus(null)).toBeNull();
    expect(normalizeIndexStatus(undefined)).toBeNull();
    expect(normalizeIndexStatus("processing")).toBeNull();
  });

  it("polls only when indexStatus is INDEXING", () => {
    expect(isAssetIndexing({ indexStatus: "INDEXING" })).toBe(true);
    expect(isAssetIndexing({ indexStatus: "NOT_INDEXED" })).toBe(false);
    expect(isAssetIndexing({ indexStatus: "READY" })).toBe(false);
    expect(
      isAssetIndexing({ indexStatus: "READY_WITH_LIMITATIONS" }),
    ).toBe(false);
    expect(isAssetIndexing({ indexStatus: "FAILED" })).toBe(false);
    expect(isAssetIndexing({ indexStatus: null })).toBe(false);
    expect(isAssetIndexing(undefined)).toBe(false);
  });

  it("formats user-facing progress and terminal status labels", () => {
    expect(
      formatAssetIndexStatusLabel({
        indexStatus: "INDEXING",
        indexedPages: 17,
        totalPages: 100,
      }),
    ).toBe("분석 중 17/100쪽");

    expect(
      formatAssetIndexStatusLabel({
        indexStatus: "INDEXING",
        indexedPages: null,
        totalPages: 40,
      }),
    ).toBe("분석 중 0/40쪽");

    expect(
      formatAssetIndexStatusLabel({
        indexStatus: "INDEXING",
        indexedPages: 0,
        totalPages: null,
      }),
    ).toBe("분석 중...");

    expect(
      formatAssetIndexStatusLabel({
        indexStatus: "READY_WITH_LIMITATIONS",
        indexedPages: 92,
        totalPages: 100,
      }),
    ).toBe("일부 페이지 제한");

    expect(
      formatAssetIndexStatusLabel({
        indexStatus: "FAILED",
        indexedPages: 0,
        totalPages: 100,
      }),
    ).toBe("실패");

    expect(
      formatAssetIndexStatusLabel({
        indexStatus: "READY",
        indexedPages: 100,
        totalPages: 100,
      }),
    ).toBeNull();

    expect(
      formatAssetIndexStatusLabel({
        indexStatus: "NOT_INDEXED",
      }),
    ).toBeNull();
  });
});
