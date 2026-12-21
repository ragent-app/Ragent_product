// Background work borrows the foreground OAuth owner through IPC. It must
// never start Codex under the control service identity or copy its credentials.
import { connect } from 'node:net';
import { StringDecoder } from 'node:string_decoder';
import {
  codexAppServerBrokerSocketPath, codexBrokerAccountDigest, codexBrokerPolicyBindingDigest,
  isCodexAppServerBrokerReady,
} from './codex-app-server-broker.mjs';
import {
  buildCodexAppServerInitializeMessage, buildCodexAppServerInitializedNotification,
  buildCodexAppServerThreadMessage, buildCodexAppServerTurnStartMessage, buildCodexAppServerTurnSteerMessage,
  buildCodexAppServerTurnInterruptMessage, readCodexAppServerApprovalRequest,
} from './codex-app-server-protocol.mjs';
import { createCodexAppServerAdapter } from './adapters/codex-app-server.mjs';

const MAX_LINE_BYTES = 2 * 1024 * 1024;
const MAX_OUTPUT_CHARS = 1024 * 1024;

// The general chat adapter also accepts commentary, async questions and
// heterogeneous content. None are an isolated home assistant's answer.
function isHomeAnswerItem(item) {
  return item?.type === 'agentMessage'
    && (!item.phase || item.phase === 'final_answer' || item.phase === 'finalAnswer')
    && item.delivery !== 'async' && !item.questions?.length
    && (!Array.isArray(item.content) || item.content.every(block =>
      typeof block === 'string' || ['text', 'output_text', 'outputText'].includes(block?.type)));
}

export async function runCodexControlPrompt({
  codexHomeDir, prompt, cwd, model = '', effort = '', developerInstructions = '', expectedAccountId = '',
  timeoutMs = 180_000, isolatedConversation = false, providerProfile = '', homeAnswer = null, bindSteer = null, homeMedia,
} = {}) {
  const started = Date.now();
  let socketPath = codexAppServerBrokerSocketPath(codexHomeDir);
  // Prepare the selected account before opening the one prompt connection.
  // Background tasks remain existing-broker only. Never replay an exchange.
  if (isolatedConversation) {
    const { ensureAssistantCodexBroker } = await import('./codex-app-server-client.mjs');
    socketPath = await ensureAssistantCodexBroker({
      providerProfile, codexHomeDir, expectedAccountId, model, timeoutMs: Math.min(20_000, timeoutMs),
    }).catch(() => '');
  }
  if (!socketPath || (!isolatedConversation && !await isCodexAppServerBrokerReady(socketPath, Math.min(1500, timeoutMs)))) {
    throw Object.assign(new Error('Codex background task requires the active managed provider broker'), {
      code: 'CODEX_CONTROL_BROKER_REQUIRED',
    });
  }
  return exchangePrompt({ socket: connect(socketPath), prompt, cwd, model, effort, developerInstructions,
    expectedAccountId, started, timeoutMs, isolatedConversation, homeAnswer: isolatedConversation ? homeAnswer : null, bindSteer, homeMedia });
}

// A static API key uses a one-request, managed app-server. OAuth never takes
// this path and always retains its broker account check above.
export function runIsolatedCodexProcessPrompt(child, options) {
  return exchangePrompt({ ...options, child, started: Date.now(), isolatedConversation: true });
}

