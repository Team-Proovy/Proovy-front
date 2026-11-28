import { useEffect, useRef } from "react";
import axios from "axios";
import { useSearchParams } from "react-router-dom";
import { ChatInput } from "@/features/editor/components/ChatInput";
import type { ChatSendData } from "@/features/editor/components/ChatInput";
import type { Attachment } from "@/features/editor/hooks/useAttachments";
import { useAssetUpload } from "@/features/assets/hooks/useAssetUpload";
import { useUploadPolicy } from "@/features/assets/hooks/useUploadPolicy";
import {
  formatTurnAttachmentPolicyHint,
  resolveUploadMimeType,
  validateTurnAttachmentImagePixels,
  validateTurnAttachmentsAgainstPolicy,
} from "@/features/assets/utils/fileValidation";
import { resolveUploadErrorMessage } from "@/features/assets/utils/uploadErrorMessage";
import { isUuid } from "@/features/run/api";
import { useStorageStore } from "@/features/storage/store/useStorageStore";
import { showErrorToast } from "@/shared/lib/toast";
import {
  ACTIVE_RUN_INPUT_HINT,
  CANCELING_BUTTON_TEXT,
  CONNECTING_INPUT_HINT,
  STOP_BUTTON_LABEL,
} from "../../run/conversation_notice";
import type { NoteConversation } from "../../run/useNoteConversation";
import { useRetryCountdown } from "../../run/useRetryCountdown";
import { ConversationMessages } from "./ConversationMessages";
import { ConversationNotices } from "./ConversationNotices";

const parsePositiveAssetId = (
  raw: string | number | null | undefined,
): number | null => {
  if (raw == null) return null;
  const parsed =
    typeof raw === "number" ? raw : /^\d+$/.test(raw) ? Number(raw) : NaN;
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
};

const toUploadableFile = (attachment: Attachment): File | null => {
  if (attachment.file) return attachment.file;
  if (attachment.type === "canvas" && attachment.blob) {
    const mimeType =
      attachment.blob.type && attachment.blob.type.startsWith("image/")
        ? attachment.blob.type
        : "image/png";
    const fileName =
      attachment.name && /\.(png|jpe?g|webp|pdf)$/i.test(attachment.name)
        ? attachment.name
        : `canvas_${Date.now()}.png`;
    return new File([attachment.blob], fileName, { type: mimeType });
  }
  return null;
};

interface ConversationPanelProps {
  conversation: NoteConversation;
  /** #파일 멘션용 Note 번호(구형 자산 API) */
  noteNumber: number | null;
}

/**
 * Note 대화 오른쪽 패널 — 대화 목록·안내·입력창 (S08)
 *
 * 입력창은 Active Run 동안 draft만 쓰고 정지 버튼을 보인다. CANCELING이면 "중단 중"으로 전송을 막는다.
 */
const ATTACHMENT_STAGING_TTL_MS = 24 * 60 * 60 * 1000;
const NON_RECOVERABLE_CONFIRM_CODES = new Set([
  "ASSET4001",
  "ASSET4002",
  "ASSET4005",
  "ASSET4006",
  "ASSET4007",
  "ASSET4031",
  "ASSET4041",
  "STORAGE4002",
  "STORAGE4004",
  "STORAGE4005",
  "NOTE4031",
]);

