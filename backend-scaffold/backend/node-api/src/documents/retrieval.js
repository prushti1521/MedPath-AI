const STOPWORDS = new Set((
  "a an and are as at be been by did do does for from has have how i in is it its of on or that the this to was were what when where which who whom why will with you your " +
  "please tell me about"
).split(" "));

export function tokenize(text) {
  const tokens = String(text).toLowerCase().match(/[a-z0-9]+(?:\.[0-9]+)?/g) || [];
  return tokens
    .filter((t) => !STOPWORDS.has(t))
    .map((t) => (t.length > 4 && t.endsWith("s") && !t.endsWith("ss") ? t.slice(0, -1) : t));
}

/** BM25 over a small candidate set. Returns only chunks with a positive score. */
export function bm25Rank(chunks, question, { k1 = 1.5, b = 0.75, redundancyPenalty = true } = {}) {
  const queryTerms = [...new Set(tokenize(question))];
  if (!queryTerms.length || !chunks.length) return [];
  const docs = chunks.map((chunk) => {
    const tokens = tokenize(chunk.content);
    const tf = new Map();
    for (const t of tokens) tf.set(t, (tf.get(t) || 0) + 1);
    return { chunk, tf, length: tokens.length };
  });
  const avgLength = docs.reduce((sum, d) => sum + d.length, 0) / docs.length || 1;
  const n = docs.length;
  const scored = docs.map(({ chunk, tf, length }) => {
    let score = 0;
    for (const term of queryTerms) {
      const freq = tf.get(term);
      if (!freq) continue;
      const df = docs.reduce((count, d) => count + (d.tf.has(term) ? 1 : 0), 0);
      const idf = Math.log(1 + (n - df + 0.5) / (df + 0.5));
      score += idf * ((freq * (k1 + 1)) / (freq + k1 * (1 - b + (b * length) / avgLength)));
    }
    if (redundancyPenalty && score > 0) {
      const lines = String(chunk.content || "")
        .split(/\r?\n/)
        .map((line) => line.trim().replace(/\s+/g, " ").toLowerCase())
        .filter(Boolean);
      if (lines.length > 1) score *= new Set(lines).size / lines.length;
    }
    return { chunk, score };
  });
  return scored.filter((s) => s.score > 0).sort((a, b2) => b2.score - a.score || a.chunk.chunk_index - b2.chunk.chunk_index);
}

/** Reciprocal-rank fusion of several ranked id lists. */
export function fuseRankings(lists, { k = 60, weights = [] } = {}) {
  const scores = new Map();
  for (const [listIndex, list] of lists.entries()) {
    const weight = weights[listIndex] ?? 1;
    list.forEach((id, rank) => scores.set(id, (scores.get(id) || 0) + weight / (k + rank + 1)));
  }
  return [...scores.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
}

export function lexicalWeightForTopK(topK, rrfOffset = 60) {
  const lastIncludedRank = rrfOffset + topK;
  const firstExcludedRank = lastIncludedRank + 1;
  // One semantic rank bonus cannot lift a document below the lexical top-k over its last item.
  return Math.floor((lastIncludedRank * firstExcludedRank) / (rrfOffset + 1)) + 1;
}

/**
 * Retrieves the top-k passages for a question from the signed-in user's selected
 * reports. Ownership (user_id AND report_id) is enforced in every SQL statement.
 */
export async function retrieveChunks(
  { userId, reportIds, question, k = 5 },
  { query, embedQuery = null, vectorEnabled = false, logger = console }
) {
  const candidates = await query(
    `SELECT id, report_id, page_number, chunk_index, content, source_name
     FROM document_chunks
     WHERE user_id = $1 AND report_id = ANY($2::uuid[])
     ORDER BY report_id, chunk_index
     LIMIT 2000`,
    [userId, reportIds]
  );
  const byId = new Map(candidates.rows.map((row) => [row.id, row]));
  const lexical = bm25Rank(candidates.rows, question);
  const lists = [lexical.map((s) => s.chunk.id)];
  let mode = "lexical";

  if (vectorEnabled && embedQuery && byId.size) {
    try {
      const vector = await embedQuery(question);
      const semantic = await query(
        `SELECT id FROM document_chunks
         WHERE user_id = $1 AND report_id = ANY($2::uuid[]) AND embedding IS NOT NULL
         ORDER BY embedding <=> $3::vector
         LIMIT 10`,
        [userId, reportIds, `[${vector.join(",")}]`]
      );
      if (semantic.rows.length) {
        lists.push(semantic.rows.map((r) => r.id).filter((id) => byId.has(id)));
        mode = "hybrid";
      }
    } catch (error) {
      logger.warn("Semantic retrieval skipped:", error.message);
    }
  }

  const lexicalScores = new Map(lexical.map((s) => [s.chunk.id, s.score]));
  const chunks = fuseRankings(lists, { weights: [lexicalWeightForTopK(k), 1] })
    .slice(0, k)
    .map((id) => ({ ...byId.get(id), score: lexicalScores.get(id) ?? null }));
  return { chunks, mode, candidateCount: byId.size };
}
