import test from "node:test";
import assert from "node:assert/strict";
import { minimumCustomerBudget } from "./pricing.js";

test("minimum customer budget is $1.35 per road kilometre, rounded up to whole USD", () => {
  assert.equal(minimumCustomerBudget(100), 135);
  assert.equal(minimumCustomerBudget(100.1), 136);
  assert.equal(minimumCustomerBudget(25), 34);
  assert.equal(minimumCustomerBudget(1), 2);
});

test("invalid or missing route distances do not produce a minimum budget", () => {
  assert.equal(minimumCustomerBudget(null), null);
  assert.equal(minimumCustomerBudget(0), null);
  assert.equal(minimumCustomerBudget(-10), null);
  assert.equal(minimumCustomerBudget(Number.NaN), null);
});
