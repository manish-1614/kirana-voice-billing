package com.example.kiranavoicebilling.core.domain.resolver

import com.example.kiranavoicebilling.core.domain.quantity.jsRound

data class CatalogItemEntry(
    val id: String,
    val canonicalName: String,
    val unitType: String,
    val currentPrice: Double,
    val aliases: List<String>,
    val isActive: Boolean = true,
    val replacedByItemId: String? = null,
    val variantGroupId: String? = null,
)

data class VariantGroupEntry(
    val id: String,
    val groupName: String,
    val defaultItemId: String,
    val aliases: List<String>,
)

data class ResolvedCandidate(
    val id: String,
    val canonicalName: String,
    val unitType: String,
    val currentPrice: Double,
    val matchedAlias: String,
    val similarity: Double,
    val isExact: Boolean,
    val variantGroupId: String? = null,
    val variantGroupName: String? = null,
)

data class ResolveOutcome(
    val status: String, // "ok" | "ambiguous" | "not_found"
    val item: ResolvedCandidate? = null,
    val candidates: List<ResolvedCandidate>? = null,
    val query: String,
)

/** Exact port of `normalizeHinglish` in `lib/item-resolver.ts`. */
fun normalizeHinglish(text: String): String = text
    .lowercase()
    .trim()
    .replace(Regex("""[^a-z0-9\s]"""), "")
    .replace("ee", "i")
    .replace("oo", "u")
    .replace("aa", "a")
    .replace(Regex("""([a-z])\1+"""), "$1")
    .replace(Regex("""\s+"""), " ")

/** Whole-string trigram padding matching TS in-memory resolver (NOT pg_trgm per-word padding). */
fun getTrigrams(text: String): Set<String> {
    val padded = "  ${text.lowercase().trim()} "
    val out = LinkedHashSet<String>()
    for (i in 0..padded.length - 3) {
        out.add(padded.substring(i, i + 3))
    }
    return out
}

/** Exact port of `trigramSimilarity` in `lib/item-resolver.ts`. */
fun trigramSimilarity(str1: String, str2: String): Double {
    if (str1.isEmpty() || str2.isEmpty()) return 0.0
    if (str1.lowercase().trim() == str2.lowercase().trim()) return 1.0
    val set1 = getTrigrams(str1)
    val set2 = getTrigrams(str2)
    var intersection = 0
    for (tri in set1) if (tri in set2) intersection += 1
    val union = set1.size + set2.size - intersection
    return if (union == 0) 0.0 else jsRound((intersection.toDouble() / union.toDouble()) * 1000.0) / 1000.0
}

/** Exact port of `evaluateCandidates` in `lib/item-resolver.ts`. */
fun evaluateCandidates(candidates: List<ResolvedCandidate>, query: String): ResolveOutcome {
    if (candidates.isEmpty()) return ResolveOutcome("not_found", query = query)
    val top1 = candidates[0]
    if (top1.similarity == 1.0 || top1.isExact) {
        return ResolveOutcome("ok", item = top1, query = query)
    }
    if (top1.similarity >= 0.65) {
        if (candidates.size > 1 && top1.similarity - candidates[1].similarity < 0.08) {
            return ResolveOutcome("ambiguous", candidates = candidates.take(3), query = query)
        }
        return ResolveOutcome("ok", item = top1, query = query)
    }
    if (top1.similarity >= 0.45) {
        if (candidates.size > 1 && top1.similarity - candidates[1].similarity < 0.15) {
            return ResolveOutcome("ambiguous", candidates = candidates.take(3), query = query)
        }
        return ResolveOutcome("ok", item = top1, query = query)
    }
    return ResolveOutcome("not_found", query = query)
}

fun matchVariantGroup(
    query: String,
    items: List<CatalogItemEntry>,
    groups: List<VariantGroupEntry>,
): ResolvedCandidate? {
    val cleanQuery = query.lowercase().trim()
    val normQuery = normalizeHinglish(cleanQuery)
    for (group in groups) {
        val matched = group.aliases.any { alias ->
            val cleanAlias = alias.lowercase().trim()
            cleanAlias == cleanQuery || normalizeHinglish(cleanAlias) == normQuery
        }
        if (matched) {
            val def = items.firstOrNull { it.id == group.defaultItemId }
            if (def != null) {
                return ResolvedCandidate(
                    id = def.id,
                    canonicalName = def.canonicalName,
                    unitType = def.unitType,
                    currentPrice = def.currentPrice,
                    matchedAlias = cleanQuery,
                    similarity = 1.0,
                    isExact = true,
                    variantGroupId = group.id,
                    variantGroupName = group.groupName,
                )
            }
        }
    }
    return null
}

