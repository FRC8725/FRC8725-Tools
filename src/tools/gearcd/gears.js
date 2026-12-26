// 齒輪中心距：PD = N ÷ DP（英吋），中心距 = (PD1 + PD2) ÷ 2 + 額外間隙
// 來源：WCP「Gears」文件（CC = PD1/2 + PD2/2 + Extra，標準 +0.0015″～0.003″）、
// Team 401 機構文件（通常加 0.003″）、REV DUO「Gears Advanced」（CCD = PD1/2 + PD2/2）。
// 外徑 OD = (N + 2) ÷ DP（全齒深標準齒形）。
export function gearCenter(n1, n2, dp, extraIn) {
  const pd1 = n1 / dp, pd2 = n2 / dp;
  const exact = (pd1 + pd2) / 2;
  return { pd1, pd2, od1: (n1 + 2) / dp, od2: (n2 + 2) / dp, exact, withExtra: exact + extraIn };
}
