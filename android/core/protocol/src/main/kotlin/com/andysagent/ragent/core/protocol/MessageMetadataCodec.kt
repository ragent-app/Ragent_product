package com.andysagent.ragent.core.protocol

import com.andysagent.ragent.core.model.Attachment
import com.andysagent.ragent.core.model.AsyncQuestion
import com.andysagent.ragent.core.model.AsyncQuestionReply
import com.andysagent.ragent.core.model.LinkMetadataItem
import com.andysagent.ragent.core.model.Message
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString

@Serializable
data class MessageMetadataSnapshot(
    val attachments: List<AttachmentItemDto> = emptyList(),
    val messageDelivery: String? = null,
    val asyncQuestionMessageId: String? = null,
    val asyncQuestions: List<AsyncQuestionDto> = emptyList(),
    val asyncQuestionsState: String? = null,
    val asyncQuestionReplies: List<AsyncQuestionReplyDto> = emptyList(),
    val answeredQuestionItemIds: List<String> = emptyList(),
    val linkMetadata: List<LinkMetadataDto> = emptyList(),
    val deliveryState: String? = null,
    val segmentId: String? = null,
    val nativeInputId: String? = null,
    val displaySeq: Long? = null,
)

fun SessionEventDto.resolvedMessageDelivery(): String? =
    messageDelivery?.takeIf { it.isNotBlank() } ?: delivery?.takeIf { it.isNotBlank() }

fun SessionEventDto.toMessageMetadataSnapshot(): MessageMetadataSnapshot? {
    val resolvedDelivery = resolvedMessageDelivery()
    val hasQuestions = asyncQuestions.isNotEmpty()
    val hasReplies = asyncQuestionReplies.isNotEmpty()
    val hasAnsweredIds = answeredQuestionItemIds.isNotEmpty()
    val hasLinks = linkMetadata.isNotEmpty()
    val attachments = allAttachments()
    if (attachments.isEmpty() && resolvedDelivery == null && asyncQuestionMessageId == null && !hasQuestions && asyncQuestionsState == null && !hasReplies && !hasAnsweredIds && !hasLinks && deliveryState == null && segmentId == null && nativeInputId == null && displaySeq == null) {
        return null
    }
    return MessageMetadataSnapshot(
        attachments = attachments,
        messageDelivery = resolvedDelivery,
        asyncQuestionMessageId = asyncQuestionMessageId,
        asyncQuestions = asyncQuestions,
        asyncQuestionsState = asyncQuestionsState,
        asyncQuestionReplies = asyncQuestionReplies,
        answeredQuestionItemIds = answeredQuestionItemIds,
        linkMetadata = linkMetadata,
        deliveryState = deliveryState,
        segmentId = segmentId,
        nativeInputId = nativeInputId,
        displaySeq = displaySeq,
    )
}

fun SessionEventDto.encodeMessageMetadataJson(): String? =
    toMessageMetadataSnapshot()?.let { RagentProtocol.json.encodeToString(MessageMetadataSnapshot.serializer(), it) }

fun decodeMessageMetadataJson(metadataJson: String?): MessageMetadataSnapshot? {
    val raw = metadataJson?.trim().orEmpty()
    if (raw.isEmpty()) return null
    return runCatching { RagentProtocol.json.decodeFromString(MessageMetadataSnapshot.serializer(), raw) }.getOrNull()
}

fun encodeMessageMetadataSnapshot(snapshot: MessageMetadataSnapshot?): String? {
    if (snapshot == null) return null
    if (snapshot.attachments.isEmpty() &&
        snapshot.messageDelivery == null &&
        snapshot.asyncQuestionMessageId == null &&
        snapshot.asyncQuestions.isEmpty() &&
        snapshot.asyncQuestionsState == null &&
        snapshot.asyncQuestionReplies.isEmpty() &&
        snapshot.answeredQuestionItemIds.isEmpty() &&
        snapshot.linkMetadata.isEmpty() &&
        snapshot.deliveryState == null &&
        snapshot.segmentId == null &&
        snapshot.nativeInputId == null &&
        snapshot.displaySeq == null
    ) {
        return null
    }
    return RagentProtocol.json.encodeToString(MessageMetadataSnapshot.serializer(), snapshot)
}