export const ConversationPanel = ({
  conversation,
  noteNumber,
}: ConversationPanelProps) => {
  const {
    turns,
    history,
    loadOlder,
    retryHistory,
    notices,
    dismissNotice,
    composer,
    send,
    stop,
    reconnect,
    draftRestore,
    restoreDraft,
    acceptedAttachmentIds,
  } = conversation;
  const [searchParams] = useSearchParams();
  const viewerFileId = useStorageStore((s) => s.viewerFileId);
  const viewerPage = useStorageStore((s) => s.viewerPage);
  const viewerReady = useStorageStore((s) => s.viewerReady);
  const { uploadAsset } = useAssetUpload();
  const policy = useUploadPolicy();
  const blockedSeconds = useRetryCountdown(composer.blockedUntil);
  const activeNoteRef = useRef<number | null>(noteNumber);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const confirmedAttachmentsRef = useRef<
    Map<
      string,
      {
        noteId: number;
        attachmentId: string;
        totalPages?: number;
        confirmedAt: number;
      }
    >
  >(new Map());
  const issuedAssetsRef = useRef<
    Map<string, { noteId: number; assetId: number; issuedAt: number }>
  >(new Map());

  useEffect(() => {
    const confirmedMap = confirmedAttachmentsRef.current;
    const issuedMap = issuedAssetsRef.current;
    activeNoteRef.current = noteNumber;
    confirmedMap.clear();
    issuedMap.clear();
    return () => {
      activeNoteRef.current = null;
      uploadAbortRef.current?.abort();
      uploadAbortRef.current = null;
      confirmedMap.clear();
      issuedMap.clear();
    };
  }, [noteNumber]);

  // 첨부 검증 거부(RUN4221) 시 캐시된 첨부 참조를 폐기해 재시도 시 새로 업로드하게 한다.
  useEffect(() => {
    if (draftRestore?.rejectionCode === "RUN4221") {
      confirmedAttachmentsRef.current.clear();
      issuedAssetsRef.current.clear();
    }
  }, [draftRestore]);

  // 본인 전송이 정상 접수(run.created)되면 해당 요청에 포함된 첨부 캐시만 소비 처리한다.
  useEffect(() => {
    if (!acceptedAttachmentIds) return;
    for (const id of acceptedAttachmentIds.ids) {
      confirmedAttachmentsRef.current.delete(id);
      issuedAssetsRef.current.delete(id);
    }
  }, [acceptedAttachmentIds]);

  const handleSend = async (data: ChatSendData): Promise<boolean> => {
    const validNoteId =
      noteNumber != null && Number.isInteger(noteNumber) && noteNumber > 0
        ? noteNumber
        : null;
    const unsupported =
      data.mentionedAssetIds.length > 0 || data.mentionedToolCodes.length > 0;

    if (unsupported) {
      return send({
        text: data.message,
        latex: data.latex ?? null,
        hasUnsupportedParts: true,
      });
    }

    const attachmentIds: string[] = [];
    if (data.attachments.length > 0) {
      if (validNoteId === null) {
        showErrorToast(
          "노트 정보를 찾을 수 없습니다. 페이지를 새로고침 해주세요.",
        );
        return false;
      }

      const filesToUpload: { id: string; file: File }[] = [];
      for (const attachment of data.attachments) {
        const file = toUploadableFile(attachment);
        if (!file) {
          showErrorToast("첨부 파일을 처리할 수 없습니다.");
          return false;
        }
        filesToUpload.push({ id: attachment.id, file });
      }

      const policyCheck = validateTurnAttachmentsAgainstPolicy(
        filesToUpload.map((item) => item.file),
        policy,
      );
      if (!policyCheck.valid) {
        showErrorToast(policyCheck.message);
        return false;
      }

      for (const { file } of filesToUpload) {
        const resolvedMime = resolveUploadMimeType(file);
        if (resolvedMime?.startsWith("image/")) {
          const pixelCheck = await validateTurnAttachmentImagePixels(
            file,
            policy,
          );
          if (activeNoteRef.current !== validNoteId) {
            return false;
          }
          if (!pixelCheck.valid) {
            showErrorToast(pixelCheck.message);
            return false;
          }
        }
      }

      // 현재 첨부 목록에서 제거된 항목의 캐시 참조 정리
      const activeIds = new Set(filesToUpload.map((item) => item.id));
      for (const cachedId of confirmedAttachmentsRef.current.keys()) {
        if (!activeIds.has(cachedId)) {
          confirmedAttachmentsRef.current.delete(cachedId);
        }
      }
      for (const issuedId of issuedAssetsRef.current.keys()) {
        if (!activeIds.has(issuedId)) {
          issuedAssetsRef.current.delete(issuedId);
        }
      }

      const checkPdfPageLimit = (totalPages?: number): boolean => {
        if (
          totalPages != null &&
          totalPages > policy.turnAttachment.maxPdfPages
        ) {
          showErrorToast(
            `턴 첨부 PDF는 파일당 최대 ${policy.turnAttachment.maxPdfPages}쪽까지 가능합니다. (${formatTurnAttachmentPolicyHint(policy)})`,
          );
          return false;
        }
        return true;
      };

      uploadAbortRef.current?.abort();
      const controller = new AbortController();
      uploadAbortRef.current = controller;

      try {
        for (const { id, file } of filesToUpload) {
          if (controller.signal.aborted || activeNoteRef.current !== validNoteId) {
            return false;
          }
          const cached = confirmedAttachmentsRef.current.get(id);
          if (
            cached &&
            cached.noteId === validNoteId &&
            Date.now() - cached.confirmedAt < ATTACHMENT_STAGING_TTL_MS
          ) {
            if (!checkPdfPageLimit(cached.totalPages)) {
              return false;
            }
            if (attachmentIds.includes(cached.attachmentId)) {
              showErrorToast("중복된 첨부 파일 참조가 감지되었습니다.");
              return false;
            }
            attachmentIds.push(cached.attachmentId);
            continue;
          }
          if (cached) {
            confirmedAttachmentsRef.current.delete(id);
            issuedAssetsRef.current.delete(id);
          }

          const issued = issuedAssetsRef.current.get(id);
          const resumeAssetId =
            issued &&
            issued.noteId === validNoteId &&
            Date.now() - issued.issuedAt < ATTACHMENT_STAGING_TTL_MS
              ? issued.assetId
              : undefined;
          if (issued && resumeAssetId === undefined) {
            issuedAssetsRef.current.delete(id);
          }

          let uploaded;
          try {
            uploaded = await uploadAsset(validNoteId, file, {
              purpose: "TURN_ATTACHMENT",
              signal: controller.signal,
              resumeAssetId,
              onS3Uploaded: (assetId) => {
                issuedAssetsRef.current.set(id, {
                  noteId: validNoteId,
                  assetId,
                  issuedAt: Date.now(),
                });
              },
            });
          } catch (uploadError) {
            const errorCode =
              axios.isAxiosError(uploadError) &&
              typeof uploadError.response?.data?.code === "string"
                ? uploadError.response.data.code
                : undefined;
            if (errorCode && NON_RECOVERABLE_CONFIRM_CODES.has(errorCode)) {
              issuedAssetsRef.current.delete(id);
            }
            throw uploadError;
          }

          if (controller.signal.aborted || activeNoteRef.current !== validNoteId) {
            return false;
          }

          if (uploaded.purpose && uploaded.purpose !== "TURN_ATTACHMENT") {
            issuedAssetsRef.current.delete(id);
            showErrorToast("첨부 파일 용도가 올바르지 않습니다.");
            return false;
          }

          const refId = uploaded.attachmentId;
          if (!refId || !isUuid(refId)) {
            issuedAssetsRef.current.delete(id);
            showErrorToast(
              "첨부 파일 참조를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.",
            );
            return false;
          }
          if (attachmentIds.includes(refId)) {
            showErrorToast("중복된 첨부 파일 참조가 감지되었습니다.");
            return false;
          }

          confirmedAttachmentsRef.current.set(id, {
            noteId: validNoteId,
            attachmentId: refId,
            totalPages: uploaded.totalPages,
            confirmedAt: Date.now(),
          });

          if (!checkPdfPageLimit(uploaded.totalPages)) {
            return false;
          }

          attachmentIds.push(refId);
        }
      } catch (error) {
        if (
          controller.signal.aborted ||
          activeNoteRef.current !== validNoteId ||
          axios.isCancel(error)
        ) {
          return false;
        }
        showErrorToast(resolveUploadErrorMessage(error));
        return false;
      }

      if (attachmentIds.length !== data.attachments.length) {
        showErrorToast("일부 첨부 파일의 업로드가 완료되지 않았습니다.");
        return false;
      }
    }

    const isStorageTab = searchParams.get("panel") === "storage";
    const urlAssetId = parsePositiveAssetId(searchParams.get("file"));
    const storeAssetId = parsePositiveAssetId(viewerFileId);
    const viewerMatches =
      !isStorageTab &&
      viewerReady &&
      storeAssetId !== null &&
      (urlAssetId === null || urlAssetId === storeAssetId);

    return send({
      text: data.message,
      latex: data.latex ?? null,
      ...(attachmentIds.length > 0 && {
        turnAttachmentIds: attachmentIds,
        attachments: data.attachments,
      }),
      ...(viewerMatches && {
        viewerFocus: {
          noteAssetId: String(storeAssetId),
          page: Math.max(1, viewerPage || 1),
        },
      }),
    });
  };

  return (
    <div className="flex h-full flex-col bg-[#F1F4F8]">
      <div className="min-h-0 flex-1 overflow-hidden">
        <ConversationMessages
          turns={turns}
          history={history}
          onLoadOlder={() => void loadOlder()}
          onRefill={restoreDraft}
        />
      </div>

      <div className="flex shrink-0 flex-col items-center gap-[8px] px-[16px] pb-[20px]">
        <ConversationNotices
          notices={notices}
          onReconnect={reconnect}
          onRetryHistory={retryHistory}
          onDismiss={dismissNotice}
          className="max-w-[660px]"
        />
        <ChatInput
          noteId={noteNumber}
          onSend={handleSend}
          runControl={{
            phase: composer.phase,
            canStop: composer.canStop,
            onStop: stop,
            label: STOP_BUTTON_LABEL,
            cancelingText: CANCELING_BUTTON_TEXT,
            activeHint:
              composer.phase === "connecting"
                ? CONNECTING_INPUT_HINT
                : ACTIVE_RUN_INPUT_HINT,
          }}
          isSendBlocked={blockedSeconds > 0 || composer.stalled}
          draftRestore={draftRestore}
        />
      </div>
    </div>
  );
};
