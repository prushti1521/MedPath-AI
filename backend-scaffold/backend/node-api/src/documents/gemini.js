export class GeminiError extends Error {
  constructor(message, { status, retryable } = {}) {
    super(message);
    this.name = "GeminiError";
    this.status = status;
    this.retryable = retryable;
  }
}

export function geminiModels() {
  return [...new Set([process.env.GEMINI_MODEL || "gemini-3.8-flash", "gemini-3.5-flash-lite"])];
}

/** Calls the existing Gemini REST integration, retrying once on the fallback model for 429/5xx. */
export async function generateJson(
  { system, user },
  { apiKey = process.env.GEMINI_API_KEY, models = geminiModels(), fetchImpl = fetch, timeoutMs = 30000, maxOutputTokens = 1200 } = {}
) {
  if (!apiKey) throw new GeminiError("Gemini is not configured.", { status: 503 });
  let lastError;
  for (const [index, model] of models.entries()) {
    const started = Date.now();
    let response;
    try {
      response = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        signal: AbortSignal.timeout(timeoutMs),
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: "user", parts: [{ text: user }] }],
          generationConfig: { temperature: 0, maxOutputTokens, responseMimeType: "application/json" },
        }),
      });
    } catch (error) {
      lastError = new GeminiError(error?.name === "TimeoutError" ? "Gemini timed out." : "Gemini is unreachable.", { retryable: true });
      if (index < models.length - 1) continue;
      throw lastError;
    }
    const data = await response.json().catch(() => ({}));
    if (response.ok) {
      const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("").trim();
      if (!text) {
        lastError = new GeminiError("Gemini returned an empty response.", { retryable: true });
        if (index < models.length - 1) continue;
        throw lastError;
      }
      return { text, model, latencyMs: Date.now() - started };
    }
    const retryable = response.status === 429 || response.status >= 500;
    lastError = new GeminiError(`Gemini returned ${response.status}.`, { status: response.status, retryable });
    if (!retryable || index === models.length - 1) throw lastError;
  }
  throw lastError;
}