fun mergeMessageMetadataJson(existingJson: String?, incomingJson: String?): String? {
    val existing = decodeMessageMetadataJson(existingJson)
    val incoming = decodeMessageMetadataJson(incomingJson)
    if (existing == null && incoming == null) return null
    if (existing == null) return incomingJson
    if (incoming == null) return existingJson
    val mergedQuestions = if (incoming.asyncQuestions.isNotEmpty()) incoming.asyncQuestions else existing.asyncQuestions
    val mergedReplies = if (incoming.asyncQuestionReplies.isNotEmpty()) incoming.asyncQuestionReplies else existing.asyncQuestionReplies
    val mergedAnsweredIds = (existing.answeredQuestionItemIds + incoming.answeredQuestionItemIds).distinct()
    val mergedLinks = mergeLinkMetadataDtos(existing.linkMetadata, incoming.linkMetadata)
    val mergedDeliveryState = when {
        incoming.deliveryState == "accepted" || existing.deliveryState == "accepted" -> "accepted"
        else -> incoming.deliveryState ?: existing.deliveryState
    }
    val mergedDisplaySeq = when {
        incoming.deliveryState == "accepted" && (incoming.displaySeq ?: 0L) > 0L -> incoming.displaySeq
        existing.deliveryState == "accepted" && (existing.displaySeq ?: 0L) > 0L -> existing.displaySeq
        else -> incoming.displaySeq ?: existing.displaySeq
    }
    val merged = MessageMetadataSnapshot(
        attachments = mergeMessageAttachments(existing.attachments, incoming.attachments),
        messageDelivery = incoming.messageDelivery ?: existing.messageDelivery,
        asyncQuestionMessageId = incoming.asyncQuestionMessageId ?: existing.asyncQuestionMessageId,
        asyncQuestions = mergedQuestions,
        asyncQuestionsState = incoming.asyncQuestionsState ?: existing.asyncQuestionsState,
        asyncQuestionReplies = mergedReplies,
        answeredQuestionItemIds = mergedAnsweredIds,
        linkMetadata = mergedLinks,
        deliveryState = mergedDeliveryState,
        segmentId = incoming.segmentId ?: existing.segmentId,
        nativeInputId = incoming.nativeInputId ?: existing.nativeInputId,
        displaySeq = mergedDisplaySeq,
    )
    return encodeMessageMetadataSnapshot(merged)
}

private fun mergeLinkMetadataDtos(
    existing: List<LinkMetadataDto>,
    incoming: List<LinkMetadataDto>,
): List<LinkMetadataDto> {
    if (existing.isEmpty()) return incoming
    if (incoming.isEmpty()) return existing
    val byUrl = linkedMapOf<String, LinkMetadataDto>()
    for (item in existing + incoming) {
        val url = item.url.trim()
        if (url.isEmpty()) continue
        val prev = byUrl[url]
        byUrl[url] = if (prev == null) item else item.copy(
            title = item.title?.takeIf { it.isNotBlank() } ?: prev.title,
            siteName = item.siteName?.takeIf { it.isNotBlank() } ?: prev.siteName,
            domain = item.domain.ifBlank { prev.domain },
            iconKey = item.iconKey.ifBlank { prev.iconKey },
            origin = item.origin ?: prev.origin,
        )
    }
    return byUrl.values.toList()
}

