export type ActiveRoute = 'dashboard' | 'exposure' | 'detail' | 'ledger' | 'profile';
export type LegalTab = 'privacy' | 'terms';

/** The four user journeys, in the order a case moves through them. */
export const NAV_ITEMS: ReadonlyArray<{ id: ActiveRoute; label: string }> = [
  { id: 'exposure', label: 'Exposure' },
  { id: 'dashboard', label: 'Cases' },
  { id: 'ledger', label: 'Proof' },
  { id: 'profile', label: 'Vault' },
];
