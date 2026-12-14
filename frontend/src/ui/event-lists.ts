/** The three runway event lists, shared by the runway view and the event handlers. */

export type EventList = 'hires' | 'raises' | 'oneOffs';

export const LIST_KEYS: Record<EventList, { labelKey: 'title' | 'label'; amountKey: 'monthlyCost' | 'amount' }> = {
  hires: { labelKey: 'title', amountKey: 'monthlyCost' },
  raises: { labelKey: 'label', amountKey: 'amount' },
  oneOffs: { labelKey: 'label', amountKey: 'amount' },
};

export const isEventList = (value: string | undefined): value is EventList =>
  value !== undefined && Object.prototype.hasOwnProperty.call(LIST_KEYS, value);
