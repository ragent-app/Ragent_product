"use strict";

// Pure run-activity projections (Stage 2 extraction of run-activity-ui.js,
// unlocked once the retained-sends WIP (§6.5) landed): event boundary
// resolution, text clipping / base-name helpers, deterministic subject
// formatting, plan-item normalization and
// progress presentation, tool-kind inference and optimistic activity
// projections. i18n (t) is injected via the environment contract
// (root.RagentRunActivityEnvironment) with the same fallbacks as the
// legacy module (key passthrough / String(value ?? "")). Two legacy
// bindings are deliberately not ported: formatRunActivitySummary's
// default `activity = currentActivity` (module-singleton state; callers
// pass the activity explicitly) and the module-state half (setActivity /
// applyEvent / noteProgressPlan / presentation getters / subscribe).
// Locked against the legacy implementation by
// tests/test-chat-run-activity-core.mjs.

(function attachRagentRunActivityCore(root) {
  const DEFAULT_ENVIRONMENT = Object.freeze({
    t: null,
  });
  const environment = new Proxy(
    root.RagentRunActivityEnvironment || {},
    {
      get: (target, prop) => (prop in target ? target[prop] : DEFAULT_ENVIRONMENT[prop]),
    },
  );

  function tr(key, vars = {}) {
    return typeof environment.t === "function" ? environment.t(key, vars) : key;
  }

  function trOrFallback(key, fallback) {
    const value = tr(key);
    return value && value !== key ? value : fallback;
  }

  function eventBoundary(event) {
    if (Number.isInteger(event?.endSeq) && event.endSeq > 0) return event.endSeq;
    if (Number.isInteger(event?.blockEndSeq) && event.blockEndSeq > 0) return event.blockEndSeq;
    return Number.isInteger(event?.seq) ? event.seq : 0;
  }

  function baseName(value) {
    const normalized = String(value || "").trim().replace(/\\/g, "/").replace(/\/+$/, "");
    if (!normalized) return "";
    return normalized.slice(normalized.lastIndexOf("/") + 1);
  }

  function clip(value, maxLength = 48) {
    const normalized = String(value || "").replace(/\s+/g, " ").trim();
    if (!normalized || normalized.length <= maxLength) return normalized;
    return `${normalized.slice(0, Math.max(1, maxLength - 1)).trimEnd()}…`;
  }

  function subjectForActivity(activity) {
    if (webActionForActivity(activity)) return "";
    const explicit = activity?.subject;
    if (typeof explicit === "string" && explicit.trim()) return clip(explicit);
    const kind = String(activity?.labelKind || activity?.kind || "").trim().toLowerCase();
    const detail = String(activity?.detail || "").trim();
    if (["file_edit", "edit", "read", "delete"].includes(kind)) return baseName(detail);
    if (kind === "search") return clip(detail.split(/\s+·\s+/)[0]);
    if (["web", "fetch", "click", "input", "scroll", "capture", "generate", "mcp", "subagent", "task_create", "task_update", "task_read", "task_list", "task_stop", "message", "wait", "question", "other", "command", "execute", "move", "switch_mode"].includes(kind)) return clip(detail, 80);
    return "";
  }

  function normalizeActivityKind(activity) {
    const supportedKinds = new Set([
      "approval", "command", "execute", "execute_composite", "read", "list", "inspect", "search", "file_edit", "edit",
      "delete", "move", "web", "fetch", "click", "input", "scroll", "capture", "generate", "mcp", "subagent", "task_create", "task_update", "task_read",
      "task_list", "task_stop", "message", "wait", "question", "other", "planning", "responding",
      "think", "switch_mode", "thinking", "waiting", "working",
    ]);
    const candidateKind = String(activity?.labelKind || activity?.kind || "working").trim().toLowerCase() || "working";
    return supportedKinds.has(candidateKind) ? candidateKind : "working";
  }

  function normalizeActivityLifecycle(value) {
    const lifecycle = String(value || "running").trim().toLowerCase().replace(/[\s-]+/g, "_");
    if (["waiting_user", "waiting_approval", "approval_requested"].includes(lifecycle)) {
      return "waiting_approval";
    }
    if (["completed", "complete", "done", "success", "succeeded"].includes(lifecycle)) return "completed";
    if (["failed", "error"].includes(lifecycle)) return "failed";
    if (["declined", "denied"].includes(lifecycle)) return "declined";
    if (["interrupted", "cancelled", "canceled"].includes(lifecycle)) return "interrupted";
    return "running";
  }

  function appendActivitySubject(text, subject) {
    const normalizedText = String(text || "").trim();
    const normalizedSubject = String(subject || "").trim();
    if (!normalizedSubject) return normalizedText;
    return `${normalizedText}${normalizedText ? " " : ""}${normalizedSubject}`.trim();
  }

  function translatedActivityText(key, vars = {}) {
    const value = tr(key, vars);
    return value && value !== key ? String(value).trim() : "";
  }

  function historicalActivityDescription(activity) {
    if (!activity || activity.actionRequired === true || activity.state === "queued"
      || activity.state === "waiting_user" || normalizeActivityKind(activity) === "approval") return "";
    if (!["operationId", "toolCallId", "providerItemId", "providerToolUseId"].some((key) => String(activity[key] || "").trim())) return "";
    for (const candidate of [activity, activity.presentation]) {
      if (!["tool_input_description", "provider_title"].includes(candidate?.activityDescriptionSource)) continue;
      const text = typeof candidate.activityDescription === "string" ? candidate.activityDescription.trim() : "";
      if (text) return text;
    }
    return "";
  }

  function trustedActivityDescription(activity) {
    if (!activity || normalizeActivityLifecycle(activity.operationState || activity.state) !== "running") return "";
    return historicalActivityDescription(activity);
  }

  function actionSummaryForActivity(activity) {
    if (!activity || activity.actionRequired === true || activity.state === "queued"
      || activity.state === "waiting_user" || normalizeActivityKind(activity) === "approval") return "";
    for (const candidate of [activity, activity.presentation]) {
      const text = typeof candidate?.actionSummary === "string" ? candidate.actionSummary.trim() : "";
      if (text) return text;
    }
    return "";
  }

  function descriptionFields(event) {
    const descCandidate = [event, event?.presentation].find((candidate) =>
      ["tool_input_description", "provider_title"].includes(candidate?.activityDescriptionSource)
      && typeof candidate.activityDescription === "string" && candidate.activityDescription.trim());
    const summaryCandidate = [event, event?.presentation].find((candidate) =>
      typeof candidate?.actionSummary === "string" && candidate.actionSummary.trim());
    const confidenceCandidate = [event, event?.presentation].find((candidate) =>
      typeof candidate?.actionConfidence === "string" && candidate.actionConfidence.trim());
    return {
      activityDescription: descCandidate ? descCandidate.activityDescription : "",
      activityDescriptionSource: descCandidate ? descCandidate.activityDescriptionSource : "",
      ...(summaryCandidate ? {
        actionSummary: summaryCandidate.actionSummary.trim(),
        actionSummarySource: summaryCandidate.actionSummarySource || "provider_tool_summary",
      } : {}),
      ...(confidenceCandidate ? { actionConfidence: confidenceCandidate.actionConfidence.trim() } : {}),
    };
  }

  function webActionForActivity(activity) {
    const value = activity?.webAction || activity?.presentation?.webAction || activity?.toolCall?._meta?.ragent?.webAction;
    return ["search", "open", "find", "mixed", "generic"].includes(value) ? value : "";
  }

  function operationProgressForActivity(activity) {
    if (!activity || activity.actionRequired === true || activity.state === "queued" || activity.state === "waiting_user"
      || normalizeActivityLifecycle(activity.operationState || activity.state) !== "running"
      || !["operationId", "toolCallId", "providerItemId", "providerToolUseId"].some((key) => String(activity[key] || "").trim())) return "";
    const value = activity.operationProgress || activity.presentation?.operationProgress || activity.toolCall?._meta?.ragent?.operationProgress;
    return typeof value === "string" ? clip(value, 120) : "";
  }

  function hasActiveOperationIdentity(activity) {
    const identified = ["operationId", "toolCallId", "providerItemId", "providerToolUseId"]
      .some((key) => String(activity?.[key] || "").trim());
    if (!identified) return false;
    // A reasoning item's own identity is not a tool call.
    const reasoningItem = ["thinking", "think"].includes(normalizeActivityKind(activity))
      && activity?.providerItemId && activity.providerItemId === activity.turnProgress?.itemId
      && !activity.toolCall && !activity.toolCallId && !activity.providerToolUseId
      && !trustedActivityDescription(activity) && !operationProgressForActivity(activity) && !webActionForActivity(activity);
    return !reasoningItem;
  }

  function validTurnProgress(activity) {
    const progress = activity?.turnProgress;
    return !!(progress && progress.source === "codex_summary_title" && typeof progress.text === "string" && progress.text.trim()
      && progress.runId && progress.turnId && progress.itemId && Number.isInteger(progress.sourceSeq) && progress.sourceSeq > 0
      && activity.runId && activity.runId === progress.runId
      && activity.providerTurnId && activity.providerTurnId === progress.turnId);
  }

  function isLowConfidenceOperation(activity) {
    if (!activity) return false;
    const confidence = activity.actionConfidence || activity.presentation?.actionConfidence;
    if (confidence === "low") return true;
    const kind = normalizeActivityKind(activity);
    if (["other", "mcp", "execute_composite"].includes(kind)) return true;
    const subject = String(activity.subject || subjectForActivity(activity) || "").trim();
    return subject === "PowerShell command" || subject === "shell command";
  }

  function currentTurnProgress(activity) {
    if (!validTurnProgress(activity) || !["working", "running"].includes(activity.state)
      || activity.actionRequired === true
      || normalizeActivityLifecycle(activity.operationState || activity.state) !== "running"
      || activity.group || trustedActivityDescription(activity) || operationProgressForActivity(activity)
      || webActionForActivity(activity)) return "";
    const kind = normalizeActivityKind(activity);
    if (["thinking", "think", "working"].includes(kind) && !subjectForActivity(activity) && !hasActiveOperationIdentity(activity)) {
      return clip(activity.turnProgress.text, 72);
    }
    if (isLowConfidenceOperation(activity)) {
      return clip(activity.turnProgress.text, 72);
    }
    return "";
  }

  function formatOperationActivity(activity = {}, { trailing = false } = {}) {
    if (!activity || activity.state === "idle") return "";
    if (activity.state === "queued") return translatedActivityText("activity.label.waiting");
    const kind = normalizeActivityKind(activity);
    const lifecycle = activity.actionRequired === true || activity.state === "waiting_user"
      ? "waiting_approval" : normalizeActivityLifecycle(activity.operationState || activity.state);
    const description = trustedActivityDescription(activity);
    if (lifecycle === "running" && description) return description;
    const progress = lifecycle === "running" ? operationProgressForActivity(activity) : "";
    if (progress) return progress;
    const actionSummary = actionSummaryForActivity(activity);
    if (activity.preferHistoricalSummary === true && lifecycle !== "waiting_approval") {
      if (actionSummary) return actionSummary;
      const historicalDesc = historicalActivityDescription(activity);
      if (historicalDesc) return historicalDesc;
    }
    const title = currentTurnProgress(activity);
    if (title) return title;
    if (lifecycle === "running" && actionSummary) return actionSummary;
    const webAction = webActionForActivity(activity);
    const webText = webAction ? translatedActivityText(`activity.web.${webAction}`) : "";
    if (lifecycle === "running" && webText) return webText;
    const group = activity?.group && typeof activity.group === "object" ? activity.group : null;
    if (lifecycle === "running" && group?.kind === "exploring" && Number(group.count) > 1) {
      const exploring = translatedActivityText("activity.action.running.exploring", { count: group.count });
      if (exploring) return trailing ? `${exploring}…` : exploring;
    }
    const subject = subjectForActivity(activity);
    const actionKey = `activity.action.${lifecycle}.${kind}`;
    const genericKey = `activity.action.${lifecycle}`;
    const action = translatedActivityText(actionKey, { subject });
    const generic = translatedActivityText(genericKey, { subject });
    let text = action
      ? action
      : (generic
        ? (lifecycle === "waiting_approval" ? generic : appendActivitySubject(generic, subject))
        : "");

    if (!text && lifecycle === "running") {
      text = appendActivitySubject(translatedActivityText(`activity.label.${kind}`), subject);
    }
    if (!text && lifecycle === "waiting_approval") text = translatedActivityText("operation.state.waiting_approval");
    if (!text) text = translatedActivityText(`operation.state.${lifecycle}`);
    text = String(text || "").trim();
    return trailing && text ? `${text}…` : text;
  }

  function formatRunActivitySummary(activity) {
    if (!activity || activity.state === "idle") return "";
    const kind = normalizeActivityKind(activity);
    const text = formatOperationActivity(activity);
    const waitingForOutput = activity?.providerLiveness?.phase === "awaiting_provider_output"
      && !["approval", "responding", "waiting"].includes(kind);
    const livenessLabel = waitingForOutput
      ? trOrFallback("activity.status.awaitingProviderOutput", "waiting for provider output")
      : "";
    const nativeDescription = trustedActivityDescription(activity) || operationProgressForActivity(activity)
      || currentTurnProgress(activity) || actionSummaryForActivity(activity);
    return `${text}${livenessLabel ? ` · ${livenessLabel}` : ""}${!nativeDescription && (text || livenessLabel) ? "…" : ""}`;
  }

  function normalizePlanItemStatus(value) {
    const status = String(value || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
    if (["completed", "complete", "done", "success", "succeeded"].includes(status)) return "completed";
    if (["in_progress", "active", "current", "running", "started"].includes(status)) return "in_progress";
    return "pending";
  }

  function normalizePlanItems(event) {
    const sourceItems = Array.isArray(event?.items)
      ? event.items
      : (Array.isArray(event?.plan) ? event.plan : []);
    return sourceItems
      .map((item) => (item && typeof item === "object" ? item : { text: item }))
      .map((item) => ({
        text: String(item.text || item.title || item.step || "").replace(/\s+/g, " ").trim(),
        status: normalizePlanItemStatus(item.status || item.state || (item.completed === true ? "completed" : "pending")),
      }))
      .filter((item) => item.text);
  }

  function isProgressPlanEvent(event) {
    if (String(event?.type || "") !== "plan") return false;
    const planIntent = String(event?.planIntent || "").trim().toLowerCase();
    if (planIntent) return planIntent === "progress";
    return String(event?.interactionMode || "").trim().toLowerCase() === "agent";
  }

  function buildProgressPresentation(event) {
    const items = normalizePlanItems(event);
    const total = items.length;
    if (total === 0) return null;
    const completed = items.filter((item) => item.status === "completed").length;
    if (completed >= total) return null;
    const current = items.find((item) => item.status === "in_progress")
      || items.find((item) => item.status === "pending")
      || items[items.length - 1];
    const summary = tr("plan.progress.summary", {
      completed,
      total,
      current: clip(current?.text || tr("plan.progress.empty"), 72),
    });
    return {
      text: summary,
      completed,
      total,
      current: current?.text || "",
      runId: String(event?.runId || "").trim(),
      sourceSeq: eventBoundary(event),
    };
  }

  function getPresentation() {
    const sourceSeq = Number.isInteger(currentActivity?.sourceSeq) ? currentActivity.sourceSeq : 0;
    return {
      activity: currentActivity,
      text: formatRunActivitySummary(currentActivity),
      inlineVisible: !!currentActivity
        && currentActivity.state !== "idle",
      sourceSeq,
    };
  }

  function getLivePresentation() {
    return currentProgress
      ? {
        progress: currentProgress,
        text: currentProgress.text || "",
        sourceSeq: Number.isInteger(currentProgress.sourceSeq) ? currentProgress.sourceSeq : 0,
      }
      : {
        progress: null,
        text: formatRunActivitySummary(currentActivity),
        sourceSeq: Number.isInteger(currentActivity?.sourceSeq) ? currentActivity.sourceSeq : 0,
      };
  }

  function notify() {
    const presentation = getPresentation();
    for (const subscriber of subscribers) {
      try {
        subscriber(presentation);
      } catch (error) {
        console.warn("[run-activity] subscriber failed:", error?.message || error);
      }
    }
  }

  function setActivity(activity) {
    currentActivity = activity && typeof activity === "object" ? { ...activity } : null;
    notify();
  }

  function reset() {
    currentActivity = null;
    currentProgress = null;
    notify();
  }

  function noteProgressPlan(event = {}) {
    if (!isProgressPlanEvent(event)) return false;
    const sourceSeq = eventBoundary(event);
    const currentSeq = Number.isInteger(currentProgress?.sourceSeq) ? currentProgress.sourceSeq : 0;
    if (sourceSeq > 0 && currentSeq > 0 && sourceSeq < currentSeq) return false;
    const nextProgress = buildProgressPresentation(event);
    currentProgress = nextProgress;
    notify();
    return true;
  }

  function noteFormalOutput() {
    notify();
  }

  function inferToolKind(event) {
    const toolName = String(event?.toolName || "").trim().toLowerCase();
    if (["write", "edit", "multiedit", "notebookedit", "apply_patch"].includes(toolName)) return "file_edit";
    if (["read", "view", "cat"].includes(toolName)) return "read";
    if (["grep", "glob", "search", "rg", "find"].includes(toolName)) return "search";
    if (toolName.includes("web") || toolName.includes("browser")) return "web";
    if (toolName.includes("agent")) return "subagent";
    if (["bash", "shell", "shell_command", "command"].includes(toolName)) return "command";
    return "mcp";
  }

  function optimisticActivityForEvent(event) {
    const type = String(event?.type || "");
    if (type === "operation") {
      return {
        kind: String(event.kind || "working").trim().toLowerCase() || "working",
        labelKind: String(event.labelKind || event.presentation?.labelKind || "").trim(),
        detail: event.detail || event.command || "",
        operationId: event.operationId || "",
        operationState: event.state || "running",
        webAction: webActionForActivity(event),
        operationProgress: event.operationProgress || event.presentation?.operationProgress || "",
        ...descriptionFields(event),
      };
    }
    if (type === "file_change") return { kind: "file_edit", detail: event.filePath || "" };
    if (type === "tool_use") return { kind: inferToolKind(event), detail: event.filePath || "", webAction: webActionForActivity(event), operationProgress: event.operationProgress || "", ...descriptionFields(event) };
    if (type === "thinking_block" || type === "reasoning") return { kind: "thinking", detail: "" };
    if (type === "context_operation" || type === "context_barrier") return { kind: "working", detail: "" };
    if (type === "status") return { kind: "working", detail: "" };
    return null;
  }

  root.RagentRunActivityCore = {
    eventBoundary,
    baseName,
    clip,
    subjectForActivity,
    formatOperationActivity,
    formatRunActivitySummary,
    normalizePlanItemStatus,
    normalizePlanItems,
    isProgressPlanEvent,
    buildProgressPresentation,
    inferToolKind,
    optimisticActivityForEvent,
  };
})(typeof globalThis !== "undefined" ? globalThis : {});
