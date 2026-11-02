export function percentile(values, percentileValue) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.max(0, Math.ceil((percentileValue / 100) * sorted.length) - 1);
  return sorted[index];
}

export function rate(numerator, denominator) {
  if (!denominator) return null;
  return numerator / denominator;
}

export function evaluateRetrieval(dataset, rank) {
  const answerable = dataset.questions.filter((question) => question.expected !== "abstain");
  const hits = [];
  const categories = new Map();
  for (const question of answerable) {
    const docs = new Set(question.documentIds);
    const relevant = question.supportingPassages;
    const topFive = rank(question).slice(0, 5);
    const hit = topFive.some((chunk) =>
      docs.has(chunk.documentId) && relevant.some((passage) =>
        passage.documentId === chunk.documentId
        && passage.page === chunk.page_number
        && chunk.content.toLowerCase().includes(passage.text.toLowerCase())
      )
    );
    hits.push(hit);
    const category = categories.get(question.category) || { hits: 0, total: 0 };
    category.hits += Number(hit);
    category.total += 1;
    categories.set(question.category, category);
  }
  const hitCount = hits.filter(Boolean).length;
  return {
    hits: hitCount,
    total: hits.length,
    recallAt5: rate(hitCount, hits.length),
    byCategory: Object.fromEntries([...categories].map(([category, counts]) => [
      category,
      { ...counts, recallAt5: rate(counts.hits, counts.total) },
    ])),
  };
}

export function emptyMetric(status, reason = null) {
  return { status, value: null, reason };
}
