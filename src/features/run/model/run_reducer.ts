import {
  TERMINAL_RUN_STATUSES,
  toEventId,
  type ActiveRunStatus,
  type ActivityFrame,
  type AssistantConversationMessage,
  type BrowserFrame,
  pickCompletionExtension,
  type CompletionExtension,
  type ConversationPage,
  type PublicRunStatus,
  type Uuid,
} from "@/shared/contracts/browser_run_v1";
import type {
  ActivityEntry,
  CanonicalResponse,
  ConversationResume,
  RunAction,
  RunIdentity,
  RunState,
} from "./run_state";

const EMPTY_IDENTITY: RunIdentity = {
  requestId: null,
  noteId: null,
  userMessageId: null,
  assistantMessageId: null,
  requestedTasks: [],
};

export const createInitialRunState = (): RunState => ({
  runId: null,
  status: null,
  identity: EMPTY_IDENTITY,
  lastSeq: 0,
  cursor: null,
  activityOrder: [],
  activities: {},
  pages: [],
  reExplanationDeltas: [],
  reExplanationText: "",
  nextDeltaIndex: 0,
  cancelingBoundarySeq: null,
  response: null,
  failure: null,
  cancel: null,
});

/**
 * v1.1 확장 세 필드(`pickCompletionExtension`). 셋이 모두 있을 때만 쓰고, 하나라도 빠지면 확장 이전 응답처럼
 * 모두 null로 둔다 — 근거 없는 배지를 그리지 않는다. 일부만 온 계약 위반은 개발 모드에서 경고한다
 * (배지가 조용히 사라지는 원인을 찾을 수 있게).
 */
const toCompletionExtension = (
  source: CompletionExtension,
): Pick<
  CanonicalResponse,
  "responseKind" | "assuranceScope" | "solutionChecks"
> => {
  const picked = pickCompletionExtension(source);
  if (picked.status === "present") return picked.extension;
  if (
    picked.status === "partial" &&
    import.meta.env.DEV &&
    import.meta.env.MODE !== "test"
  )
    console.warn(
      "[browser-run v1.1] responseKind·assuranceScope·solutionChecks 중 일부만 왔습니다. 확장 없음으로 그립니다.",
    );
  return { responseKind: null, assuranceScope: null, solutionChecks: null };
};

export const isTerminalRunStatus = (status: PublicRunStatus | null) =>
  status !== null &&
  (TERMINAL_RUN_STATUSES as readonly string[]).includes(status);

/**
 * run 하나의 상태 reducer (순수 함수).
 *
 * 반영하지 않는 입력은 같은 state 참조를 그대로 돌려준다:
 * terminal 뒤 입력, 다른 run의 frame, `seq <= lastSeq`(같은 event id 재전달 포함), heartbeat.
 * started 없이 온 activity 후속 이벤트·이미 outcome이 정해진 Activity의 이벤트는 내용을 바꾸지 않지만
 * 받은 frame이므로 `lastSeq`·cursor는 올린다(cursor = 마지막으로 받은 frame id).
 */
export const runReducer = (state: RunState, action: RunAction): RunState => {
  if (isTerminalRunStatus(state.status)) return state;
  switch (action.type) {
    case "frame":
      return applyFrame(state, action.frame);
    case "conversation":
      return applyConversation(
        state,
        action.page,
        action.runId,
        action.resume ?? "replay",
      );
    case "heartbeat":
      return state;
  }
};

/** frame 목록을 차례로 반영한다(테스트·replay 편의). */
export const reduceFrames = (
  frames: readonly BrowserFrame[],
  state: RunState = createInitialRunState(),
) =>
  frames.reduce(
    (current, frame) => runReducer(current, { type: "frame", frame }),
    state,
  );

// ---------------------------------------------------------------------------
// frame
// ---------------------------------------------------------------------------

const applyFrame = (state: RunState, frame: BrowserFrame): RunState => {
  if (state.runId !== null && frame.runId !== state.runId) return state;
  if (frame.seq <= state.lastSeq) return state;

  const next = applyFramePayload(state, frame) ?? state;
  return {
    ...next,
    runId: frame.runId,
    lastSeq: frame.seq,
    cursor: toEventId(frame.runId, frame.seq),
  };
};

const ACTIVE_STATUS_RANK: Record<ActiveRunStatus, number> = {
  PENDING: 0,
  RUNNING: 1,
  CANCELING: 2,
};