// Snapshots can carry different files for the same message. Preserve earlier
// assets while allowing a later representation of the same asset to replace it.
private fun mergeMessageAttachments(existing: List<AttachmentItemDto>, incoming: List<AttachmentItemDto>): List<AttachmentItemDto> {
    val merged = existing.toMutableList()
    for (attachment in incoming) {
        val index = merged.indexOfFirst { previous ->
            (attachment.assetId?.isNotBlank() == true && attachment.assetId == previous.assetId) ||
                (attachment.assetId.isNullOrBlank() && previous.assetId.isNullOrBlank() && attachment == previous)
        }
        if (index >= 0) {
            val previous = merged[index]
            merged[index] = attachment.copy(
                filename = attachment.filename ?: previous.filename,
                originalName = attachment.originalName ?: previous.originalName,
                mimeType = attachment.mimeType ?: previous.mimeType,
                sizeBytes = attachment.sizeBytes ?: previous.sizeBytes,
                downloadUrl = attachment.downloadUrl ?: previous.downloadUrl,
                url = attachment.url ?: previous.url,
                text = attachment.text ?: previous.text,
                caption = attachment.caption ?: previous.caption,
                renderAs = attachment.renderAs ?: previous.renderAs,
            )
        } else merged.add(attachment)
    }
    return merged
}

// A late older event may still contain a file, but its unrelated metadata must
// not overwrite the newer message state.
fun mergeMessageAttachmentMetadataJson(existingJson: String?, event: SessionEventDto): String? {
    val attachments = event.allAttachments()
    if (attachments.isEmpty()) return existingJson
    val existing = decodeMessageMetadataJson(existingJson) ?: MessageMetadataSnapshot()
    return encodeMessageMetadataSnapshot(existing.copy(
        attachments = mergeMessageAttachments(attachments, existing.attachments),
    ))
}

fun Message.withDecodedMetadata(metadataJson: String? = this.metadataJson): Message {
    val snapshot = decodeMessageMetadataJson(metadataJson)
    if (snapshot == null) return if (this.metadataJson == metadataJson) this else copy(metadataJson = metadataJson)
    return copy(
        metadataJson = metadataJson,
        attachments = if (attachments.isNotEmpty()) attachments else snapshot.attachments.map {
            Attachment(
                assetId = it.assetId, filename = it.filename, originalName = it.originalName,
                mimeType = it.mimeType, sizeBytes = it.sizeBytes, downloadUrl = it.downloadUrl,
                url = it.url, caption = it.caption ?: it.text,
            )
        },
        messageDelivery = messageDelivery ?: snapshot.messageDelivery,
        asyncQuestionMessageId = asyncQuestionMessageId ?: snapshot.asyncQuestionMessageId,
        asyncQuestions = if (asyncQuestions.isNotEmpty()) asyncQuestions else snapshot.asyncQuestions.map { it.toDomain() },
        asyncQuestionsState = asyncQuestionsState ?: snapshot.asyncQuestionsState,
        asyncQuestionReplies = if (asyncQuestionReplies.isNotEmpty()) asyncQuestionReplies else snapshot.asyncQuestionReplies.map { it.toDomain() },
        answeredQuestionItemIds = if (answeredQuestionItemIds.isNotEmpty()) answeredQuestionItemIds else snapshot.answeredQuestionItemIds,
        linkMetadata = if (linkMetadata.isNotEmpty()) linkMetadata else snapshot.linkMetadata.map { it.toDomain() },
    )
}

fun LinkMetadataDto.toDomain(): LinkMetadataItem = LinkMetadataItem(
    url = url,
    title = title,
    siteName = siteName,
    domain = domain,
    iconKey = iconKey,
    origin = origin,
)

fun LinkMetadataItem.toDto(): LinkMetadataDto = LinkMetadataDto(
    url = url,
    title = title,
    siteName = siteName,
    domain = domain,
    iconKey = iconKey,
    origin = origin,
)

/**
 * Index of answered async question items collected from user turns, used by both
 * durable `Message` lists and live `TimelineItem` projections without duplication.
 */
data class AsyncAnswerMatchSource(
    val text: String,
    val replies: List<AsyncQuestionReply> = emptyList(),
    val answeredIds: List<String> = emptyList(),
)

