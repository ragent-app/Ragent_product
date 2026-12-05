// Account-level permission mode lives in Settings on every client surface.
(function attachAccountPolicySettings(root) {
  "use strict";

  const values = ["full-auto", "approval", "conservative-auto"];
  const elements = {
    section: root.document?.getElementById("accountPolicySettingsSection"),
    open: root.document?.getElementById("accountPolicyOpenBtn"),
    entryTitle: root.document?.getElementById("accountPolicyEntryTitle"),
    entryNote: root.document?.getElementById("accountPolicyEntryNote"),
    entryValue: root.document?.getElementById("accountPolicyEntryValue"),
    groupTitle: root.document?.getElementById("settingsAccountPolicyTitle"),
    pageTitle: root.document?.getElementById("accountPolicyPageTitle"),
    panel: root.document?.getElementById("accountPolicyPanel"),
    options: root.document?.getElementById("accountPolicyOptions"),
    scope: root.document?.getElementById("accountPolicyScopeNote"),
    applySessionWrap: root.document?.getElementById("accountPolicyApplySessionWrap"),
    applySessionBtn: root.document?.getElementById("accountPolicyApplySessionBtn"),
    status: root.document?.getElementById("accountPolicyStatus"),
    mcpRulesSection: root.document?.getElementById("accountPolicyMcpRulesSection"),
    mcpRulesTitle: root.document?.getElementById("accountPolicyMcpRulesTitle"),
    mcpRulesList: root.document?.getElementById("accountPolicyMcpRulesList"),
    mcpRulesNote: root.document?.getElementById("accountPolicyMcpRulesNote"),
  };

  const state = { value: null, pending: false, mcpRules: [], mcpRulesLoaded: false, revokingRuleId: "" };

  function policyToRiskMode(value) {
    if (value === "approval") return "recommended";
    if (value === "conservative-auto") return "conservative-auto";
    return "full-auto";
  }

  function isZh() {
    const language = String(root.ragentGetActiveUiLanguage?.() || "").toLowerCase();
    return language.startsWith("zh");
  }

  function copy() {
    return isZh() ? {
      group: "账号",
      title: "权限模式",
      loading: "正在读取账号级设置",
      scope: "对这个账号下所有电脑的新会话生效；不会更改已有会话的选择。审批和审慎自主模式需要 Harness 支持；不支持的任务会在启动前被拒绝。",
      ownerOnly: "只有账号所有者可以查看或修改此设置。",
      saveFailed: "未能保存权限模式，请重试。",
      applySession: "同时应用到当前会话（下一条消息生效）",
      applySessionDone: "已切换到当前会话，将从下一条消息生效。",
      applySessionFailed: "未能应用到当前会话，请重试。",
      mcpRulesTitle: "已始终允许的外部工具",
      mcpRulesNote: "在审批弹窗中选择「始终允许」的 MCP/插件工具会保存在这里，撤销后对所有会话与 Harness 立即生效。",
      mcpRulesEmpty: "暂无始终允许的外部工具规则。",
      mcpRulesLoading: "正在读取工具规则…",
      mcpRulesRevoke: "撤销",
      mcpRulesRevoking: "撤销中…",
      mcpRulesRevokeFailed: "未能撤销工具规则，请重试。",
      values: {
        "full-auto": ["自主执行（默认）", "无工作区限制，常规与工具自动执行；仅拦截系统硬红线（不弹窗）"],
        approval: ["高危审批", "常规开发自动放行；高危操作（如跨区删除、提权、敏感凭据等）弹窗请示你"],
        "conservative-auto": ["沙箱自动", "锁定仅工作区内写入，允许联网；越界请求不弹窗、直接自动拒绝"],
        "": ["自主执行（默认）", "无工作区限制，常规与工具自动执行；仅拦截系统硬红线（不弹窗）"],
      },
    } : {
      group: "Account",
      title: "Permission mode",
      loading: "Loading account-wide setting",
      scope: "Applies to new sessions on every computer in this account. Existing session choices stay unchanged. Approval and sandbox modes require Harness support; unsupported runs are refused before launch.",
      ownerOnly: "Only the account owner can view or change this setting.",
      saveFailed: "Could not save permission mode. Try again.",
      applySession: "Apply to current conversation (next message)",
      applySessionDone: "Applied to the current conversation for the next message.",
      applySessionFailed: "Could not apply to the current conversation.",
      mcpRulesTitle: "Always-allowed external tools",
      mcpRulesNote: "External MCP and plugin tools you marked “Always allow” are stored here. Revoking takes effect immediately across all sessions and harnesses.",
      mcpRulesEmpty: "No always-allowed external tool rules yet.",
      mcpRulesLoading: "Loading tool rules…",
      mcpRulesRevoke: "Revoke",
      mcpRulesRevoking: "Revoking…",
      mcpRulesRevokeFailed: "Could not revoke tool rule. Try again.",
      values: {
        "full-auto": ["Autonomous (default)", "Full access across workspace and tools; only blocks system redlines without asking"],
        approval: ["Approval", "Routine work runs automatically; high-risk actions wait for your approval"],
        "conservative-auto": ["Sandbox", "Workspace-only writes with network enabled; denies out-of-scope actions"],
        "": ["Autonomous (default)", "Full access across workspace and tools; only blocks system redlines without asking"],
      },
    };
  }

  function label(value) {
    return copy().values[value] || copy().values[""];
  }

  function canManage() {
    return root.__RAGENT_BOOTSTRAP__?.auth?.role === "owner";
  }

  function setStatus(message = "", tone = "") {
    if (!elements.status) return;
    elements.status.hidden = !message;
    elements.status.textContent = message;
    elements.status.dataset.tone = tone;
  }

  function hydrateIcons(node) {
    root.RagentIcons?.hydrate?.(node);
  }

  function render() {
    const text = copy();
    const current = state.value;
    if (elements.section) elements.section.hidden = !canManage();
    if (elements.groupTitle) elements.groupTitle.textContent = text.group;
    if (elements.pageTitle) elements.pageTitle.textContent = text.title;
    if (elements.entryTitle) elements.entryTitle.textContent = text.title;
    if (elements.entryNote) elements.entryNote.textContent = current === null ? text.loading : text.scope;
    if (elements.entryValue) elements.entryValue.textContent = current === null ? "" : label(current)[0];
    if (elements.scope) elements.scope.textContent = text.scope;
    if (!elements.options) return;

    elements.options.textContent = "";
    for (const value of values) {
      const [title, note] = label(value);
      const selected = current === value || (current === "" && value === "full-auto");
      const option = root.document.createElement("button");
      option.type = "button";
      option.className = "settings-row settings-row-choice";
      option.setAttribute("aria-label", `${title}. ${note}`);
      option.setAttribute("role", "radio");
      option.setAttribute("aria-checked", selected ? "true" : "false");
      option.disabled = state.pending || current === null;
      option.dataset.accountPolicy = value || "default";
      option.innerHTML = `<span class="settings-row-choice-indicator" aria-hidden="true"></span>
        <span class="settings-row-copy"><span class="settings-row-title"></span><span class="settings-row-note"></span></span>`;
      option.querySelector(".settings-row-title").textContent = title;
      option.querySelector(".settings-row-note").textContent = note;
      option.addEventListener("click", () => void save(value));
      elements.options.appendChild(option);
    }
    if (elements.applySessionWrap && elements.applySessionBtn) {
      const targetRiskMode = policyToRiskMode(current);
      const canApplySession = canManage()
        && current !== null
        && root.__RAGENT_BOOTSTRAP__?.workbenchExecutionPolicyLocked !== true
        && typeof root.ragentHasAttachedSession === "function"
        && root.ragentHasAttachedSession()
        && typeof root.ragentApplySessionRiskMode === "function"
        && typeof root.ragentGetCurrentRiskMode === "function"
        && root.ragentGetCurrentRiskMode() !== targetRiskMode;
      elements.applySessionWrap.hidden = !canApplySession;
      elements.applySessionBtn.disabled = state.pending || !canApplySession;
      elements.applySessionBtn.textContent = text.applySession;
    }
    renderMcpRules(text);
  }

  function renderMcpRules(text) {
    if (!elements.mcpRulesSection || !elements.mcpRulesList) return;
    const visible = canManage();
    elements.mcpRulesSection.hidden = !visible;
    if (!visible) return;
    if (elements.mcpRulesTitle) elements.mcpRulesTitle.textContent = text.mcpRulesTitle;
    if (elements.mcpRulesNote) elements.mcpRulesNote.textContent = text.mcpRulesNote;
    elements.mcpRulesList.textContent = "";
    if (!state.mcpRulesLoaded) {
      const empty = root.document.createElement("div");
      empty.className = "account-policy-mcp-rule-empty";
      empty.textContent = text.mcpRulesLoading;
      elements.mcpRulesList.appendChild(empty);
      return;
    }
    const rules = Array.isArray(state.mcpRules) ? state.mcpRules : [];
    if (rules.length === 0) {
      const empty = root.document.createElement("div");
      empty.className = "account-policy-mcp-rule-empty";
      empty.textContent = text.mcpRulesEmpty;
      elements.mcpRulesList.appendChild(empty);
      return;
    }
    const locked = root.__RAGENT_BOOTSTRAP__?.workbenchExecutionPolicyLocked === true;
    for (const rule of rules) {
      const row = root.document.createElement("div");
      row.className = "settings-row account-policy-mcp-rule-row";
      row.dataset.mcpRuleId = rule.id || rule.approvalKey || "";
      const copyBox = root.document.createElement("div");
      copyBox.className = "settings-row-copy";
      const title = root.document.createElement("span");
      title.className = "settings-row-title";
      title.textContent = rule.displayLabel || rule.toolName || rule.serverName || rule.approvalKey || "";
      const note = root.document.createElement("span");
      note.className = "settings-row-note";
      const metaParts = [rule.provider ? rule.provider.toUpperCase() : "", rule.serverName, rule.toolName].filter(Boolean);
      note.textContent = metaParts.join(" · ");
      copyBox.append(title, note);
      const revokeBtn = root.document.createElement("button");
      revokeBtn.type = "button";
      revokeBtn.className = "account-policy-mcp-rule-revoke";
      const isRevoking = Boolean(state.revokingRuleId && state.revokingRuleId === (rule.id || rule.approvalKey));
      revokeBtn.disabled = locked || Boolean(state.revokingRuleId);
      revokeBtn.textContent = isRevoking ? text.mcpRulesRevoking : text.mcpRulesRevoke;
      revokeBtn.addEventListener("click", () => void revokeMcpRule(rule.id || rule.approvalKey));
      row.append(copyBox, revokeBtn);
      elements.mcpRulesList.appendChild(row);
    }
  }

  async function requestJson(url, options = {}) {
    if (typeof root.fetchJsonOrRedirect === "function") return root.fetchJsonOrRedirect(url, options);
    const response = await root.fetch(url, options);
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      const error = new Error(payload?.error || `HTTP ${response.status}`);
      error.status = response.status;
      throw error;
    }
    return payload;
  }

  function normalize(payload) {
    const value = payload?.policy?.permissionPolicy;
    return values.includes(value) ? value : "";
  }

  async function refresh() {
    if (!canManage()) return;
    try {
      const [payload, rulesPayload] = await Promise.all([
        requestJson("/api/account-policy"),
        requestJson("/api/account-policy/mcp-rules").catch(() => ({ rules: [] })),
      ]);
      state.value = normalize(payload);
      state.mcpRules = Array.isArray(rulesPayload?.rules) ? rulesPayload.rules : [];
      state.mcpRulesLoaded = true;
      setStatus();
    } catch (error) {
      state.value = null;
      setStatus(error?.status === 403 ? copy().ownerOnly : copy().saveFailed, "error");
    }
    render();
  }

  async function revokeMcpRule(ruleId) {
    const id = String(ruleId || "").trim();
    if (!id || state.revokingRuleId) return;
    state.revokingRuleId = id;
    setStatus();
    render();
    try {
      const payload = await requestJson(`/api/account-policy/mcp-rules/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      state.mcpRules = Array.isArray(payload?.rules) ? payload.rules : state.mcpRules.filter((r) => r.id !== id && r.approvalKey !== id);
    } catch (error) {
      setStatus(error?.status === 403 ? copy().ownerOnly : copy().mcpRulesRevokeFailed, "error");
    } finally {
      state.revokingRuleId = "";
      render();
    }
  }

  async function save(value) {
    if (state.pending || state.value === value) return;
    state.pending = true;
    setStatus();
    render();
    try {
      const payload = await requestJson("/api/account-policy", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", "Idempotency-Key": root.crypto?.randomUUID?.() || `policy-${Date.now()}` },
        body: JSON.stringify({ permissionPolicy: value }),
      });
      state.value = normalize(payload);
    } catch (error) {
      setStatus(error?.status === 403 ? copy().ownerOnly : copy().saveFailed, "error");
    } finally {
      state.pending = false;
      render();
    }
  }

  function open(event) {
    event?.preventDefault?.();
    if (typeof root.ragentOpenSidebarSubpage === "function") {
      root.ragentOpenSidebarSubpage("account-policy", elements.open);
    } else if (typeof root.switchTab === "function") {
      root.switchTab("account-policy");
    }
    void refresh();
  }

  async function applyToCurrentSession() {
    if (state.pending || state.value === null || typeof root.ragentApplySessionRiskMode !== "function") return;
    state.pending = true;
    setStatus();
    render();
    try {
      const ok = await root.ragentApplySessionRiskMode(policyToRiskMode(state.value));
      setStatus(ok ? copy().applySessionDone : copy().applySessionFailed, ok ? "" : "error");
    } catch {
      setStatus(copy().applySessionFailed, "error");
    } finally {
      state.pending = false;
      render();
    }
  }

  if (!elements.open || !elements.options || !elements.panel) return;
  elements.open.addEventListener("click", open);
  elements.applySessionBtn?.addEventListener("click", () => void applyToCurrentSession());
  root.addEventListener("ragent:localechange", render);
  root.addEventListener("ragent:session-risk-mode-change", render);
  root.RagentAccountPolicy = Object.freeze({ open, refresh });
  hydrateIcons(elements.section);
  void refresh();
})(window);