private fun getActiveTarget(item: CatalogItemEntry, all: List<CatalogItemEntry>): CatalogItemEntry {
    var curr = item
    var hops = 0
    while (!curr.isActive && curr.replacedByItemId != null && hops < 5) {
        val next = all.firstOrNull { it.id == curr.replacedByItemId } ?: break
        curr = next
        hops += 1
    }
    return curr
}

private fun attachVariant(
    item: ResolvedCandidate,
    items: List<CatalogItemEntry>,
    groups: List<VariantGroupEntry>,
): ResolvedCandidate {
    val catalogItem = items.firstOrNull {
        it.id == item.id || it.canonicalName.equals(item.canonicalName, ignoreCase = true)
    }
    val gid = catalogItem?.variantGroupId ?: item.variantGroupId ?: return item
    val group = groups.firstOrNull { it.id == gid } ?: return item
    return item.copy(variantGroupId = group.id, variantGroupName = group.groupName)
}

/** Exact port of in-memory `resolveItem` in `lib/item-resolver.ts`. */
fun resolveInMemory(
    spokenText: String,
    items: List<CatalogItemEntry>,
    groups: List<VariantGroupEntry>,
): ResolveOutcome {
    val cleanQuery = spokenText.lowercase().trim()
    if (cleanQuery.isEmpty()) return ResolveOutcome("not_found", query = spokenText)

    val exactSku = items.firstOrNull { item ->
        item.aliases.any { it.lowercase().trim() == cleanQuery } ||
            item.canonicalName.lowercase().trim() == cleanQuery
    }
    if (exactSku != null) {
        val target = getActiveTarget(exactSku, items)
        return ResolveOutcome(
            status = "ok",
            item = attachVariant(
                ResolvedCandidate(target.id, target.canonicalName, target.unitType, target.currentPrice, cleanQuery, 1.0, true),
                items, groups,
            ),
            query = spokenText,
        )
    }

    matchVariantGroup(cleanQuery, items, groups)?.let {
        return ResolveOutcome("ok", item = it, query = spokenText)
    }

    val normalizedQuery = normalizeHinglish(cleanQuery)
    val candidates = mutableListOf<ResolvedCandidate>()
    for (rawItem in items) {
        val item = getActiveTarget(rawItem, items)
        for (alias in rawItem.aliases) {
            val cleanAlias = alias.lowercase().trim()
            val normalizedAlias = normalizeHinglish(cleanAlias)
            if (cleanAlias == cleanQuery) {
                val exact = listOf(ResolvedCandidate(item.id, item.canonicalName, item.unitType, item.currentPrice, alias, 1.0, true))
                val res = evaluateCandidates(exact, cleanQuery)
                return if (res.status == "ok" && res.item != null) res.copy(item = attachVariant(res.item, items, groups)) else res
            }
            val similarity = if (normalizedAlias == normalizedQuery) {
                0.95
            } else {
                val triSim = trigramSimilarity(alias, cleanQuery)
                val words = cleanAlias.split(Regex("""\s+"""))
                val isWordMatch = cleanQuery in words || words.any { normalizeHinglish(it) == normalizedQuery }
                if (isWordMatch) maxOf(triSim, 0.52) else triSim
            }
            if (similarity >= 0.35) {
                candidates.add(ResolvedCandidate(item.id, item.canonicalName, item.unitType, item.currentPrice, alias, similarity, false))
            }
        }
    }

    val dedup = LinkedHashMap<String, ResolvedCandidate>()
    for (cand in candidates) {
        val existing = dedup[cand.id]
        if (existing == null || cand.similarity > existing.similarity) dedup[cand.id] = cand
    }
    val sorted = dedup.values.sortedByDescending { it.similarity }
    val evalRes = evaluateCandidates(sorted, cleanQuery)
    return if (evalRes.status == "ok" && evalRes.item != null) {
        evalRes.copy(item = attachVariant(evalRes.item, items, groups))
    } else evalRes
}
