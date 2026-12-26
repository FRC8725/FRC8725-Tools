/** 固定小數位；算不出來時顯示破折號。 */
export const fixed = (n, digits = 2) => (Number.isFinite(n) ? n.toFixed(digits) : '—');
export const signed = (n, digits = 2) => `${n >= 0 ? '+' : ''}${fixed(n, digits)}`;
export const MM_PER_IN = 25.4;
export const N_PER_LBF = 4.44822;
