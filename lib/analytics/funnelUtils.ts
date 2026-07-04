export type FunnelStepInput = {
  name: string;
  uniqueUsers: number;
};

export type FunnelStep = {
  name: string;
  uniqueUsers: number;
  /** Step-over-step conversion: step[n].uniqueUsers / step[n-1].uniqueUsers */
  conversionRate: number;
  /** Overall conversion relative to the first step's population */
  overallRate: number;
  /** Users lost relative to the previous step */
  dropOffCount: number;
  /** True when the (count === 1 && conversion === 100%) broken-query signature holds */
  isArtifact: boolean;
};

/**
 * Compute honest per-step funnel figures from raw unique-user counts.
 *
 * - step[0] is the absolute denominator: overallRate === 1, conversionRate === 1,
 *   dropOffCount === 0.
 * - overallRate = step.uniqueUsers / steps[0].uniqueUsers
 * - conversionRate = step[n].uniqueUsers / step[n-1].uniqueUsers
 * - dropOffCount = steps[n-1].uniqueUsers - steps[n].uniqueUsers
 * - isArtifact flags the count=1 + 100% signature of the broken query.
 *
 * Division by zero yields a 0 rate; empty input yields [].
 */
export function computeFunnelSteps(steps: FunnelStepInput[]): FunnelStep[] {
  if (!steps || steps.length === 0) return [];

  const denominator = steps[0].uniqueUsers;

  return steps.map((step, i) => {
    const overallRate =
      denominator > 0 ? step.uniqueUsers / denominator : 0;

    if (i === 0) {
      return {
        name: step.name,
        uniqueUsers: step.uniqueUsers,
        conversionRate: 1,
        overallRate: denominator > 0 ? 1 : 0,
        dropOffCount: 0,
        isArtifact: step.uniqueUsers === 1,
      };
    }

    const prev = steps[i - 1].uniqueUsers;
    const conversionRate = prev > 0 ? step.uniqueUsers / prev : 0;
    const dropOffCount = prev - step.uniqueUsers;
    const isArtifact = step.uniqueUsers === 1 && conversionRate === 1;

    return {
      name: step.name,
      uniqueUsers: step.uniqueUsers,
      conversionRate,
      overallRate,
      dropOffCount,
      isArtifact,
    };
  });
}
