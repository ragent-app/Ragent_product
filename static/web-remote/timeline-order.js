// Shared Web timeline ordering, pending-input reconciliation, and
// run-segment grouping used by both normal chat and assistant surfaces.

function trimText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function positiveSeq(value) {
  return Number.isInteger(value) && value > 0 ? value : 0;
}

export function normalizeDeliveryState(value, fallback = '') {
  const raw = trimText(value).toLowerCase();
  if (!raw) return fallback;
  if (raw === 'queued') return 'queued';
  if (
    raw === 'pending_acceptance'
    || raw === 'pending'
    || raw === 'dispatched'
    || raw === 'sending'
    || raw === 'in_flight'
    || raw === 'replayed'
    || raw === 'rpc_accepted'
  ) {
    return 'pending_acceptance';
  }
  if (raw === 'accepted' || raw === 'confirmed' || raw === 'sent' || raw === 'answered') {
    return 'accepted';
  }
  if (raw === 'failed' || raw === 'undelivered' || raw === 'rejected' || raw === 'error') {
    return 'failed';
  }
  if (raw === 'unknown') return 'unknown';
  return fallback;
}

export function eventRawSeq(ev) {
  for (const key of ['endSeq', 'seq', 'startSeq', 'firstSeq']) {
    const val = positiveSeq(ev?.[key]);
    if (val > 0) return val;
  }
  return 0;
}

export function eventDisplaySeq(ev) {
  const display = positiveSeq(ev?.displaySeq);
  if (display > 0) return display;
  return eventRawSeq(ev);
}

export function mergeIncomingTimelineEvents(existingEvents = [], incomingEvents = []) {
  const next = Array.isArray(existingEvents) ? existingEvents.slice() : [];
  const indexByKey = new Map();
  const keysFor = (ev) => {
    const keys = [];
    if (trimText(ev?.canonicalMessageId)) keys.push(`cid:${trimText(ev.canonicalMessageId)}`);
    if (trimText(ev?.id)) keys.push(`id:${trimText(ev.id)}`);
    if (keys.length === 0) {
      const seq = eventRawSeq(ev);
      if (seq > 0) keys.push(`seq:${seq}`);
    }
    return keys;
  };
  next.forEach((ev, idx) => {
    for (const k of keysFor(ev)) indexByKey.set(k, idx);
  });
  for (const ev of Array.isArray(incomingEvents) ? incomingEvents : []) {
    if (!ev || typeof ev !== 'object') continue;
    const keys = keysFor(ev);
    let existingIdx = -1;
    for (const k of keys) {
      if (indexByKey.has(k)) {
        existingIdx = indexByKey.get(k);
        break;
      }
    }
    if (existingIdx >= 0) {
      const prev = next[existingIdx];
      next[existingIdx] = {
        ...prev,
        ...ev,
        seq: prev.seq || ev.seq,
        ...(ev.textMode === 'metadata' && typeof prev.content === 'string' && !ev.content ? { content: prev.content } : {}),
        ...(Array.isArray(prev.attachments) && prev.attachments.length && (!Array.isArray(ev.attachments) || !ev.attachments.length)
          ? { attachments: prev.attachments }
          : {}),
      };
      for (const k of keys) indexByKey.set(k, existingIdx);
    } else {
      const idx = next.length;
      next.push(ev);
      for (const k of keys) indexByKey.set(k, idx);
    }
  }
  return next;
}

/**
 * Deduplicate optimistic/local pending inputs strictly by stable requestId or
 * nativeInputId (never by message text), excluding requests already confirmed
 * in server events or held in followUpQueue.
 */
export function reconcilePendingInputs(serverEvents = [], localPending = [], followUpQueue = []) {
  const pending = Array.isArray(localPending) ? localPending : [];
  if (pending.length === 0) return [];
  const confirmedRequests = new Set();
  const confirmedNativeIds = new Set();
  for (const ev of Array.isArray(serverEvents) ? serverEvents : []) {
    if (!ev || typeof ev !== 'object') continue;
    const role = trimText(ev.role || (ev.type === 'user_message' ? 'user' : '')).toLowerCase();
    if (role !== 'user' && ev.type !== 'user_message') continue;
    const reqId = trimText(ev.requestId);
    const nativeId = trimText(ev.nativeInputId || ev.clientId);
    if (reqId) confirmedRequests.add(reqId);
    if (nativeId) confirmedNativeIds.add(nativeId);
  }
  const queuedRequests = new Set();
  for (const item of Array.isArray(followUpQueue) ? followUpQueue : []) {
    const reqId = trimText(item?.requestId);
    if (reqId) queuedRequests.add(reqId);
  }
  return pending.filter((entry) => {
    const reqId = trimText(entry?.requestId || entry?.id);
    const nativeId = trimText(entry?.nativeInputId);
    if (reqId && (confirmedRequests.has(reqId) || queuedRequests.has(reqId))) return false;
    if (nativeId && confirmedNativeIds.has(nativeId)) return false;
    return true;
  });
}

