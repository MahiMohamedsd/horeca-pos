/**
 * Permission catalogue (design pack §11). Codes are module.action.
 * Presets are only starting points: the manager edits them per restaurant and per person.
 */
export const RESTAURANT_PERMISSIONS = [
  'tables.view', 'tables.open', 'tables.release', 'tables.transfer', 'tables.merge', 'reservations.manage',
  'orders.create', 'orders.edit_own', 'orders.edit_any', 'orders.cancel_own', 'orders.cancel_any', 'bills.view',
  'payments.items', 'payments.amount', 'payments.cash', 'payments.card', 'payments.refund',
  'promo.apply', 'promo.manage',
  'cash.open', 'cash.close', 'cash.movement', 'cash.view', 'cash.intervene',
  'stock.view', 'stock.receive', 'stock.override', 'stock.check', 'stock.produce', 'stock.inventory',
  'losses.declare', 'losses.decide',
  'catalog.manage', 'catalog.view_cost', 'space.manage',
  'purchases.manage', 'finance.manage',
  'print.reprint', 'printers.manage',
  'reports.view', 'reports.export',
  'users.manage', 'permissions.manage', 'devices.manage', 'audit.view', 'licence.activate',
] as const;

export const PLATFORM_PERMISSIONS = [
  'platform.restaurants', 'platform.status', 'platform.licences', 'platform.options', 'platform.team',
] as const;

export type PermissionCode = (typeof RESTAURANT_PERMISSIONS)[number] | (typeof PLATFORM_PERMISSIONS)[number];

const WAITER: PermissionCode[] = [
  'tables.view', 'tables.open', 'tables.release', 'reservations.manage',
  'orders.create', 'orders.edit_own', 'orders.cancel_own', 'bills.view',
  'stock.check', 'losses.declare', 'print.reprint',
];

const CASHIER: PermissionCode[] = [
  ...WAITER,
  'tables.transfer', 'tables.merge', 'orders.edit_any', 'orders.cancel_any',
  'payments.items', 'payments.amount', 'payments.cash', 'payments.card', 'promo.apply',
  'cash.open', 'cash.close', 'cash.movement', 'cash.view', 'stock.view',
];

export const PRESETS: Record<'Waiter' | 'Cashier' | 'Manager', PermissionCode[]> = {
  Waiter: WAITER,
  Cashier: CASHIER,
  Manager: [...RESTAURANT_PERMISSIONS],
};

/** Paid options (decision 6). Routes of these modules need an active subscription. */
export const FEATURES = {
  STOCK: 'Stock, recipes and purchases',
  QR_PAY: 'QR payment by customers',
  PLATFORMS: 'Delivery platforms and partner codes',
  ADVANCED_REPORTS: 'Advanced reports and exports',
} as const;
export type FeatureCode = keyof typeof FEATURES;
