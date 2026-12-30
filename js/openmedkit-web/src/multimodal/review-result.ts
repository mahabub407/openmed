/**
 * Strict parsing of `openmed.multimodal.review_result.v1` wrappers.
 *
 * This is the web port of `NoticeBoundOutput.from_json` in
 * `openmed/multimodal/notices.py` and `MultimodalReviewResult` in OpenMedKit
 * Swift. A wrapper binds the digest of a protected output to the published
 * review notice for its kind. Parsing never repairs or substitutes a notice,
 * and it does not verify what the digest was computed over. See
 * docs/multimodal/notices.md.
 */

import { disclaimerById } from "../disclaimer";
import { isJsonObject, parseStrictJson, type JsonObject, type JsonValue } from "./json";

/** Schema id of a digest-bound review result. */
export const MULTIMODAL_REVIEW_RESULT_SCHEMA = "openmed.multimodal.review_result.v1";

/** Largest accepted review result, in UTF-8 bytes. */
export const MULTIMODAL_REVIEW_RESULT_MAX_BYTES = 65536;

/** Notice kinds a review result can carry. */
export const MULTIMODAL_REVIEW_RESULT_KINDS = Object.freeze([
  "measurement_for_review",
  "visual_description",
  "draft_for_review",
] as const);

export type MultimodalReviewResultKind = (typeof MULTIMODAL_REVIEW_RESULT_KINDS)[number];

/** Closed vocabulary of refusal codes. */
export const MULTIMODAL_REVIEW_RESULT_ERRORS = Object.freeze([
  "review_kind_unknown",
  "review_result_too_large",
  "review_result_invalid_json",
  "review_result_invalid_fields",
  "review_result_unsafe",
  "review_notice_mismatch",
  "review_digest_invalid",
] as const);

export type MultimodalReviewResultErrorCode =
  (typeof MULTIMODAL_REVIEW_RESULT_ERRORS)[number];

/** A refused review result: a fixed code, never an input value. */
export class MultimodalReviewResultError extends Error {
  readonly code: MultimodalReviewResultErrorCode;

  constructor(code: MultimodalReviewResultErrorCode) {
    super(code);
    this.name = "MultimodalReviewResultError";
    this.code = code;
  }
}

/** A validated wrapper. Show `notice.text` next to the output it refers to. */
export interface MultimodalReviewResult {
  readonly kind: MultimodalReviewResultKind;
  readonly outputDigest: string;
  readonly notice: { readonly identifier: string; readonly text: string };
  readonly requiresReviewerConfirmation: true;
  readonly isDiagnostic: false;
}

const RESULT_KEYS = [
  "schema_version",
  "requires_reviewer_confirmation",
  "is_diagnostic",
  "output_digest",
  "notice",
];
const NOTICE_KEYS = ["identifier", "text"];
const DIGEST = /^[0-9a-f]{64}$/;

/**
 * Parse one review result and require the published notice for `kind`.
 *
 * Checks run in the Python order: size, JSON, fields, schema and safety flags,
 * notice, then digest.
 *
 * @throws MultimodalReviewResultError when any check fails.
 */
export function parseMultimodalReviewResult(
  kind: MultimodalReviewResultKind,
  json: string | Uint8Array,
): MultimodalReviewResult {
  check(MULTIMODAL_REVIEW_RESULT_KINDS.includes(kind), "review_kind_unknown");
  const result = exactKeys(parseJson(json), RESULT_KEYS);
  check(
    result.get("schema_version") === MULTIMODAL_REVIEW_RESULT_SCHEMA &&
      result.get("requires_reviewer_confirmation") === true &&
      result.get("is_diagnostic") === false,
    "review_result_unsafe",
  );

  const notice = exactKeys(result.get("notice"), NOTICE_KEYS);
  const published = disclaimerById(`openmed.multimodal.${kind}.v1`);
  check(
    published !== undefined &&
      notice.get("identifier") === published.id &&
      notice.get("text") === published.text,
    "review_notice_mismatch",
  );

  const outputDigest = result.get("output_digest");
  check(
    typeof outputDigest === "string" && DIGEST.test(outputDigest),
    "review_digest_invalid",
  );
  return Object.freeze({
    kind,
    outputDigest,
    notice: Object.freeze({ identifier: published.id, text: published.text }),
    requiresReviewerConfirmation: true,
    isDiagnostic: false,
  });
}

function parseJson(json: string | Uint8Array): JsonValue {
  const bytes = typeof json === "string" ? new TextEncoder().encode(json) : json;
  check(bytes instanceof Uint8Array, "review_result_invalid_json");
  check(bytes.length <= MULTIMODAL_REVIEW_RESULT_MAX_BYTES, "review_result_too_large");
  try {
    return parseStrictJson(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new MultimodalReviewResultError("review_result_invalid_json");
  }
}

function exactKeys(value: JsonValue | undefined, keys: readonly string[]): JsonObject {
  check(
    isJsonObject(value) && value.size === keys.length && keys.every((key) => value.has(key)),
    "review_result_invalid_fields",
  );
  return value;
}

function check(condition: boolean, code: MultimodalReviewResultErrorCode): asserts condition {
  if (!condition) {
    throw new MultimodalReviewResultError(code);
  }
}
