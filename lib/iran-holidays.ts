// Official Iranian public holidays (TSE / banking closed days) — pure, zero network.
// Prevents wasting BrsApi quota and prevents paper-trading fills on holiday frozen prices.
import { isoToJalali } from './jalali';

/** Fixed Solar Hijri (Jalali) public holidays: `${jm}-${jd}` */
const FIXED_SOLAR_HOLIDAYS = new Set([
  '1-1', '1-2', '1-3', '1-4', // Nowruz
  '1-12',                     // Islamic Republic Day
  '1-13',                     // Sizdah Bedar (Nature Day)
  '3-14', '3-15',             // 14–15 Khordad
  '11-22',                    // 22 Bahman
  '12-29',                    // Oil Nationalization Day
]);

/** Major Lunar Hijri public holidays in Iran (Gregorian ISO dates, 2025–2027 / 1404–1406) */
const LUNAR_HOLIDAYS_ISO = new Set([
  // 1404 (2025-2026)
  '2025-03-31', '2025-04-01', // Eid al-Fitr
  '2025-04-24',               // Imam Sadiq martyrdom
  '2025-06-06',               // Eid al-Adha
  '2025-06-14',               // Eid al-Ghadir
  '2025-07-05', '2025-07-06', // Tasua & Ashura
  '2025-08-14',               // Arbaeen
  '2025-08-22', '2025-08-24', // 28 Safar & Imam Reza
  '2025-09-01', '2025-09-10', // Imam Askari & Prophet Birthday
  '2025-11-24',               // Fatemiyeh
  '2026-01-03', '2026-01-17', '2026-02-04', // Imam Ali, Mab'ath, Mid-Sha'ban
  '2026-03-11',               // Imam Ali martyrdom
  // 1405 (2026-2027)
  '2026-03-20', '2026-03-21', // Eid al-Fitr
  '2026-04-13',               // Imam Sadiq martyrdom
  '2026-05-27',               // Eid al-Adha
  '2026-06-04',               // Eid al-Ghadir
  '2026-06-25', '2026-06-26', // Tasua & Ashura
  '2026-08-04',               // Arbaeen
  '2026-08-12', '2026-08-14', // 28 Safar & Imam Reza
  '2026-08-22', '2026-08-31', // Imam Askari & Prophet Birthday
  '2026-11-13',               // Fatemiyeh
  '2026-12-23', '2027-01-06', '2027-01-24', // Imam Ali, Mab'ath, Mid-Sha'ban
  '2027-02-28', '2027-03-10', '2027-03-11', // Imam Ali martyrdom & Eid al-Fitr
]);

/** Returns true when `iso` ('YYYY-MM-DD' Tehran calendar day) is an official Iranian public holiday. */
export function isIranHolidayIso(iso: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  if (LUNAR_HOLIDAYS_ISO.has(iso)) return true;
  try {
    const { jm, jd } = isoToJalali(iso);
    return FIXED_SOLAR_HOLIDAYS.has(`${jm}-${jd}`);
  } catch {
    return false;
  }
}
