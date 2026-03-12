import { BusinessPlan } from '../billing.service';
import { PlanLimits } from '../services/billing-limits.service';

export const BILLING_LIMITS: Record<BusinessPlan, PlanLimits> = {
  [BusinessPlan.FREE]: {
    reels: 2,
  },
  [BusinessPlan.PAID]: {
    reels: 10,
  },
};