class AnsweredQuestionIndex internal constructor(
    private val answersById: Map<String, String>,
    private val answersByQuestionText: Map<String, String>,
    private val answeredIdsOnly: Set<String>,
) {
    val isEmpty: Boolean
        get() = answersById.isEmpty() && answersByQuestionText.isEmpty() && answeredIdsOnly.isEmpty()

    fun resolve(questions: List<AsyncQuestion>): Pair<List<AsyncQuestion>, Boolean> {
        if (questions.isEmpty() || isEmpty) return questions to false
        var changed = false
        val updated = questions.map { q ->
            val matchedById = answersById[q.id]
            val idMatchedOnly = q.id in answeredIdsOnly
            val matchedByText = if (matchedById == null && !idMatchedOnly) {
                answersByQuestionText[normalizeQuestionLookupKey(q.promptText)]
            } else {
                null
            }
            val resolvedAnswer = matchedById ?: matchedByText ?: q.answeredText
            val shouldBeAnswered = q.isAnswered || matchedById != null || idMatchedOnly || matchedByText != null
            if (shouldBeAnswered != q.isAnswered || resolvedAnswer != q.answeredText) {
                changed = true
                q.copy(
                    status = if (shouldBeAnswered) "answered" else q.status,
                    answeredText = resolvedAnswer,
                )
            } else {
                q
            }
        }
        return updated to changed
    }

    fun resolvedState(questions: List<AsyncQuestion>, fallbackState: String?): String? {
        if (questions.isEmpty()) return fallbackState
        val answeredCount = questions.count { it.isAnswered }
        return when {
            answeredCount == questions.size -> "answered"
            answeredCount > 0 -> "partial"
            else -> fallbackState ?: "pending"
        }
    }
}

fun buildAnsweredQuestionIndex(sources: List<AsyncAnswerMatchSource>): AnsweredQuestionIndex {
    val answersById = linkedMapOf<String, String>()
    val answersByQuestionText = linkedMapOf<String, String>()
    val answeredIdsOnly = linkedSetOf<String>()

    sources.forEach { src ->
        answeredIdsOnly.addAll(src.answeredIds.filter { it.isNotBlank() })
        val parsed = QuestionReplyEnvelopeCodec.parse(src.text)
        (src.replies + parsed.replies).forEach { reply ->
            if (reply.questionItemId.isNotBlank()) {
                answersById[reply.questionItemId] = reply.answer
                answeredIdsOnly.add(reply.questionItemId)
            } else if (reply.question.isNotBlank() && reply.answer.isNotBlank()) {
                // A reply with an item id can only settle that item. A later prompt
                // with the same wording must still offer its own reply controls.
                answersByQuestionText[normalizeQuestionLookupKey(reply.question)] = reply.answer
            }
        }
    }
    return AnsweredQuestionIndex(answersById, answersByQuestionText, answeredIdsOnly)
}

/**
 * Deterministic cross-client reconciliation: resolves answered status for persisted
 * assistant async questions using structured user replies, `answeredQuestionItemIds`,
 * and `<send_user_message_question_reply>` envelopes carried on any user message.
 */
fun reconcileAsyncQuestionStatuses(messages: List<Message>): List<Message> {
    if (messages.none { it.asyncQuestions.isNotEmpty() }) return messages
    val index = buildAnsweredQuestionIndex(
        messages.filter { it.role.equals("user", ignoreCase = true) }.map {
            AsyncAnswerMatchSource(it.content, it.asyncQuestionReplies, it.answeredQuestionItemIds)
        },
    )
    if (index.isEmpty) return messages
    return messages.map { message ->
        if (message.asyncQuestions.isEmpty()) return@map message
        val (updated, changed) = index.resolve(message.asyncQuestions)
        if (!changed) message
        else message.copy(
            asyncQuestions = updated,
            asyncQuestionsState = index.resolvedState(updated, message.asyncQuestionsState),
        )
    }
}

private fun normalizeQuestionLookupKey(text: String): String =
    text.trim().lowercase().replace(Regex("\\s+"), " ")