/** 진행 중 status는 PENDING→RUNNING→CANCELING으로만 움직인다(뒤로 가지 않는다). */
const advanceStatus = (
  status: PublicRunStatus | null,
  incoming: ActiveRunStatus,
): PublicRunStatus => {
  if (status === null || !(status in ACTIVE_STATUS_RANK)) return incoming;
  const current = status as ActiveRunStatus;
  return ACTIVE_STATUS_RANK[incoming] > ACTIVE_STATUS_RANK[current]
    ? incoming
    : current;
};

/** 진행 frame은 PENDING을 RUNNING으로 올린다. CANCELING은 되돌리지 않는다. */
const progressed = (status: PublicRunStatus | null) =>
  advanceStatus(status, "RUNNING");

/** `null`이면 내용을 바꾸지 않는 frame이다(cursor는 `applyFrame`이 올린다). */
const applyFramePayload = (
  state: RunState,
  frame: BrowserFrame,
): RunState | null => {
  switch (frame.type) {
    case "run.created": {
      const { payload } = frame;
      return {
        ...state,
        status: advanceStatus(state.status, "PENDING"),
        identity: {
          requestId: payload.requestId,
          noteId: payload.noteId,
          userMessageId: payload.userMessageId,
          assistantMessageId: payload.assistantMessageId,
          requestedTasks: [...payload.requestedTasks],
        },
      };
    }
    case "activity.started":
    case "activity.updated":
    case "activity.completed":
    case "activity.failed":
    case "activity.canceled":
      return applyActivityFrame(state, frame);
    case "re_explanation.delta": {
      if (
        (state.cancelingBoundarySeq !== null &&
          frame.seq >= state.cancelingBoundarySeq) ||
        isTerminalRunStatus(state.status)
      )
        return null;
      const { deltaIndex, delta } = frame.payload;
      // 재전송·단절 복구로 이미 반영한 deltaIndex가 다시 오면 본문을 중복 누적하지 않는다.
      if (deltaIndex !== state.nextDeltaIndex) return null;
      return {
        ...state,
        status: progressed(state.status),
        reExplanationDeltas: [...state.reExplanationDeltas, delta],
        reExplanationText: state.reExplanationText + delta,
        nextDeltaIndex: deltaIndex + 1,
      };
    }
    case "response.page.started": {
      const { payload } = frame;
      if (
        state.pages.some(
          (page) => page.responsePageId === payload.responsePageId,
        )
      )
        return state;
      const pages = [
        ...state.pages,
        {
          responsePageId: payload.responsePageId,
          pageIndex: payload.pageIndex,
          presentation: payload.presentation,
          completed: false,
        },
      ].sort((left, right) => left.pageIndex - right.pageIndex);
      return { ...state, status: progressed(state.status), pages };
    }
    case "response.page.completed": {
      const { payload } = frame;
      return {
        ...state,
        status: progressed(state.status),
        pages: state.pages.map((page) =>
          page.responsePageId === payload.responsePageId
            ? { ...page, completed: true }
            : page,
        ),
      };
    }
    case "run.canceling":
      return { ...state, status: "CANCELING", cancelingBoundarySeq: frame.seq };
    case "run.completed": {
      const { payload } = frame;
      return {
        ...state,
        status: "COMPLETED",
        reExplanationDeltas: [],
        reExplanationText: "",
        nextDeltaIndex: 0,
        response: {
          assistantMessageId: payload.assistantMessageId,
          responseDisposition: payload.responseDisposition,
          clarificationReason: payload.clarificationReason ?? null,
          ...(payload.clarificationCandidates &&
            payload.clarificationCandidates.length > 0 && {
              clarificationCandidates: payload.clarificationCandidates.map(
                (candidate) => ({ ...candidate }),
              ),
            }),
          assistantResponse: payload.assistantResponse,
          verificationSummary: payload.verificationSummary ?? [],
          ...toCompletionExtension(payload),
        },
      };
    }
    case "run.failed": {
      const { payload } = frame;
      return {
        ...state,
        status: "FAILED",
        failure: {
          code: payload.code,
          reason: payload.reason ?? null,
          message: payload.message,
          recoverable: payload.recoverable,
        },
      };
    }
    case "run.canceled": {
      const { payload } = frame;
      return {
        ...state,
        status: "CANCELED",
        cancel: { cause: payload.cause, message: payload.message },
      };
    }
  }
};

