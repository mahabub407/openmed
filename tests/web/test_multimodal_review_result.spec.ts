// Shared review-result fixture that Python and Swift also validate
// (tests/fixtures/multimodal/notices_v1.json).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  MULTIMODAL_REVIEW_RESULT_ERRORS,
  MULTIMODAL_REVIEW_RESULT_KINDS,
  MULTIMODAL_REVIEW_RESULT_MAX_BYTES,
  MULTIMODAL_REVIEW_RESULT_SCHEMA,
  MultimodalReviewResultError,
  parseMultimodalReviewResult,
  type MultimodalReviewResultErrorCode,
  type MultimodalReviewResultKind,
} from "../../js/openmedkit-web/src/multimodal/index";

interface WireResult {
  schema_version: string;
  requires_reviewer_confirmation: unknown;
  is_diagnostic: unknown;
  output_digest: unknown;
  notice: { identifier: string; text: string };
}

interface FixtureCase {
  kind: MultimodalReviewResultKind;
  result: WireResult;
}

const rootDir = fileURLToPath(new URL("../..", import.meta.url));
const rows = JSON.parse(
  readFileSync(join(rootDir, "tests", "fixtures", "multimodal", "notices_v1.json"), "utf8"),
) as FixtureCase[];
const cases = rows.filter((row) => row.result.schema_version === MULTIMODAL_REVIEW_RESULT_SCHEMA);
const [measurement, visual] = cases;

function refuses(
  kind: MultimodalReviewResultKind,
  wire: string | Uint8Array,
  code: MultimodalReviewResultErrorCode,
): void {
  assert.throws(
    () => parseMultimodalReviewResult(kind, wire),
    (error: unknown) => {
      assert.ok(error instanceof MultimodalReviewResultError);
      assert.equal(error.code, code);
      // The message is the code itself, so it cannot quote the input.
      assert.equal(error.message, code);
      assert.equal(error.cause, undefined);
      return true;
    },
    code,
  );
}

/** Serialize the measurement case with some fields replaced. */
function changed(fields: Record<string, unknown>): string {
  return JSON.stringify({ ...measurement.result, ...fields });
}

test("every published kind parses from text and bytes", () => {
  assert.deepEqual(cases.map((row) => row.kind), [...MULTIMODAL_REVIEW_RESULT_KINDS]);
  for (const { kind, result } of cases) {
    const wire = JSON.stringify(result);
    for (const input of [wire, new TextEncoder().encode(wire)]) {
      const parsed = parseMultimodalReviewResult(kind, input);
      assert.equal(parsed.kind, kind);
      assert.equal(parsed.outputDigest, result.output_digest);
      assert.deepEqual(parsed.notice, result.notice);
      assert.equal(parsed.requiresReviewerConfirmation, true);
      assert.equal(parsed.isDiagnostic, false);
      assert.ok(Object.isFrozen(parsed) && Object.isFrozen(parsed.notice));
    }
  }
});

test("an altered or swapped notice is refused", () => {
  const { identifier, text } = measurement.result.notice;
  for (const notice of [
    { identifier, text: text.replace("not", "now") },
    { identifier, text: `${text} ` },
    { identifier: identifier.replace("v1", "v2"), text },
    { identifier, text: visual.result.notice.text },
    visual.result.notice,
  ]) {
    refuses("measurement_for_review", changed({ notice }), "review_notice_mismatch");
  }
  refuses("visual_description", changed({}), "review_notice_mismatch");
});

test("a weakened safety contract is refused", () => {
  for (const fields of [
    { requires_reviewer_confirmation: false },
    { requires_reviewer_confirmation: 1 },
    { requires_reviewer_confirmation: "true" },
    { is_diagnostic: true },
    { is_diagnostic: null },
    { is_diagnostic: 0 },
    { schema_version: "openmed.multimodal.review_result.v2" },
  ]) {
    refuses("measurement_for_review", changed(fields), "review_result_unsafe");
  }
});

test("missing, unknown and duplicate keys are refused", () => {
  const { output_digest: _digest, ...withoutDigest } = measurement.result;
  for (const wire of [
    JSON.stringify(withoutDigest),
    changed({ note: "synthetic" }),
    changed({ notice: { ...measurement.result.notice, locale: "en" } }),
    changed({ notice: { identifier: measurement.result.notice.identifier } }),
    changed({ notice: null }),
    "[]",
  ]) {
    refuses("measurement_for_review", wire, "review_result_invalid_fields");
  }
  const duplicate = changed({}).replace("{", '{"is_diagnostic":true,');
  refuses("measurement_for_review", duplicate, "review_result_invalid_json");
});

test("malformed digests are refused", () => {
  const digest = String(measurement.result.output_digest);
  for (const output_digest of [
    digest.toUpperCase(),
    digest.slice(1),
    `${digest}\n`,
    `sha256:${digest}`,
    null,
  ]) {
    refuses("measurement_for_review", changed({ output_digest }), "review_digest_invalid");
  }
});

test("malformed and oversized input is refused", () => {
  const wire = changed({});
  refuses("measurement_for_review", wire.slice(1), "review_result_invalid_json");
  refuses("measurement_for_review", new Uint8Array([0xff]), "review_result_invalid_json");

  // The limit counts UTF-8 bytes and admits exactly 64 KiB.
  const padded = wire.padEnd(MULTIMODAL_REVIEW_RESULT_MAX_BYTES, " ");
  parseMultimodalReviewResult("measurement_for_review", padded);
  refuses("measurement_for_review", `${padded} `, "review_result_too_large");
  const wide = "é".repeat(MULTIMODAL_REVIEW_RESULT_MAX_BYTES / 2 + 1);
  refuses("measurement_for_review", wide, "review_result_too_large");
});

test("an unknown kind is refused before the input is read", () => {
  for (const kind of ["vision_generation", "constructor", ""]) {
    refuses(kind as MultimodalReviewResultKind, "not json", "review_kind_unknown");
  }
});

test("the refusal codes are a closed vocabulary", () => {
  assert.ok(Object.isFrozen(MULTIMODAL_REVIEW_RESULT_ERRORS));
  assert.equal(new Set(MULTIMODAL_REVIEW_RESULT_ERRORS).size, 7);
});
