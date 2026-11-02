const API_BASE = import.meta.env.VITE_API_BASE || (
  import.meta.env.DEV ? "http://localhost:4000" : "https://medpath-api-yxav.onrender.com"
);

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

const FALLBACKS = {
  401: "Your session has expired. Please sign in again.",
  404: "This document could not be found.",
  409: "This document has not finished processing yet.",
  429: "Too many requests. Please wait a minute and try again.",
  503: "The AI service is temporarily unavailable. Please try again shortly.",
};

async function request(path, authToken, { method = "GET", body, signal, apiBase = API_BASE } = {}) {
  let response;
  try {
    response = await fetch(`${apiBase}${path}`, {
      method,
      signal,
      headers: {
        Authorization: `Bearer ${authToken}`,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (error) {
    if (error?.name === "AbortError") throw error;
    throw new ApiError("Could not reach the server. Check your connection and try again.", 0);
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new ApiError(data.error || FALLBACKS[response.status] || "Something went wrong. Please try again.", response.status);
  }
  return data;
}

export const fetchReportStatus = (id, token, opts) => request(`/reports/${id}/status`, token, opts);
export const fetchReportText = (id, token, opts) => request(`/reports/${id}/text`, token, opts);
export const fetchReports = (token, opts) => request("/reports", token, opts);
export const processReportRequest = (id, token, opts) => request(`/reports/${id}/process`, token, { ...opts, method: "POST" });
export const askDocuments = ({ reportIds, question }, token, opts) =>
  request("/documents/ask", token, { ...opts, method: "POST", body: { reportIds, question } });
