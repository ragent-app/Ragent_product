package com.andysagent.ragent.core.domain

import com.andysagent.ragent.core.model.RuntimeModelOption
import com.andysagent.ragent.core.model.isCodexTextModel
import com.andysagent.ragent.core.protocol.string
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.longOrNull

data class RuntimeModelSnapshot(
    val models: List<RuntimeModelOption>,
    val staleAt: String? = null,
    val errorCode: String? = null,
)

suspend fun readRuntimeModelSnapshot(
    tool: String,
    provider: String,
    modelLevelsOnly: Boolean = false,
    onSnapshot: suspend (RuntimeModelSnapshot) -> Unit = {},
    read: suspend () -> JsonObject,
): RuntimeModelSnapshot {
    val start = kotlin.time.TimeSource.Monotonic.markNow()
    var wait = 1000L
    while (true) {
        val root = read()
        val catalogs = (root["catalogs"] as? JsonArray).orEmpty().mapNotNull { it as? JsonObject }
        val direct = root["catalog"] as? JsonObject
        val catalog = catalogs.firstOrNull { it.string("providerProfileId") == provider }
            ?: direct?.takeIf { it.string("providerProfileId").isNullOrBlank() || it.string("providerProfileId") == provider }
        if (catalog == null && (catalogs.isNotEmpty() || direct != null))
            return RuntimeModelSnapshot(emptyList(), errorCode = "CODEX_ACCOUNT_UNVERIFIED")
        val bound = catalog?.string("providerProfileId")
        if (!bound.isNullOrBlank() && bound != provider) return RuntimeModelSnapshot(emptyList(), errorCode = "CODEX_ACCOUNT_UNVERIFIED")
        val pending = (catalog?.get("refreshing") as? JsonPrimitive)?.booleanOrNull == true
        val code = (catalog?.get("error") as? JsonObject)?.string("code")
        val authFailed = code.equals("auth_failed", ignoreCase = true)
        val models = (if (authFailed) emptyList() else parseRuntimeModels(tool, root, modelLevelsOnly))
            .filter { it.provider == provider || (!modelLevelsOnly && it.provider == null) }
            .map { if (it.provider == null) it.copy(provider = provider) else it }
        val retryAfter = (catalog?.get("retryAfterMs") as? JsonPrimitive)?.longOrNull
            ?.coerceIn(1000L, 5000L) ?: wait
        if (pending && !authFailed && start.elapsedNow().inWholeMilliseconds + retryAfter < 35000) {
            if (models.isNotEmpty()) onSnapshot(RuntimeModelSnapshot(models, catalog?.string("fetchedAt")))
            kotlinx.coroutines.delay(retryAfter)
            wait = (wait + 1000).coerceAtMost(5000)
            continue
        }
        return RuntimeModelSnapshot(
            models,
            catalog?.string("fetchedAt")?.takeIf { pending || catalog.string("status") == "stale" },
            if (authFailed || pending || models.isEmpty() && catalog?.string("status") == "unavailable") code ?: "MODEL_LIST_UNAVAILABLE" else null,
        )
    }
}

// Sessions support legacy tool-wide reasoning defaults. The home assistant
// validates against the chosen model only and must never borrow another's levels.
fun parseRuntimeModels(tool: String, modelsJson: JsonObject?, modelLevelsOnly: Boolean = false): List<RuntimeModelOption> =
    (modelsJson?.get("models") as? JsonArray).orEmpty().mapNotNull { modelElement ->
        val model = modelElement as? JsonObject ?: return@mapNotNull null
        val modelId = model.string("id")?.takeIf { it.isNotBlank() } ?: return@mapNotNull null
        if ((tool == "codex" || tool == "codex-cli") && !isCodexTextModel(modelId)) return@mapNotNull null
        val provider = modelId.substringAfterLast('@', "").takeIf { it.isNotBlank() }
        val serviceTiers = model["serviceTiers"] as? JsonArray
        val capabilities = model["capabilities"] as? JsonObject
        val serviceTier = capabilities?.get("serviceTier") as? JsonObject
        val supportsFast = serviceTiers?.any { (it as? JsonPrimitive)?.content == "fast" } == true
            || (serviceTier?.get("supportsFast") as? JsonPrimitive)?.booleanOrNull == true
        val reasoning = model["reasoning"] as? JsonObject
        val toolReasoning = modelsJson?.get("reasoning") as? JsonObject
        val capabilityEffort = capabilities?.get("effort") as? JsonObject
        val levelsJson = (model["effortLevels"] as? JsonArray)?.takeIf { it.isNotEmpty() || !modelLevelsOnly }
            ?: (capabilityEffort?.get("levels") as? JsonArray)?.takeIf { it.isNotEmpty() }
            ?: (reasoning?.get("levels") as? JsonArray)
            ?: if (modelLevelsOnly || reasoning?.string("kind") in listOf("none", "toggle")) null else
                (modelsJson?.get("effortLevels") as? JsonArray)
                    ?: (toolReasoning?.get("levels") as? JsonArray)
        val levels = levelsJson.orEmpty().mapNotNull { (it as? JsonPrimitive)?.contentOrNull }
            .filter { it.isNotBlank() }.distinct()
        val default = model.string("defaultEffort") ?: reasoning?.string("default")
            ?: capabilityEffort?.string("default") ?: toolReasoning?.string("default").takeUnless { modelLevelsOnly }
        val defaultModel = modelsJson?.string("defaultModel")
        RuntimeModelOption(modelId, model.string("label") ?: modelId, provider, supportsFast,
            levels, default?.takeIf { it in levels },
            (model["isDefault"] as? JsonPrimitive)?.booleanOrNull == true ||
                (!defaultModel.isNullOrBlank() && (modelId == defaultModel || modelId.substringBeforeLast('@') == defaultModel)))
    }
