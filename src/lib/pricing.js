export const RECOMMENDED_CUSTOMER_RATE_PER_KM = 1.5;
export const MINIMUM_CUSTOMER_RATE_PER_KM = 1.35;

// Customer budgets are entered in whole USD. Round the measured road
// distance up to the precision stored in the database, then round the
// minimum total up to the next whole dollar so the effective rate can
// never fall below $1.35 per kilometre.
export function minimumCustomerBudget(distanceKm) {
  if (!Number.isFinite(distanceKm) || distanceKm <= 0) return null;
  const billableDistanceKm = Math.ceil(distanceKm * 1000) / 1000;
  return Math.ceil(billableDistanceKm * MINIMUM_CUSTOMER_RATE_PER_KM - 1e-9);
}
