/**
 * The Stripe entry points of the subscriptions import: `readStripeSubscriptions` and the names the Stripe import
 * has always had. The engine and the other sources (Paddle, Lemon Squeezy) are in `subscriptions.ts` and
 * `subscription-profiles.ts`; docs/ACCURACY.md has the rules.
 */
import { readSubscriptions, readSubscriptionDate, subscriptionPlan, describeSubscriptionPlan } from './subscriptions';
import type {
  SubscriptionAmountIs,
  SubscriptionChange,
  SubscriptionImport,
  SubscriptionMonth,
  SubscriptionNrr,
  SubscriptionOptions,
  SubscriptionPlan,
  SubscriptionRow,
} from './subscriptions';
import { STRIPE } from './subscription-profiles';

export type StripeAmountIs = SubscriptionAmountIs;
export type StripeOptions = SubscriptionOptions;
export type StripeSubscription = SubscriptionRow;
export type StripeMonth = SubscriptionMonth;
export type StripeNrr = SubscriptionNrr;
export type StripeImport = SubscriptionImport;
export type StripeChange = SubscriptionChange;
export type StripePlan = SubscriptionPlan;

/** Reads one Stripe subscriptions export and computes the months. */
export function readStripeSubscriptions(text: string, name?: string, opts: StripeOptions = {}): StripeImport {
  return readSubscriptions(STRIPE, text, name, opts);
}

export const readStripeDate = readSubscriptionDate;
export const stripePlan = subscriptionPlan;
export const describeStripePlan = describeSubscriptionPlan;