// ---------------------------------------------------------------------------
// activity
// ---------------------------------------------------------------------------

const createActivityEntry = (
  frame: Extract<ActivityFrame, { type: "activity.started" }>,
): ActivityEntry => ({
  activityId: frame.payload.activityId,
  kind: frame.payload.kind,
  label: frame.payload.label,
  responsePageId: null,
  phase: "running",
  progressStatus: null,
  message: null,
  methodLabel: null,
  stepProgress: null,
  pageProgress: null,
  targets: [],
  reason: null,
  assetOutcome: null,
  matchStatus: null,
  limitedPages: [],
  durationMs: null,
  readBackProblems: [],
  failureCode: null,
  startedSeq: frame.seq,
  updatedSeq: frame.seq,
});

/**
 * kind별 payload 필드를 Activity에 옮긴다. 진행 중에는 payload에 없는 필드가 이전 값을 유지한다.
 * activity terminal에서는 진행 sub-state를 지우고 message를 그 payload 값(없으면 null)으로 바꾼다.
 */
const mergeActivityPayload = (
  entry: ActivityEntry,
  frame: ActivityFrame,
): ActivityEntry => {
  const payload = frame.payload;
  const next: ActivityEntry = { ...entry, updatedSeq: frame.seq };

  if (frame.type === "activity.updated") {
    if (frame.payload.message != null) next.message = frame.payload.message;
  } else if (frame.type !== "activity.started") {
    next.progressStatus = null;
    next.message = frame.payload.message ?? null;
  }
  if ("methodLabel" in payload) next.methodLabel = payload.methodLabel;
  if ("progress" in payload) next.stepProgress = { ...payload.progress };
  if ("processedPages" in payload)
    next.pageProgress = {
      processedPages: payload.processedPages,
      totalPages: payload.totalPages,
    };

  switch (frame.type) {
    case "activity.started": {
      const started = frame.payload;
      next.label = started.label;
      next.responsePageId = started.responsePageId ?? null;
      if (started.kind === "asset_understanding") {
        next.reason = started.reason;
        next.targets = started.targets.map((target) => ({ ...target }));
      }
      break;
    }
    case "activity.updated":
      next.progressStatus = frame.payload.status ?? next.progressStatus;
      break;
    case "activity.completed": {
      const completed = frame.payload;
      next.phase = "completed";
      if (completed.kind === "asset_understanding")
        next.assetOutcome = completed.outcome ?? null;
      if (completed.kind === "note_retrieval") {
        next.matchStatus = completed.matchStatus;
        next.limitedPages = (completed.pages ?? []).map((page) => ({
          ...page,
        }));
      }
      if (completed.kind === "code_execution")
        next.durationMs = completed.durationMs ?? null;
      if (completed.kind === "read_back")
        next.readBackProblems = completed.problems.map((problem) => ({
          ...problem,
          choices: [...(problem.choices ?? [])],
        }));
      break;
    }
    case "activity.failed":
      next.phase = "failed";
      next.failureCode = frame.payload.code;
      break;
    case "activity.canceled":
      next.phase = "canceled";
      break;
  }
  return next;
};

/**
 * 새 Activity를 순서에 넣는다. 처음 등장 순서대로 뒤에 붙이되, read_back(Read-back)은 진행의 첫 단계라
 * 늦게 와도 앞쪽 read_back들 다음(다른 kind보다 앞)에 넣는다. 모든 소비자가 같은 순서를 본다.
 */
const insertActivityId = (
  order: string[],
  activityId: string,
  kind: ActivityFrame["payload"]["kind"],
  activities?: RunState["activities"],
) => {
  if (kind !== "read_back") return [...order, activityId];
  const firstOther = order.findIndex(
    (id) => activities?.[id]?.kind !== "read_back",
  );
  return firstOther < 0
    ? [...order, activityId]
    : [...order.slice(0, firstOther), activityId, ...order.slice(firstOther)];
};