function exchangePrompt({ socket, child, prompt, cwd, model, effort, developerInstructions,
  expectedAccountId = '', started, timeoutMs, isolatedConversation, homeAnswer, bindSteer, homeMedia }) {
  return new Promise((resolve, reject) => {
    const input = socket || child.stdin;
    const output = socket || child.stdout;
    const decoder = new StringDecoder('utf8');
    const adapter = createCodexAppServerAdapter();
    let buffer = '';
    let settled = false;
    let threadId = '';
    let turnId = '';
    let turnSent = false;
    let usage = null;
    const expectedAccountDigest = codexBrokerAccountDigest(expectedAccountId);
    let checkingAccount = Boolean(expectedAccountDigest);
    let outputChars = 0;
    let wireBytes = 0;
    let mediaBytes = 0;
    const addImages = (request, media) => {
      if (!isolatedConversation || !homeAnswer || !media?.length) return;
      for (const { type, data } of media) {
        const url = 'data:' + type + ';base64,' + data;
        request.params.input.push({ type: 'image', url });
        // Native userMessage echoes and the final turn can include the
        // submitted data URLs. Do not increase the answer text limit.
        mediaBytes += url.length;
      }
    };
    const parts = [];
    const answerItems = new Map();
    // The broker remaps these connection-local ids. Do not share a queue
    // with another turn, or treat a successful socket write as acceptance.
    const pendingSteers = new Map();
    const clientSteers = new Map();
    let nextSteerId = 100;
    let bound = false;
    const bindActiveTurn = () => {
      if (!isolatedConversation || !homeAnswer || !bindSteer || bound || !threadId || !turnId) return;
      bound = true;
      bindSteer(async (text, clientUserMessageId, media) => {
        if (settled || input.destroyed || !input.writable || typeof text !== 'string' || !text.trim()
            || typeof clientUserMessageId !== 'string' || !clientUserMessageId.trim()
            || clientSteers.has(clientUserMessageId)) return false;
        const id = nextSteerId++;
        const request = buildCodexAppServerTurnSteerMessage({ id, threadId, turnId, text, clientUserMessageId });
        addImages(request, media);
        return new Promise(done => {
          const entry = { id, text, clientUserMessageId, done };
          pendingSteers.set(id, entry);
          clientSteers.set(clientUserMessageId, entry);
          try { input.write(`${JSON.stringify(request)}\n`); }
          catch {
            pendingSteers.delete(id);
            clientSteers.delete(clientUserMessageId);
            done(false);
          }
        });
      });
    };
    // Only a native item can position input relative to streamed output.
    // Codex echoes turn/steer's clientUserMessageId as userMessage.clientId.
    // Never copy the item's content: the initial prompt contains private
    // context and is intentionally not registered as a follow-up.
    const observeItem = (item, terminal = false) => {
      if (!item?.id) return;
      if (item.type === 'userMessage') {
        const entry = clientSteers.get(item.clientId);
        if (!entry) return;
        if (pendingSteers.delete(entry.id)) entry.done(true);
        return homeAnswer.user(entry.clientUserMessageId, entry.text, terminal);
      }
      if (item.type !== 'agentMessage') return;
      const visible = answerItems.get(item.id) !== false && isHomeAnswerItem(item);
      answerItems.set(item.id, visible);
      if (visible) return homeAnswer.start(item.id);
    };
    const write = (message) => {
      if (!input.destroyed && input.writable) input.write(`${JSON.stringify(message)}\n`);
    };
    const finish = (error) => {
      if (settled) return;
      settled = true;
      if (bound) bindSteer(null);
      for (const entry of pendingSteers.values()) entry.done(false);
      pendingSteers.clear();
      if (isolatedConversation && error) {
        // Only fixed local failure categories. Never log RPC payloads,
        // account identifiers, prompts, or the provider's error text.
        const stage = checkingAccount ? 'account' : !threadId ? 'startup'
          : !turnSent ? 'isolation' : !turnId ? 'turn-start' : 'inference';
        console.warn('[home-assistant] Codex request failed at %s', stage);
      }
      clearTimeout(timer);
      // Interrupt only this fresh thread's turn. Never terminate the shared
      // process, retry a prompt, or cancel another caller's work.
      if (error && threadId && turnId) {
        write(buildCodexAppServerTurnInterruptMessage({ id: 9, threadId, turnId }));
      }
      // Our IPC connection ends here, but the shared upstream stays alive.
      // Release just this fresh thread, even if it refused isolation.
      if (isolatedConversation && threadId) {
        write({ id: 10, method: 'thread/unsubscribe', params: { threadId } });
      }
      input.end();
      if (socket) {
        const closeTimer = setTimeout(() => socket.destroy(), 250);
        closeTimer.unref?.();
        socket.once('close', () => clearTimeout(closeTimer));
      }
      if (error) reject(error);
      else resolve({ text: homeAnswer ? homeAnswer.finalText() : parts.join('\n').trim(), usage });
    };
    const timer = setTimeout(() => finish(new Error('Codex background task timed out')),
      Math.max(1, timeoutMs - (Date.now() - started)));
    timer.unref?.();
    output.on('error', () => finish(new Error('Codex background connection failed')));
    output.on('end', () => finish(new Error('Codex background connection closed before completion')));
    output.on('close', () => finish(new Error('Codex background connection disconnected')));
    if (child) {
      child.stderr.resume();
      child.on('error', () => finish(new Error('Codex background process failed')));
      input.on('error', () => finish(new Error('Codex background process input failed')));
    }
    const initialize = () => write(checkingAccount
      ? { type:'ragent-codex-broker-ping', expectedAccountDigest }
      : buildCodexAppServerInitializeMessage());
    const consume = (message, line) => {
      if (settled) return;
      if (checkingAccount) {
        if (message?.type !== 'ragent-codex-broker-pong' || message.ready !== true || message.accountMatches !== true
            || (isolatedConversation && message.policyDigest !== codexBrokerPolicyBindingDigest())) {
          return finish(Object.assign(new Error('The shared Codex broker could not verify the selected account'), { code:'CODEX_CONTROL_ACCOUNT_UNVERIFIED' }));
        }
        checkingAccount = false;
        write(buildCodexAppServerInitializeMessage());
        return;
      }
      // Requests have a private id namespace per connection, remapped by broker.
      if (message.id === 0 && !message.method) {
        if (message.error) return finish(new Error('Codex background initialize failed'));
        write(buildCodexAppServerInitializedNotification());
        const thread = buildCodexAppServerThreadMessage({
          cwd, model, developerInstructions, permissionMode: 'never-read-only',
        });
        if (isolatedConversation) {
          Object.assign(thread.params, {
            ephemeral: true, environments: [], isolatedDynamicTools: true, dynamicTools: [],
            baseInstructions: 'Answer in plain language using only the conversation supplied by the user.',
          });
        }
        write(thread);
        return;
      }
      if (message.id === 1 && !message.method) {
        if (isolatedConversation && Number.isInteger(message.error?.code)) {
          console.warn('[home-assistant] Codex thread/start RPC code %d', message.error.code);
        }
        if (message.error || !message.result?.thread?.id) return finish(new Error('Codex background thread could not start'));
        threadId = String(message.result.thread.id);
        // Older servers can silently ignore isolation. Never send a user
        // message or prior turns until this exact thread confirms the policy.
        if (isolatedConversation && (message.result.isolatedDynamicTools !== true || message.result.thread.ephemeral !== true)) {
          return finish(Object.assign(new Error('The selected Codex cannot isolate assistant conversations'), {
            code: 'ASSISTANT_RUNTIME_UNAVAILABLE',
            reasonCode: 'ISOLATED_THREAD_UNSUPPORTED',
          }));
        }
        turnSent = true;
        const turn = buildCodexAppServerTurnStartMessage({
          threadId, text: prompt, cwd: isolatedConversation ? undefined : cwd,
          model, reasoningEffort: effort, permissionMode: 'never-read-only',
        });
        // Even a cwd-only override reintroduces the default local environment
        // on 0.179. Keep the thread's explicitly empty environment list.
        if (isolatedConversation) turn.params.environments = [];
        addImages(turn, homeMedia);
        write(turn);
        return;
      }
      if (message.id === 2 && !message.method) {
        if (isolatedConversation && Number.isInteger(message.error?.code)) {
          console.warn('[home-assistant] Codex turn/start RPC code %d', message.error.code);
        }
        if (message.error) return finish(new Error('Codex background turn could not start'));
        turnId ||= String(message.result?.turn?.id || '');
        bindActiveTurn();
        return;
      }
      if (!message.method && pendingSteers.has(message.id)) {
        const entry = pendingSteers.get(message.id);
        const result = message.result;
        // A successful RPC only queues input. Wait for userMessage on this
        // exact thread and turn, including a terminal turn.items replay.
        if (message.error || result?.accepted === false || result?.turnId !== turnId) {
          pendingSteers.delete(message.id);
          clientSteers.delete(entry.clientUserMessageId);
          entry.done(false);
        }
        return;
      }
      const params = message.params || {};
      const eventThread = params.threadId || params.turn?.threadId || params.item?.threadId || '';
      // Ignore delegated threads, global notifications and pre-start frames.
      if (!turnSent || eventThread !== threadId) return;
      const eventTurn = params.turnId || params.turn?.id || '';
      if (turnId && eventTurn && eventTurn !== turnId) return;
      if (message.method === 'turn/started') {
        turnId ||= String(eventTurn);
        bindActiveTurn();
      }
      if (readCodexAppServerApprovalRequest(message)) return finish(new Error('Codex background task requires interactive approval'));
      if (message.method === 'error' && params.willRetry !== true) {
        return finish(new Error('Codex background provider failed'));
      }
      // Bind deltas to a recognized answer item on this exact turn. When
      // item/started is absent the adapter can still reconstruct its text at
      // completion, once its type, phase and delivery are known.
      if (homeAnswer && !message.ragent_intermediate && turnId && eventTurn === turnId) {
        if (message.method === 'item/started' || message.method === 'item/completed') {
          observeItem(params.item);
        } else if (message.method === 'turn/completed' && params.turn?.status === 'completed'
            && Array.isArray(params.turn.items)) {
          homeAnswer.reconcile(params.turn.items.map(item => observeItem(item, true)).filter(Boolean));
        }
      }
      for (const event of adapter.parseLine(line)) {
        if (homeAnswer && event.role === 'assistant') {
          if (!turnId || eventTurn !== turnId) continue;
          if (event.type === 'text_delta' && message.method === 'item/agentMessage/delta'
              && answerItems.get(event.providerItemId) === true) {
            homeAnswer.delta(event.providerItemId, event.text);
            continue;
          }
          if (event.type !== 'message' || event.providerLifecycle !== 'completed'
              || event.delivery === 'async' || event.asyncQuestions || event.messagePhase === 'commentary') continue;
          const item = message.method === 'item/completed' ? params.item
            : params.turn?.items?.find(candidate => candidate?.id === event.providerMessageId);
          if (!isHomeAnswerItem(item) || answerItems.get(event.providerMessageId) === false) continue;
        }
        if (event.type === 'message' && event.role === 'assistant') {
          const content = typeof event.content === 'string' ? event.content : '';
          outputChars += content.length;
          if (outputChars > MAX_OUTPUT_CHARS) return finish(new Error('Codex background output exceeded limit'));
          if (homeAnswer) homeAnswer.snapshot(event.providerMessageId, content);
          else parts.push(content);
        } else if (event.type === 'usage') usage = event;
      }
      if (message.method === 'turn/completed') {
        const status = params.turn?.status;
        finish(status === 'completed' ? null : new Error('Codex background turn did not complete'));
      }
    };
    output.on('data', (chunk) => {
      if (settled) return;
      wireBytes += chunk.length;
      if (wireBytes > 8 * MAX_OUTPUT_CHARS + 4 * mediaBytes) return finish(new Error('Codex background stream exceeded limit'));
      buffer += decoder.write(chunk);
      let newline;
      while (!settled && (newline = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        if (Buffer.byteLength(line) > MAX_LINE_BYTES + mediaBytes) return finish(new Error('Codex background frame exceeded limit'));
        try { consume(JSON.parse(line), line); }
        catch { return finish(new Error('Codex background protocol failed')); }
      }
      if (Buffer.byteLength(buffer) > MAX_LINE_BYTES + mediaBytes) finish(new Error('Codex background frame exceeded limit'));
    });
    if (socket) socket.once('connect', initialize);
    else initialize();
  });
}
