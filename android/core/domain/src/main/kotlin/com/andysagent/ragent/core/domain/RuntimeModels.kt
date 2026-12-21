package com.andysagent.ragent.core.domain

import com.andysagent.ragent.core.model.RuntimeModelOption
import com.andysagent.ragent.core.model.isCodexTextModel
import com.andysagent.ragent.core.protocol.string
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull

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