function timelineSortPhase(ev, isUserEvent) {
  if (isUserEvent(ev)) {
    const ds = normalizeDeliveryState(ev?.deliveryState, 'accepted');
    if (ds === 'pending_acceptance' || ds === 'failed' || ds === 'queued') return 2;
    if (positiveSeq(ev?.displaySeq) > 0) return 0;
    return 1;
  }
  if (ev?.beforeAssistantAtSameSeq) return 0.5;
  return 1;
}

export function sortEventsForTimelineProjection(events = [], isUserEvent = (ev) => ev?.role === 'user' || ev?.type === 'user_message') {
  return (Array.isArray(events) ? events : [])
    .map((event, index) => ({ event, index }))
    .filter(({ event }) => event && typeof event === 'object')
    .sort((left, right) => {
      const leftSeq = eventDisplaySeq(left.event) || Number.MAX_SAFE_INTEGER;
      const rightSeq = eventDisplaySeq(right.event) || Number.MAX_SAFE_INTEGER;
      if (leftSeq !== rightSeq) return leftSeq - rightSeq;
      const phaseDiff = timelineSortPhase(left.event, isUserEvent) - timelineSortPhase(right.event, isUserEvent);
      if (phaseDiff !== 0) return phaseDiff;
      return left.index - right.index;
    })
    .map(({ event }) => event);
}

/**
 * Group chronologically projected visible events into run-scoped turn groups.
 * Mid-run user steers sharing the same non-empty runId remain inside the same
 * run group as distinct segments, while pending_acceptance inputs stay below
 * the active response segment until confirmed.
 */
