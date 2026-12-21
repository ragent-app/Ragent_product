package com.andysagent.ragent.core.timeline

/**
 * Shared Android timeline ordering, input-delivery normalization, and strict
 * ID-based deduplication used by both normal chat and assistant surfaces.
 */
object TimelineOrderHelper {

    fun normalizeDeliveryState(value: String?, fallback: String = ""): String {
        val raw = value?.trim()?.lowercase().orEmpty()
        if (raw.isEmpty()) return fallback
        return when (raw) {
            "queued" -> "queued"
            "pending_acceptance", "pending", "dispatched", "sending", "in_flight", "replayed", "rpc_accepted" ->
                "pending_acceptance"
            "accepted", "confirmed", "sent", "answered" -> "accepted"
            "failed", "undelivered", "rejected", "error" -> "failed"
            "unknown" -> "unknown"
            else -> fallback
        }
    }

    fun isPendingOrFailedDelivery(deliveryState: String?): Boolean {
        val normalized = normalizeDeliveryState(deliveryState)
        return normalized == "pending_acceptance" || normalized == "failed" || normalized == "queued"
    }

    fun timelineSortPriority(
        role: TimelineRole?,
        deliveryState: String?,
        beforeAssistantAtSameSeq: Boolean,
        hasMessageState: Boolean = true,
    ): Int {
        if (role == TimelineRole.User) {
            if (isPendingOrFailedDelivery(deliveryState)) return 3
            if (hasMessageState) return 0
        }
        return if (beforeAssistantAtSameSeq) 1 else 2
    }

    fun preferDeliveryState(left: String?, right: String?): String? {
        val l = normalizeDeliveryState(left)
        val r = normalizeDeliveryState(right)
        if (l == "accepted" || r == "accepted") return "accepted"
        if (l == "failed" || r == "failed") return if (r == "failed") r else l
        if (l == "pending_acceptance" || r == "pending_acceptance") return "pending_acceptance"
        if (l == "queued" || r == "queued") return "queued"
        return r.ifBlank { l }.takeIf { it.isNotBlank() }
    }

    /**
     * Merges native assistant-surface rows with optimistic/failed follow-up items
     * using strict identity matching (never text comparison).
     */
    fun <TNative, TPending, TOut> mergeAssistantRows(
        nativeItems: List<TNative>,
        pendingItems: List<TPending>,
        nativeIdOf: (TNative) -> String?,
        isNativeUser: (TNative) -> Boolean,
        pendingIdOf: (TPending) -> String,
        mapNative: (TNative) -> TOut?,
        mapPending: (TPending) -> TOut?,
    ): List<TOut> {
        val seenUserIds = linkedSetOf<String>()
        val result = mutableListOf<TOut>()
        for (item in nativeItems) {
            val mapped = mapNative(item) ?: continue
            if (isNativeUser(item)) {
                nativeIdOf(item)?.trim()?.takeIf(String::isNotEmpty)?.let(seenUserIds::add)
            }
            result += mapped
        }
        for (pending in pendingItems) {
            val id = pendingIdOf(pending).trim()
            if (id.isNotEmpty() && !seenUserIds.add(id)) continue
            mapPending(pending)?.let(result::add)
        }
        return result
    }
}
