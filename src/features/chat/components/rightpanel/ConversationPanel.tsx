import { useEffect, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import { ChatInput } from "@/features/editor/components/ChatInput";
import type { ChatSendData } from "@/features/editor/components/ChatInput";
import type { Attachment } from "@/features/editor/hooks/useAttachments";
import { useAssetUpload } from "@/features/assets/hooks/useAssetUpload";
import { useUploadPolicy } from "@/features/assets/hooks/useUploadPolicy";
import { validateFileAgainstPolicy } from "@/features/assets/utils/fileValidation";
import { resolveUploadErrorMessage } from "@/features/assets/utils/uploadErrorMessage";
import { isUuid } from "@/features/run/api";
import { useStorageStore } from "@/features/storage/store/useStorageStore";
import { showErrorToast } from "@/shared/lib/toast";
import {
  ACTIVE_RUN_INPUT_HINT,
  CANCELING_BUTTON_TEXT,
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
  } = conversation;
  const [searchParams] = useSearchParams();
  const viewerFileId = useStorageStore((s) => s.viewerFileId);
  const viewerPage = useStorageStore((s) => s.viewerPage);
  const viewerReady = useStorageStore((s) => s.viewerReady);
  const { uploadAsset } = useAssetUpload();
  const policy = useUploadPolicy();
  const blockedSeconds = useRetryCountdown(composer.blockedUntil);
  const activeNoteRef = useRef<number | null>(noteNumber);

  useEffect(() => {
    activeNoteRef.current = noteNumber;
    return () => {
      activeNoteRef.current = null;
    };
  }, [noteNumber]);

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
      const maxPerTurn = policy.turnAttachment.maxAttachmentsPerTurn;
      if (data.attachments.length > maxPerTurn) {
        showErrorToast(
          `턴당 최대 ${maxPerTurn}개의 파일만 첨부할 수 있습니다.`,
        );
        return false;
      }

      if (validNoteId === null) {
        showErrorToast(
          "노트 정보를 찾을 수 없습니다. 페이지를 새로고침 해주세요.",
        );
        return false;
      }

      const filesToUpload: File[] = [];
      for (const attachment of data.attachments) {
        const file = toUploadableFile(attachment);
        if (!file) {
          showErrorToast("첨부 파일을 처리할 수 없습니다.");
          return false;
        }
        const check = validateFileAgainstPolicy(file, policy);
        if (!check.valid) {
          showErrorToast(check.message);
          return false;
        }
        filesToUpload.push(file);
      }

      try {
        for (const file of filesToUpload) {
          const uploaded = await uploadAsset(validNoteId, file, {
            purpose: "TURN_ATTACHMENT",
          });
          if (activeNoteRef.current !== validNoteId) {
            return false;
          }
          if (uploaded.attachmentId && isUuid(uploaded.attachmentId)) {
            attachmentIds.push(uploaded.attachmentId);
          }
        }
      } catch (error) {
        if (activeNoteRef.current === validNoteId) {
          showErrorToast(resolveUploadErrorMessage(error));
        }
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
      ...(attachmentIds.length > 0 && { turnAttachmentIds: attachmentIds }),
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
            activeHint: ACTIVE_RUN_INPUT_HINT,
          }}
          isSendBlocked={blockedSeconds > 0 || composer.stalled}
          draftRestore={draftRestore}
        />
      </div>
    </div>
  );
};
