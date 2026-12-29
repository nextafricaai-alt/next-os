// Everything the day screens need for one centre, loaded together so they always agree.
import { db, selectIn } from './db.js';
import { useLoad, dayIn, weekday, addDays } from './ui.js';

const group = (rows, key) => rows.reduce((m, r) => ((m[r[key]] ||= []).push(r), m), {});

export async function loadDay(centre) {
  const day = dayIn(centre.timezone);
  const at = ['centre_id', 'eq', centre.id];
  const [children, attendance, open, absences, checks, entries] = await Promise.all([
    db.select('children', { filters: [at, ['status', 'eq', 'enrolled']], order: 'first_name' }),
    db.select('attendance', { filters: [at, ['day', 'eq', day]], order: 'signed_in_at' }),
    db.select('attendance', { filters: [at, ['signed_out_at', 'is_null']] }),
    db.select('absences', { filters: [at, ['day', 'gte', addDays(day, -2)]], order: 'day' }),
    db.select('absences', { filters: [at, ['return_check', 'eq', true], ['return_checked_at', 'is_null']] }),
    db.select('daily_entries', { filters: [at, ['day', 'eq', day], ['voided_at', 'is_null']], order: 'at' }),
  ]);
  const ids = children.map((c) => c.id);
  const [allergies, contacts] = await Promise.all([
    selectIn('child_allergies', 'child_id', ids), selectIn('child_contacts', 'child_id', ids, { order: 'full_name' }),
  ]);
  const by = { att: group(attendance, 'child_id'), al: group(allergies, 'child_id'), ct: group(contacts, 'child_id'), en: group(entries, 'child_id'),
    ab: Object.fromEntries(absences.filter((a) => a.day === day).map((a) => [a.child_id, a])) };
  const stale = open.filter((a) => a.day !== day);
  const list = children.map((c) => {
    const visits = by.att[c.id] || [];
    const visit = visits[visits.length - 1];
    const expected = c.attend_days.includes(weekday(day)) && (!c.start_date || c.start_date <= day);
    return { ...c, visit, expected, absence: by.ab[c.id], allergies: by.al[c.id] || [], contacts: by.ct[c.id] || [], entries: by.en[c.id] || [],
      stale: stale.find((a) => a.child_id === c.id), returnCheck: checks.find((a) => a.child_id === c.id),
      state: visit && !visit.signed_out_at ? 'in' : visit ? 'left' : by.ab[c.id] ? 'absent' : expected ? 'due' : 'off' };
  });
  return { day, list, absences };
}
export const useDay = (centre) => useLoad(() => loadDay(centre), [centre.id]);
export const lastOf = (c, kind) => c.entries.filter((e) => e.kind === kind).pop();
export const asleep = (c) => c.entries.find((e) => e.kind === 'nap' && !e.ended_at);

export const MEALS = [['breakfast', 'Breakfast'], ['morning_snack', 'Morning snack'], ['lunch', 'Lunch'], ['afternoon_snack', 'Afternoon snack']];
export const ATE = [['all', 'All'], ['most', 'Most'], ['some', 'Some'], ['little', 'A little'], ['none', 'None']];
export const KINDS = { meal: 'Meal', bottle: 'Bottle', nap: 'Nap', nappy: 'Nappy / toilet', activity: 'Activity', health: 'Health', character: 'Character', note: 'Note' };
export const REASONS = [['illness', 'Illness'], ['family', 'Family reason'], ['travel', 'Travel'], ['other', 'Other'], ['unreachable', 'Could not reach the family']];
const label = (pairs, key) => (pairs.find(([k]) => k === key) || [])[1] || key;
export const reasonText = (a) => label(REASONS, a.reason) + (a.symptom ? `: ${a.symptom}` : '');
export function entryText(e, time) {
  const d = e.details || {};
  const main = { meal: () => `${label(MEALS, d.meal)}: ate ${label(ATE, d.ate).toLowerCase()}${d.served ? ` (${d.served})` : ''}`,
    bottle: () => `${d.taken_ml} ml taken${d.offered_ml ? ` of ${d.offered_ml}` : ''}`,
    nap: () => e.ended_at ? `Slept until ${time(e.ended_at)}${d.quality ? `, ${d.quality}` : ''}` : 'Asleep now',
    nappy: () => d.state[0].toUpperCase() + d.state.slice(1) }[e.kind];
  return [main && main(), e.note].filter(Boolean).join('. ');
}
