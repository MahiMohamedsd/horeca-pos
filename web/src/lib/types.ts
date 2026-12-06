/**
 * Shapes used by the screens. lib/adapters.ts builds them from the API answers (amounts
 * arrive as strings with two decimals there and are numbers here).
 */
export type Channel = 'DINE_IN' | 'TAKEAWAY' | 'PHONE' | 'SOCIAL' | 'PLATFORM';
export type TableState = 'FREE' | 'OCCUPIED' | 'PAID';

export interface TableStatus {
  tableId: string;
  roomId: string;
  room: string | null;
  number: string;
  capacity: number;
  state: TableState;
  billId: string | null;
  billNumber: number | null;
  total: number | null;
  balance: number | null;
  server: string | null;
  openedAt: string | null;
}

export interface OptionView { name: string; kind: 'ADD' | 'REMOVE'; priceDelta: number }

export interface LineView {
  id: string;
  item: string;
  variant: string;
  quantity: number;
  cancelled: number;
  paid: number;
  due: number;
  unitPrice: number;
  amount: number;
  note: string | null;
  options: OptionView[];
}

export interface OrderView {
  id: string;
  number: number;
  status: string;
  version: number;
  serverId: string;
  server: string;
  submittedAt: string;
  canModify: boolean;
  lines: LineView[];
}

export interface BillView {
  id: string;
  number: number;
  channel: Channel;
  status: 'OPEN' | 'CLOSED';
  tableId: string | null;
  table: string | null;
  total: number;
  discount: number;
  net: number;
  paid: number;
  pending: number;
  refunded: number;
  balance: number;
  settled: boolean;
  version: number;
  openedAt: string;
  orders: OrderView[];
  /** ITEMS until a free amount is paid, then AMOUNT for good (design pack §7.1). */
  mode: 'ITEMS' | 'AMOUNT';
  apiStatus: string;
  payments: { id: string; number: number; method: string; mode: string; status: string; amount: string; at: string }[];
  partnerId: string | null;
}

export interface BillSummary {
  id: string;
  number: number;
  channel: Channel;
  tableId: string | null;
  table: string | null;
  total: number;
  balance: number;
  openedAt: string;
}

export interface MenuOption { id: string; name: string; kind: 'ADD' | 'REMOVE'; ingredientId: string | null; quantity: number | null; priceDelta: number; active: boolean }
export interface RecipeLineView { ingredientId: string; ingredient: string; quantity: number; unit: string; removable: boolean }
export interface MenuVariant {
  id: string;
  name: string;
  price: number;
  active: boolean;
  recipeVersion: number | null;
  recipeVersionId: string | null;
  recipe: RecipeLineView[];
  cost: number | null;
  margin: number | null;
}
export interface MenuItem {
  id: string;
  categoryId: string;
  name: string;
  reference: string | null;
  description: string | null;
  instructions: string | null;
  kind: 'RECIPE' | 'DIRECT';
  available: boolean;
  active: boolean;
  variants: MenuVariant[];
  options: MenuOption[];
}
export interface MenuCategory { id: string; name: string; sort: number; printerId: string | null; active: boolean; items: MenuItem[] }

/** One line being composed, before the order is submitted. */
export interface DraftLine {
  key: string;
  variantId: string;
  label: string;
  unitPrice: number;
  quantity: number;
  optionIds: string[];
  optionLabels: string[];
  note: string;
}