export function groupEventsIntoRunTurns(visibleEvents = [], {
  isSessionWorking = false,
  answeredCards = new Map(),
  visibleUserPrompt = (ev) => (typeof ev?.content === 'string' ? ev.content : ''),
  isUserEvent = (ev) => ev?.role === 'user' || ev?.type === 'user_message',
  isAssistantMessageEvent = (ev) => ev?.type === 'message' && ev?.role === 'assistant',
  isIndependentReply = () => false,
  isPlanEvent = (ev) => ev?.type === 'plan',
  isAsyncMessageEvent = () => false,
  isNoticeEvent = (ev) => ev?.type === 'status' || ev?.role === 'system',
} = {}) {
  const ordered = sortEventsForTimelineProjection(visibleEvents, isUserEvent);
  const rawTurns = [];
  let current = null;

  const ensureTurn = (seedEvent, index) => {
    const runId = trimText(seedEvent?.runId);
    const turn = {
      key: seedEvent?.id || seedEvent?.requestId || (runId ? `run-${runId}-${index}` : `turn-${index}`),
      runId,
      userEvent: null,
      userText: '',
      userRequestId: '',
      userAttachments: [],
      segments: [],
      pendingInputs: [],
      entries: [],
    };
    rawTurns.push(turn);
    current = turn;
    return turn;
  };

  const ensureActiveSegment = (turn) => {
    if (turn.segments.length === 0) {
      turn.segments.push({
        key: `${turn.key}-seg-0`,
        index: 0,
        userEvent: turn.userEvent,
        userText: turn.userText,
        userRequestId: turn.userRequestId,
        userAttachments: turn.userAttachments,
        deliveryState: turn.userEvent ? normalizeDeliveryState(turn.userEvent.deliveryState, 'accepted') : 'accepted',
        segmentId: trimText(turn.userEvent?.segmentId),
        entries: [],
      });
    }
    return turn.segments.at(-1);
  };

  for (let i = 0; i < ordered.length; i += 1) {
    const ev = ordered[i];
    const evRunId = trimText(ev?.runId);

    if (isUserEvent(ev)) {
      const promptText = visibleUserPrompt(ev, answeredCards);
      const attachments = Array.isArray(ev?.attachments) ? ev.attachments : [];
      if (!promptText.trim() && !attachments.length) continue;

      const deliveryState = normalizeDeliveryState(ev?.deliveryState, 'accepted');
      const sameRun = Boolean(current && evRunId && current.runId && evRunId === current.runId);

      if (sameRun && (deliveryState === 'pending_acceptance' || deliveryState === 'failed' || deliveryState === 'queued')) {
        if (deliveryState === 'queued') continue;
        current.pendingInputs.push({
          key: ev.id || ev.requestId || `pending-steer-${i}`,
          event: ev,
          text: promptText,
          requestId: trimText(ev.requestId),
          attachments,
          deliveryState,
          nativeInputId: trimText(ev.nativeInputId),
        });
        continue;
      }

      if (sameRun) {
        const segIdx = current.segments.length;
        const seg = {
          key: ev.id || ev.requestId || `${current.key}-seg-${segIdx}`,
          index: segIdx,
          userEvent: ev,
          userText: promptText,
          userRequestId: trimText(ev.requestId),
          userAttachments: attachments,
          deliveryState,
          segmentId: trimText(ev.segmentId),
          entries: [],
        };
        current.segments.push(seg);
        continue;
      }

      const turn = ensureTurn(ev, i);
      if (deliveryState === 'pending_acceptance' || deliveryState === 'failed') {
        turn.pendingInputs.push({
          key: ev.id || ev.requestId || `pending-${i}`,
          event: ev,
          text: promptText,
          requestId: trimText(ev.requestId),
          attachments,
          deliveryState,
          nativeInputId: trimText(ev.nativeInputId),
        });
      } else {
        turn.userEvent = ev;
        turn.userText = promptText;
        turn.userRequestId = trimText(ev.requestId);
        turn.userAttachments = attachments;
        ensureActiveSegment(turn);
      }
      continue;
    }

    if (!current || (evRunId && current.runId && evRunId !== current.runId)) {
      ensureTurn(ev, i);
    } else if (!current.runId && evRunId) {
      current.runId = evRunId;
    }
    const seg = ensureActiveSegment(current);
    seg.entries.push(ev);
    current.entries.push(ev);
  }

  return rawTurns.map((turn, turnIdx) => {
    const isLastTurn = turnIdx === rawTurns.length - 1;
    const isTurnActive = isLastTurn && isSessionWorking;
    const processEntries = [];
    const outsideEntries = [];

    const segments = turn.segments.map((seg, segIdx) => {
      const segEntries = seg.entries;
      const isLastSegInActiveTurn = isTurnActive && segIdx === turn.segments.length - 1;
      let fallbackIndex = -1;
      if (!isLastSegInActiveTurn && !segEntries.some(isIndependentReply)) {
        for (let j = segEntries.length - 1; j >= 0; j -= 1) {
          if (isAssistantMessageEvent(segEntries[j])) {
            fallbackIndex = j;
            break;
          }
        }
      }
      const segProcess = [];
      const segOutside = [];
      for (const [index, entry] of segEntries.entries()) {
        if (
          isIndependentReply(entry)
          || index === fallbackIndex
          || isPlanEvent(entry)
          || isAsyncMessageEvent(entry)
          || (entry.attachments?.length && isAssistantMessageEvent(entry))
        ) {
          segOutside.push(entry);
          outsideEntries.push(entry);
        } else if (isNoticeEvent(entry)) {
          const noticeText = typeof entry?.content === 'string' ? entry.content : (typeof entry?.text === 'string' ? entry.text : '');
          if (noticeText.trim()) {
            segOutside.push(entry);
            outsideEntries.push(entry);
          }
        } else {
          segProcess.push(entry);
          processEntries.push(entry);
        }
      }
      return {
        ...seg,
        processEntries: segProcess,
        outsideEntries: segOutside,
      };
    });

    return {
      ...turn,
      segments,
      isLastTurn,
      isTurnActive,
      processEntries,
      outsideEntries,
    };
  });
}

/**
 * Shared timeline merge for the assistant surface: native accepted/streaming
 * rows precede still-pending follow-ups matched strictly by id/requestId.
 */
export function projectAssistantTimelineEntries(nativeMessages = [], pendingDeliveries = []) {
  const native = Array.isArray(nativeMessages) ? nativeMessages : [];
  const timeline = [...native];
  const seenIds = new Set();
  for (const item of native) {
    if (item?.role === 'user') {
      const id = trimText(item.id || item.requestId);
      if (id) seenIds.add(id);
    }
  }
  const iterable = pendingDeliveries instanceof Map ? pendingDeliveries.values() : (Array.isArray(pendingDeliveries) ? pendingDeliveries : []);
  for (const entry of iterable) {
    const id = trimText(entry?.id || entry?.requestId);
    if (!id || seenIds.has(id)) continue;
    seenIds.add(id);
    timeline.push({
      role: 'user',
      id,
      text: typeof entry.text === 'string' ? entry.text : '',
      attachments: entry.files || entry.attachments || [],
      local: true,
      deliveryState: normalizeDeliveryState(entry.deliveryState, 'pending_acceptance'),
    });
  }
  return timeline;
}
