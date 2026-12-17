import test from "node:test";
import assert from "node:assert/strict";
import { policyFor } from "./contestTypePolicy";

test("a Photographer of the Year contest with a fee needs Stripe payment", () => {
  const policy = policyFor({ isPhotographyOfYear: true });
  assert.equal(policy.requiresStripeEntry({ entryFeeAmount: 5 }), true);
});

test("a Photographer of the Year contest with no fee is free to join", () => {
  const policy = policyFor({ isPhotographyOfYear: true });
  assert.equal(policy.requiresStripeEntry({ entryFeeAmount: 0 }), false);
});

test("regular contests follow the same fee rule", () => {
  const policy = policyFor({ isPhotographyOfYear: false });
  assert.equal(policy.requiresStripeEntry({ entryFeeAmount: 5 }), true);
  assert.equal(policy.requiresStripeEntry({ entryFeeAmount: 0 }), false);
});

test("only Photographer of the Year stays editable after it starts", () => {
  assert.equal(policyFor({ isPhotographyOfYear: true }).editableWhileRunning, true);
  assert.equal(policyFor({ isPhotographyOfYear: false }).editableWhileRunning, false);
});

test("deleting Photographer of the Year purges it; regular contests are soft-deleted", () => {
  assert.equal(policyFor({ isPhotographyOfYear: true }).purgeOnDelete, true);
  assert.equal(policyFor({ isPhotographyOfYear: false }).purgeOnDelete, false);
});

test("Photographer of the Year always stores a submission limit of 8", () => {
  const policy = policyFor({ isPhotographyOfYear: true });
  const limitOf = (rules: ReturnType<typeof policy.applyRuleOverrides>) =>
    rules.filter((rule) => rule.key === "SUBMISSION_LIMIT");

  // The admin turned the rule off: without it uploads would fall back to 4.
  const withoutRule = policy.applyRuleOverrides(
    [{ key: "COPYRIGHT", value: {}, enabled: true }] as unknown as Parameters<typeof policy.applyRuleOverrides>[0],
  );
  assert.deepEqual(limitOf(withoutRule).map((rule) => [rule.value, rule.enabled]), [[8, true]]);
  assert.ok(withoutRule.some((rule) => rule.key === "COPYRIGHT"));

  const withRule = policy.applyRuleOverrides([{ key: "SUBMISSION_LIMIT", value: 4, enabled: false, order: 10 }]);
  assert.deepEqual(limitOf(withRule).map((rule) => [rule.value, rule.enabled, rule.order]), [[8, true, 10]]);
});

test("regular contests keep the submission limit the admin chose", () => {
  const rules = [{ key: "SUBMISSION_LIMIT" as const, value: 3, enabled: true }];
  assert.deepEqual(policyFor({ isPhotographyOfYear: false }).applyRuleOverrides(rules), rules);
});
