// Shared server-side timeline ordering, input-confirmation tracking, and
// response-segment projection across normal chat runs and assistant sessions.

export const INPUT_DELIVERY_STATES = Object.freeze([
  'queued',
  'pending_acceptance',
  'accepted',
  'failed',
  'unknown',
]);

function trimText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function positiveSeq(value) {
  return Number.isInteger(value) && value > 0 ? value : 0;
}

function eventSeq(event) {
  return positiveSeq(event?.endSeq) || positiveSeq(event?.seq) || positiveSeq(event?.firstSeq) || positiveSeq(event?.startSeq);
}

const TERMINAL_RUN_STATUS_TEXTS = new Set([
  'completed',
  'done',
  'cancelled',
  'canceled',
  'interrupted',
  'failed',
]);

function isTerminalRunStatusEvent(event) {
  if (event?.type !== 'status') return false;
  const runState = trimText(event?.runState).toLowerCase();
  if (TERMINAL_RUN_STATUS_TEXTS.has(runState)) return true;
  const content = trimText(event?.content).toLowerCase();
  return TERMINAL_RUN_STATUS_TEXTS.has(content) || content.startsWith('error:');
}

export function normalizeDeliveryState(value, fallback = 'unknown') {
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

export function normalizeInputConfirmation(event) {
  if (!event || typeof event !== 'object') return null;
  const type = trimText(event.type);
  if (type !== 'input_confirmation' && type !== 'ragent.input_delivery') return null;
  const rawDeliveryState = trimText(event.deliveryState || event.state).toLowerCase();
  const nativeInputId = trimText(event.nativeInputId || event.nativeId || event.uuid || event.providerItemId);
  const nativeInputIds = Array.isArray(event.nativeInputIds)
    ? event.nativeInputIds.map(trimText).filter(Boolean)
    : (nativeInputId ? [nativeInputId] : []);
  return {
    runId: trimText(event.runId),
    steerId: trimText(event.steerId),
    requestId: trimText(event.requestId || event.clientId || event.clientUserMessageId),
    nativeInputId,
    nativeInputIds,
    rawDeliveryState,
    deliveryState: normalizeDeliveryState(rawDeliveryState, 'unknown'),
    confirmationSource: trimText(event.confirmationSource || event.source),
    providerMessageId: trimText(event.providerMessageId),
    reason: trimText(event.reason || event.failureReason || event.undeliveredReason),
    seq: eventSeq(event),
  };
}

function getSteerEntriesByRun(runSteerStates, defaultRunId = '') {
  const byRun = new Map();
  const addEntry = (runId, entry) => {
    if (!entry || typeof entry !== 'object') return;
    const resolvedRunId = trimText(entry.runId || runId || defaultRunId);
    if (!resolvedRunId) return;
    if (!byRun.has(resolvedRunId)) byRun.set(resolvedRunId, []);
    byRun.get(resolvedRunId).push(entry);
  };
  if (Array.isArray(runSteerStates)) {
    for (const entry of runSteerStates) addEntry(defaultRunId, entry);
  } else if (runSteerStates instanceof Map) {
    for (const [runId, entries] of runSteerStates.entries()) {
      for (const entry of Array.isArray(entries) ? entries : []) addEntry(runId, entry);
    }
  } else if (runSteerStates && typeof runSteerStates === 'object') {
    for (const [runId, entries] of Object.entries(runSteerStates)) {
      for (const entry of Array.isArray(entries) ? entries : []) addEntry(runId, entry);
    }
  }
  return byRun;
}

export function isMidRunSteerUserEvent(event, confirmationIndex = null) {
  if (!(event?.type === 'message' && event?.role === 'user')) return false;
  const source = trimText(event.source);
  if (source === 'codex-app-server-steer' || source === 'claude-bidi-steer') return true;
  if (trimText(event.steerId)) return true;
  if (trimText(event.deliveryState)) return true;
  if (confirmationIndex && lookupConfirmationRecord(confirmationIndex, event)) return true;
  return false;
}

export function lookupConfirmationRecord(confirmationIndex, event) {
  if (!confirmationIndex || !event) return null;
  const runId = trimText(event.runId);
  const runBucket = runId ? confirmationIndex.byRunId.get(runId) : null;
  if (!runBucket) return null;
  const reqId = trimText(event.requestId);
  if (reqId && runBucket.byRequestId.has(reqId)) return runBucket.byRequestId.get(reqId);
  const steerId = trimText(event.steerId);
  if (steerId && runBucket.bySteerId.has(steerId)) return runBucket.bySteerId.get(steerId);
  const nativeId = trimText(event.nativeInputId);
  if (nativeId && runBucket.byNativeId.has(nativeId)) return runBucket.byNativeId.get(nativeId);
  return null;
}

export function buildRunInputConfirmationIndex(events = [], {
  runSteerStates = null,
  followUpQueue = [],
  activeRunId = '',
  sessionRunning = null,
} = {}) {
  const normalizedActiveRunId = trimText(activeRunId);
  const followUpRequestIds = new Set();
  for (const item of Array.isArray(followUpQueue) ? followUpQueue : []) {
    const reqId = trimText(item?.requestId);
    if (reqId) followUpRequestIds.add(reqId);
  }

  const byRunId = new Map();
  const seenRunOrder = [];
  const terminalRuns = new Set();

  const ensureRunBucket = (runId) => {
    const key = trimText(runId);
    if (!key) return null;
    if (!byRunId.has(key)) {
      seenRunOrder.push(key);
      byRunId.set(key, {
        runId: key,
        receiptCounter: 0,
        nativeOrderCounter: 0,
        byRequestId: new Map(),
        bySteerId: new Map(),
        byNativeId: new Map(),
        records: [],
        seenAssistantMessageIds: new Set(),
        hasExplicitNativeIdEcho: false,
      });
    }
    return byRunId.get(key);
  };

  const ensureRecord = (runBucket, { requestId = '', steerId = '', nativeInputId = '' } = {}) => {
    const req = trimText(requestId);
    const sid = trimText(steerId);
    const nid = trimText(nativeInputId);
    let record = (req && runBucket.byRequestId.get(req))
      || (sid && runBucket.bySteerId.get(sid))
      || (nid && runBucket.byNativeId.get(nid))
      || null;
    if (!record) {
      runBucket.receiptCounter += 1;
      record = {
        runId: runBucket.runId,
        requestId: req,
        steerId: sid,
        nativeInputId: nid,
        deliveryState: 'unknown',
        rawState: '',
        confirmationSource: '',
        acceptedAtSeq: 0,
        rpcAcceptedSeq: 0,
        replayedAtSeq: 0,
        userSeq: 0,
        receiptOrder: runBucket.receiptCounter,
        nativeOrder: 0,
        failureReason: '',
        requeuedToFollowUp: false,
        hasConfirmationEvent: false,
        seenAssistantIdsAtRpcAccept: null,
      };
      runBucket.records.push(record);
    }
    if (req && !record.requestId) record.requestId = req;
    if (sid && !record.steerId) record.steerId = sid;
    if (nid && !record.nativeInputId) record.nativeInputId = nid;
    if (record.requestId) runBucket.byRequestId.set(record.requestId, record);
    if (record.steerId) runBucket.bySteerId.set(record.steerId, record);
    if (record.nativeInputId) runBucket.byNativeId.set(record.nativeInputId, record);
    return record;
  };

  const steerEntriesByRun = getSteerEntriesByRun(runSteerStates, normalizedActiveRunId);
  for (const [runId, entries] of steerEntriesByRun.entries()) {
    const bucket = ensureRunBucket(runId);
    if (!bucket) continue;
    for (const entry of entries) {
      const reqId = trimText(entry.requestId);
      const steerId = trimText(entry.id || entry.steerId);
      const nativeId = trimText(entry.nativeInputId || entry.uuid);
      if (!reqId && !steerId && !nativeId) continue;
      const record = ensureRecord(bucket, { requestId: reqId, steerId, nativeInputId: nativeId });
      const rawEntryState = trimText(entry.deliveryState || entry.state).toLowerCase();
      if (entry.requeuedAt || (rawEntryState !== 'sent' && rawEntryState !== 'accepted' && reqId && followUpRequestIds.has(reqId))) {
        record.requeuedToFollowUp = true;
        record.deliveryState = 'queued';
        continue;
      }
      if (rawEntryState === 'undelivered' || rawEntryState === 'failed' || rawEntryState === 'rejected') {
        record.deliveryState = 'failed';
        record.failureReason = trimText(entry.undeliveredReason || entry.reason);
      } else if (rawEntryState === 'pending' || rawEntryState === 'dispatched' || rawEntryState === 'pending_acceptance') {
        if (record.deliveryState !== 'accepted') record.deliveryState = 'pending_acceptance';
      } else if (rawEntryState === 'sent' || rawEntryState === 'accepted' || rawEntryState === 'confirmed') {
        if (entry.nativeConfirmed === true || trimText(entry.confirmationSource) === 'claude_bidi_stdin') {
          record.deliveryState = 'accepted';
          if (!record.confirmationSource) record.confirmationSource = trimText(entry.confirmationSource) || 'steer_queue';
        } else {
          // Track RPC sent/rpc_accepted without splitting old active stream until
          // native item confirmation or new assistant generation / run completion.
          record.rawState = 'rpc_accepted';
          if (record.deliveryState === 'unknown') record.deliveryState = 'pending_acceptance';
        }
      }
    }
  }

  const orderedEvents = (Array.isArray(events) ? events : [])
    .filter((event) => event && typeof event === 'object')
    .slice()
    .sort((left, right) => eventSeq(left) - eventSeq(right));

  const latestSeenRunId = (() => {
    for (let i = orderedEvents.length - 1; i >= 0; i -= 1) {
      const rid = trimText(orderedEvents[i]?.runId);
      if (rid) return rid;
    }
    return seenRunOrder.at(-1) || '';
  })();

  const promoteRecordAccepted = (bucket, record, { seq = 0, source = '' } = {}) => {
    if (!record || record.requeuedToFollowUp) return;
    const isRefiningFromRpc = record.deliveryState === 'accepted'
      && record.confirmationSource === 'codex_turn_steer_rpc'
      && source === 'codex_user_message';
    if (record.deliveryState !== 'accepted') {
      bucket.nativeOrderCounter += 1;
      record.nativeOrder = bucket.nativeOrderCounter;
      record.deliveryState = 'accepted';
    }
    if (seq > 0 && (!record.acceptedAtSeq || isRefiningFromRpc)) {
      record.acceptedAtSeq = seq;
    }
    if (source && (!record.confirmationSource || isRefiningFromRpc)) {
      record.confirmationSource = source;
    }
  };

  for (const event of orderedEvents) {
    const runId = trimText(event.runId);
    if (!runId) continue;
    const bucket = ensureRunBucket(runId);
    const seq = eventSeq(event);

    if (isTerminalRunStatusEvent(event)) {
      terminalRuns.add(runId);
      const isError = trimText(event.content).toLowerCase().startsWith('error:')
        || ['failed', 'cancelled', 'canceled', 'interrupted'].includes(trimText(event.runState || event.content).toLowerCase());
      if (!isError) {
        // Non-error turn completion promotes Claude replay-only or Codex RPC-accepted
        // steers that did not emit a separate user_message_uuid/userMessage item.
        for (const record of bucket.records) {
          if (record.requeuedToFollowUp || record.deliveryState === 'accepted' || record.deliveryState === 'failed') continue;
          if (record.replayedAtSeq > 0) {
            promoteRecordAccepted(bucket, record, {
              seq: record.replayedAtSeq,
              source: 'claude_replay_generation_boundary',
            });
          } else if (record.rawState === 'rpc_accepted' || record.rpcAcceptedSeq > 0) {
            promoteRecordAccepted(bucket, record, {
              seq: record.rpcAcceptedSeq || record.userSeq,
              source: record.confirmationSource || 'codex_turn_steer_rpc',
            });
          }
        }
      }
      continue;
    }

    if (event.type === 'message' && event.role === 'user') {
      const explicitState = trimText(event.deliveryState);
      const isSteer = event.source === 'codex-app-server-steer'
        || event.source === 'claude-bidi-steer'
        || Boolean(trimText(event.steerId))
        || Boolean(explicitState)
        || (trimText(event.requestId) && bucket.byRequestId.has(trimText(event.requestId)));
      if (!isSteer) continue;
      const record = ensureRecord(bucket, {
        requestId: event.requestId,
        steerId: event.steerId,
        nativeInputId: event.nativeInputId,
      });
      if (!record.userSeq && seq > 0) record.userSeq = seq;
      if (record.requestId && followUpRequestIds.has(record.requestId) && record.deliveryState !== 'accepted') {
        record.requeuedToFollowUp = true;
        record.deliveryState = 'queued';
      } else if (explicitState && record.deliveryState === 'unknown') {
        const normalized = normalizeDeliveryState(explicitState, 'unknown');
        record.deliveryState = normalized;
        if (normalized === 'accepted' && !record.acceptedAtSeq && seq > 0) {
          record.acceptedAtSeq = seq;
          bucket.nativeOrderCounter += 1;
          record.nativeOrder = bucket.nativeOrderCounter;
        }
      } else if (record.deliveryState === 'unknown') {
        // Defer legacy fallback vs pending_acceptance until end of pass
        record.rawState ||= 'unmarked_steer_user_event';
      }
      continue;
    }

    if (event.type === 'input_confirmation') {
      const conf = normalizeInputConfirmation(event);
      if (!conf) continue;
      const targets = [];
      if (conf.requestId || conf.steerId || conf.nativeInputId) {
        const existing = (conf.requestId && bucket.byRequestId.get(conf.requestId))
          || (conf.steerId && bucket.bySteerId.get(conf.steerId))
          || (conf.nativeInputId && bucket.byNativeId.get(conf.nativeInputId));
        if (existing) {
          if (conf.nativeInputId && !existing.nativeInputId) {
            existing.nativeInputId = conf.nativeInputId;
            bucket.byNativeId.set(conf.nativeInputId, existing);
          }
          if (conf.requestId && !existing.requestId) {
            existing.requestId = conf.requestId;
            bucket.byRequestId.set(conf.requestId, existing);
          }
          targets.push(existing);
        } else if (conf.requestId || conf.steerId) {
          targets.push(ensureRecord(bucket, {
            requestId: conf.requestId,
            steerId: conf.steerId,
            nativeInputId: conf.nativeInputId,
          }));
        }
      }
      for (const nid of conf.nativeInputIds) {
        const rec = bucket.byNativeId.get(nid) || bucket.byRequestId.get(nid) || null;
        if (rec && !targets.includes(rec)) targets.push(rec);
      }

      if (conf.rawDeliveryState === 'replayed') {
        for (const rec of targets) {
          rec.hasConfirmationEvent = true;
          if (!rec.replayedAtSeq && seq > 0) rec.replayedAtSeq = seq;
          if (rec.deliveryState === 'unknown') rec.deliveryState = 'pending_acceptance';
        }
        continue;
      }

      if (conf.rawDeliveryState === 'rpc_accepted') {
        for (const rec of targets) {
          rec.hasConfirmationEvent = true;
          rec.rawState = 'rpc_accepted';
          if (!rec.rpcAcceptedSeq && seq > 0) rec.rpcAcceptedSeq = seq;
          if (!rec.seenAssistantIdsAtRpcAccept) {
            rec.seenAssistantIdsAtRpcAccept = new Set(bucket.seenAssistantMessageIds);
          }
          if (rec.deliveryState === 'unknown') rec.deliveryState = 'pending_acceptance';
        }
        continue;
      }

      if (conf.deliveryState === 'pending_acceptance') {
        for (const rec of targets) {
          rec.hasConfirmationEvent = true;
          if (rec.deliveryState === 'unknown' || rec.deliveryState === 'queued') {
            rec.deliveryState = 'pending_acceptance';
          }
        }
        continue;
      }

      if (conf.deliveryState === 'accepted') {
        if (conf.confirmationSource === 'claude_user_message_uuid' || conf.confirmationSource === 'codex_user_message') {
          bucket.hasExplicitNativeIdEcho = true;
        }
        for (const rec of targets) {
          rec.hasConfirmationEvent = true;
          promoteRecordAccepted(bucket, rec, {
            seq,
            source: conf.confirmationSource || 'input_confirmation',
          });
        }
        continue;
      }

      if (conf.deliveryState === 'failed') {
        for (const rec of targets) {
          rec.hasConfirmationEvent = true;
          if (rec.deliveryState !== 'accepted') {
            rec.deliveryState = 'failed';
            if (conf.reason) rec.failureReason = conf.reason;
          }
        }
      }
      continue;
    }

    if (event.type === 'message' && event.role === 'assistant') {
      const msgKey = trimText(event.providerMessageId || event.providerItemId || event.canonicalMessageId);
      const isNewGeneration = Boolean(msgKey && !bucket.seenAssistantMessageIds.has(msgKey));
      if (msgKey) bucket.seenAssistantMessageIds.add(msgKey);

      if (isNewGeneration) {
        for (const rec of bucket.records) {
          if (rec.requeuedToFollowUp || rec.deliveryState === 'accepted' || rec.deliveryState === 'failed') continue;
          // Legacy Claude CLI without user_message_uuid echo: only promote
          // replay-only steers when a NEW assistant generation begins.
          if (!bucket.hasExplicitNativeIdEcho && rec.replayedAtSeq > 0 && seq >= rec.replayedAtSeq) {
            promoteRecordAccepted(bucket, rec, {
              seq: rec.replayedAtSeq,
              source: 'claude_replay_generation_boundary',
            });
            continue;
          }
          // Codex app-server fallback when RPC succeeded without item/started userMessage:
          // promote when a brand new assistant generation starts after rpcAcceptedSeq.
          if (
            (rec.rawState === 'rpc_accepted' || rec.rpcAcceptedSeq > 0)
            && seq > rec.rpcAcceptedSeq
            && (!rec.seenAssistantIdsAtRpcAccept || !rec.seenAssistantIdsAtRpcAccept.has(msgKey))
          ) {
            promoteRecordAccepted(bucket, rec, {
              seq,
              source: 'codex_rpc_generation_boundary',
            });
          }
        }
      }
    }
  }

  // Finalize any unresolved steer records based on whether their run is active or historical.
  for (const bucket of byRunId.values()) {
    const runIsActive = !terminalRuns.has(bucket.runId) && (
      normalizedActiveRunId
        ? (bucket.runId === normalizedActiveRunId && sessionRunning !== false)
        : (sessionRunning === true && bucket.runId === latestSeenRunId)
    );
    for (const rec of bucket.records) {
      if (rec.requestId && followUpRequestIds.has(rec.requestId) && rec.deliveryState !== 'accepted') {
        rec.requeuedToFollowUp = true;
        rec.deliveryState = 'queued';
        continue;
      }
      if (rec.deliveryState === 'unknown') {
        if (rec.rawState === 'unmarked_steer_user_event' && !runIsActive && !rec.hasConfirmationEvent) {
          // Legacy history without native confirmation metadata preserves original order.
          rec.deliveryState = 'accepted';
          rec.confirmationSource = 'legacy_history';
          rec.acceptedAtSeq = rec.userSeq;
        } else {
          rec.deliveryState = runIsActive ? 'pending_acceptance' : 'failed';
        }
      } else if (!runIsActive && rec.deliveryState === 'pending_acceptance') {
        if (rec.rawState === 'rpc_accepted') {
          promoteRecordAccepted(bucket, rec, {
            seq: rec.rpcAcceptedSeq || rec.userSeq,
            source: 'codex_turn_steer_rpc',
          });
        } else {
          rec.deliveryState = 'failed';
        }
      }
    }
  }

  return { byRunId };
}

export function projectOrderedTimelineEntries(events = [], {
  confirmationIndex = null,
  activeRunId = '',
  sessionRunning = null,
  runSteerStates = null,
  followUpQueue = [],
} = {}) {
  const source = Array.isArray(events)
    ? events.filter((event) => event && typeof event === 'object')
    : [];
  if (source.length === 0) return [];

  const resolvedIndex = confirmationIndex || buildRunInputConfirmationIndex(source, {
    runSteerStates,
    followUpQueue,
    activeRunId,
    sessionRunning,
  });

  // Track the highest confirmed/non-pending sequence per run so any
  // pending_acceptance steer stays placed cleanly below active generation.
  const maxAnchorSeqByRun = new Map();
  let globalMaxSeq = 0;
  for (const event of source) {
    if (event.type === 'input_confirmation') continue;
    const seq = eventSeq(event);
    if (seq > globalMaxSeq) globalMaxSeq = seq;
    const runId = trimText(event.runId);
    if (!runId) continue;
    const rec = event.type === 'message' && event.role === 'user'
      ? lookupConfirmationRecord(resolvedIndex, event)
      : null;
    if (rec && (rec.deliveryState === 'pending_acceptance' || rec.requeuedToFollowUp)) continue;
    const prev = maxAnchorSeqByRun.get(runId) || 0;
    if (seq > prev) maxAnchorSeqByRun.set(runId, seq);
  }

  const decorated = [];
  for (let origIdx = 0; origIdx < source.length; origIdx += 1) {
    const event = source[origIdx];
    if (event.type === 'input_confirmation') continue;
    const runId = trimText(event.runId);
    const origSeq = eventSeq(event);
    const isUser = event.type === 'message' && event.role === 'user';
    const rec = isUser ? lookupConfirmationRecord(resolvedIndex, event) : null;

    if (rec && rec.requeuedToFollowUp) {
      // Moved back to followUpQueue on turn end — omit duplicate inline bubble.
      continue;
    }

    if (rec) {
      const state = rec.deliveryState;
      let effectiveSeq = origSeq || maxAnchorSeqByRun.get(runId) || globalMaxSeq;
      let phase = 1;
      let tieOrder = rec.receiptOrder || 0;
      if (state === 'pending_acceptance' || state === 'failed') {
        effectiveSeq = maxAnchorSeqByRun.get(runId) || origSeq || globalMaxSeq;
        phase = 2;
        tieOrder = rec.receiptOrder || 0;
      } else if (state === 'accepted') {
        if (rec.confirmationSource === 'legacy_history') {
          effectiveSeq = origSeq;
          phase = 1;
        } else if (rec.acceptedAtSeq > 0) {
          effectiveSeq = rec.acceptedAtSeq;
          phase = 0;
          tieOrder = rec.nativeOrder > 0 ? rec.nativeOrder : (100_000 + (rec.receiptOrder || 0));
        }
      }
      decorated.push({
        event: {
          ...event,
          deliveryState: state,
          ...(rec.nativeInputId ? { nativeInputId: rec.nativeInputId } : {}),
          ...(rec.confirmationSource ? { confirmationSource: rec.confirmationSource } : {}),
          ...(effectiveSeq > 0 && effectiveSeq !== origSeq ? { displaySeq: effectiveSeq } : {}),
          ...(state === 'accepted' && rec.acceptedAtSeq > origSeq ? { lastEventSeq: rec.acceptedAtSeq } : {}),
        },
        runId,
        origIdx,
        origSeq,
        effectiveSeq,
        phase,
        tieOrder,
        isUserSteer: true,
        deliveryState: state,
      });
      continue;
    }

    decorated.push({
      event,
      runId,
      origIdx,
      origSeq,
      effectiveSeq: positiveSeq(event.displaySeq) || origSeq || (globalMaxSeq + origIdx + 1),
      phase: event.beforeAssistantAtSameSeq ? 0.5 : 1,
      tieOrder: 0,
      isUserSteer: false,
      deliveryState: isUser ? 'accepted' : '',
    });
  }

  decorated.sort((a, b) => {
    if (a.effectiveSeq !== b.effectiveSeq) return a.effectiveSeq - b.effectiveSeq;
    if (a.phase !== b.phase) return a.phase - b.phase;
    if (a.tieOrder !== b.tieOrder) return a.tieOrder - b.tieOrder;
    return a.origIdx - b.origIdx;
  });

  const segmentIndexByRun = new Map();
  const segmentStartedByRun = new Set();
  return decorated.map((entry) => {
    const { event, runId, deliveryState } = entry;
    if (!runId) return event;
    if (event.type === 'message' && event.role === 'user') {
      if (deliveryState === 'pending_acceptance' || deliveryState === 'failed' || deliveryState === 'queued') {
        return {
          ...event,
          segmentId: `seg:${runId}:pending`,
        };
      }
      let segIdx = 0;
      if (segmentStartedByRun.has(runId)) {
        segIdx = (segmentIndexByRun.get(runId) ?? 0) + 1;
      } else {
        segmentStartedByRun.add(runId);
      }
      segmentIndexByRun.set(runId, segIdx);
      return {
        ...event,
        segmentId: `seg:${runId}:${segIdx}`,
        ...(deliveryState ? { deliveryState } : {}),
      };
    }
    const segIdx = segmentIndexByRun.get(runId) ?? 0;
    if (!segmentStartedByRun.has(runId)) {
      segmentStartedByRun.add(runId);
      segmentIndexByRun.set(runId, segIdx);
    }
    return {
      ...event,
      segmentId: `seg:${runId}:${segIdx}`,
    };
  });
}
