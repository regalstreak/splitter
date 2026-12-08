export type CategoryId =
  | 'food_delivery'
  | 'eating_out'
  | 'groceries'
  | 'transport'
  | 'travel'
  | 'shopping'
  | 'bills'
  | 'rent'
  | 'entertainment'
  | 'subscriptions'
  | 'health'
  | 'fuel'
  | 'education'
  | 'gifts'
  | 'fees'
  | 'insurance'
  | 'cash'
  | 'investments'
  | 'transfers'
  | 'card_payment'
  | 'income'
  | 'other'

export type Category = { id: CategoryId; label: string; emoji: string; color: string }

export const CATEGORIES: Category[] = [
  { id: 'food_delivery', label: 'Food delivery', emoji: '🛵', color: '#FF8A4C' },
  { id: 'eating_out', label: 'Eating out', emoji: '🍽️', color: '#F59E0B' },
  { id: 'groceries', label: 'Groceries', emoji: '🛒', color: '#84CC16' },
  { id: 'transport', label: 'Cabs & transport', emoji: '🚕', color: '#FACC15' },
  { id: 'travel', label: 'Travel & stays', emoji: '✈️', color: '#38BDF8' },
  { id: 'shopping', label: 'Shopping', emoji: '🛍️', color: '#F472B6' },
  { id: 'bills', label: 'Bills & utilities', emoji: '💡', color: '#A78BFA' },
  { id: 'rent', label: 'Rent & home', emoji: '🏠', color: '#818CF8' },
  { id: 'entertainment', label: 'Entertainment', emoji: '🎬', color: '#FB7185' },
  { id: 'subscriptions', label: 'Subscriptions', emoji: '🔁', color: '#2DD4BF' },
  { id: 'health', label: 'Health & fitness', emoji: '💊', color: '#34D399' },
  { id: 'fuel', label: 'Fuel', emoji: '⛽', color: '#F97316' },
  { id: 'education', label: 'Education', emoji: '📚', color: '#60A5FA' },
  { id: 'gifts', label: 'Gifts & donations', emoji: '🎁', color: '#E879F9' },
  { id: 'fees', label: 'Fees & charges', emoji: '🧾', color: '#94A3B8' },
  { id: 'insurance', label: 'Insurance', emoji: '🛡️', color: '#64748B' },
  { id: 'cash', label: 'Cash', emoji: '💵', color: '#A3E635' },
  { id: 'investments', label: 'Investments', emoji: '📈', color: '#22D3EE' },
  { id: 'transfers', label: 'Transfers', emoji: '↔️', color: '#9CA3AF' },
  { id: 'card_payment', label: 'Card payments', emoji: '💳', color: '#6B7280' },
  { id: 'income', label: 'Income', emoji: '💰', color: '#4ADE80' },
  { id: 'other', label: 'Other', emoji: '🏷️', color: '#A1A1AA' },
]

export const CATEGORY_BY_ID = Object.fromEntries(CATEGORIES.map((c) => [c.id, c])) as Record<CategoryId, Category>

export const categoryOf = (id: string | null | undefined): Category =>
  CATEGORY_BY_ID[(id ?? 'other') as CategoryId] ?? CATEGORY_BY_ID.other

/** Not counted as spending. */
export const NON_SPEND: CategoryId[] = ['investments', 'transfers', 'card_payment', 'income']

export const isSpendCategory = (id: string) => !NON_SPEND.includes(id as CategoryId)

/** Categories that make sense to split with others. */
export const SPLITTABLE: CategoryId[] = [
  'food_delivery',
  'eating_out',
  'groceries',
  'transport',
  'travel',
  'shopping',
  'bills',
  'rent',
  'entertainment',
  'fuel',
  'gifts',
  'other',
]