const applyActivityFrame = (
  state: RunState,
  frame: ActivityFrame,
): RunState | null => {
  const { activityId, kind } = frame.payload;
  const existing = state.activities[activityId];

  // started 없는 후속 이벤트(대화 조회로 중간부터 이어 받은 경우)와 kind가 다른 이벤트는 반영하지 않는다.
  if (!existing && frame.type !== "activity.started") return null;
  if (existing && existing.kind !== kind) return null;
  // terminal outcome은 덮어쓰지 않는다.
  if (existing && existing.phase !== "running") return null;

  const entry = mergeActivityPayload(
    existing ??
      createActivityEntry(
        frame as Extract<ActivityFrame, { type: "activity.started" }>,
      ),
    frame,
  );
  return {
    ...state,
    status: progressed(state.status),
    activityOrder: existing
      ? state.activityOrder
      : insertActivityId(
          state.activityOrder,
          activityId,
          kind,
          state.activities,
        ),
    activities: { ...state.activities, [activityId]: entry },
  };
};

// ---------------------------------------------------------------------------
// 대화 조회 초기화
// ---------------------------------------------------------------------------

const findAssistantMessage = (page: ConversationPage, runId: Uuid) =>
  page.messages.find(
    (message): message is AssistantConversationMessage =>
      message.role === "assistant" && message.runId === runId,
  );

/**
 * 대화 조회로 run 하나를 초기화·보강한다.
 * - 대상 run: `runId` → 지금 추적 중인 run → `activeRun` 순서. 다른 run이면 바꾸지 않는다.
 * - activeRun이면 status를 앞으로만 옮긴다(PENDING→RUNNING→CANCELING).
 *   `resume: "cursor"`이고 아직 cursor가 없을 때만 `lastSeq`·cursor를 activeRun 값으로 둔다.
 *   이미 frame을 받았거나 cursor가 있으면 cursor를 당기지 않는다(받고 있는 frame을 버리지 않는다).
 * - terminal assistant message면 결과(응답·실패·취소)로 terminal 상태를 만든다. `lastSeq`·cursor는 그대로 둔다.
 */
const applyConversation = (
  state: RunState,
  page: ConversationPage,
  requestedRunId: Uuid | undefined,
  resume: ConversationResume,
): RunState => {
  const runId = requestedRunId ?? state.runId ?? page.activeRun?.runId;
  if (runId === undefined) return state;
  if (state.runId !== null && state.runId !== runId) return state;

  const assistant = findAssistantMessage(page, runId);
  const identity: RunIdentity = {
    ...state.identity,
    noteId: state.identity.noteId ?? page.noteId,
    assistantMessageId:
      state.identity.assistantMessageId ?? assistant?.messageId ?? null,
  };

  const activeRun = page.activeRun?.runId === runId ? page.activeRun : null;
  if (activeRun) {
    const adoptCursor = resume === "cursor" && state.cursor === null;
    const status = advanceStatus(state.status, activeRun.status);
    if (!adoptCursor && status === state.status && state.runId !== null)
      return state;
    return {
      ...state,
      runId,
      identity,
      status,
      cancelingBoundarySeq:
        state.cancelingBoundarySeq ??
        (activeRun.status === "CANCELING" ? activeRun.lastSeq + 1 : null),
      ...(adoptCursor && {
        lastSeq: activeRun.lastSeq,
        cursor: toEventId(runId, activeRun.lastSeq),
      }),
    };
  }

  if (!assistant) return state;
  const content = assistant.assistant;
  switch (assistant.status) {
    case "COMPLETED":
      if (!content.assistantResponse || !content.responseDisposition)
        return state;
      return {
        ...state,
        runId,
        identity,
        status: "COMPLETED",
        reExplanationDeltas: [],
        reExplanationText: "",
        nextDeltaIndex: 0,
        response: {
          assistantMessageId: assistant.messageId,
          responseDisposition: content.responseDisposition,
          clarificationReason: content.clarificationReason,
          ...(content.clarificationCandidates &&
            content.clarificationCandidates.length > 0 && {
              clarificationCandidates: content.clarificationCandidates.map(
                (candidate) => ({ ...candidate }),
              ),
            }),
          assistantResponse: content.assistantResponse,
          verificationSummary: content.verificationSummary,
          ...toCompletionExtension(content),
        },
      };
    case "FAILED":
      if (!content.failure) return state;
      return {
        ...state,
        runId,
        identity,
        status: "FAILED",
        failure: { ...content.failure },
      };
    case "CANCELED":
      if (!content.cancel) return state;
      return {
        ...state,
        runId,
        identity,
        status: "CANCELED",
        cancel: { ...content.cancel },
      };
    case "PENDING":
    case "STREAMING":
      // activeRun이 아닌 진행 중 placeholder는 상태 근거가 없다(본문도 비공개).
      return state.runId === null ? { ...state, runId, identity } : state;
  }
};
