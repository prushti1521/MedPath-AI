export const PROCESSING_STALE_MINUTES = 10;

/**
 * Runs OCR for one report and records pending -> processing -> completed/failed.
 * Every statement is scoped by user_id; the claim is atomic so concurrent
 * requests cannot process the same report twice.
 */
export async function processReport({ reportId, userId }, { query, extract, afterExtract, logger = console }) {
  const claimed = await query(
    `UPDATE medical_reports
     SET processing_status = 'processing', processing_error = NULL, processing_started_at = now()
     WHERE id = $1 AND user_id = $2
       AND (processing_status IS DISTINCT FROM 'processing'
            OR processing_started_at < now() - ($3 || ' minutes')::interval)
     RETURNING original_name, file_data`,
    [reportId, userId, String(PROCESSING_STALE_MINUTES)]
  );
  if (!claimed.rowCount) return { claimed: false };

  const { original_name: filename, file_data: buffer } = claimed.rows[0];
  const fail = async (message) => {
    await query(
      `UPDATE medical_reports SET processing_status = 'failed', processing_error = $3, processed_at = now()
       WHERE id = $1 AND user_id = $2`,
      [reportId, userId, message]
    );
    return { claimed: true, status: "failed", error: message };
  };

  if (!buffer) return fail("The original file is no longer stored, so it cannot be processed. Upload it again.");

  try {
    const { pages, warnings } = await extract({ buffer, filename });
    if (afterExtract) await afterExtract({ reportId, userId, pages, filename });
    await query(
      `UPDATE medical_reports
       SET processing_status = 'completed', processing_error = NULL, processed_at = now(),
           extracted_pages = $3, page_count = $4, extraction_warnings = $5
       WHERE id = $1 AND user_id = $2`,
      [reportId, userId, JSON.stringify(pages), pages.length, JSON.stringify(warnings)]
    );
    return { claimed: true, status: "completed", pageCount: pages.length };
  } catch (error) {
    logger.error(`Document processing failed for report ${reportId}:`, error.message);
    const safe = error?.name === "DocumentProcessingError" ? error.message : "Document processing failed unexpectedly.";
    return fail(safe);
  }
}
