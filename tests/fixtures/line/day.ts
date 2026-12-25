/** One local, fictional day shared by the drawing, list, closing view and week. */
export const today = '2026-12-23';
export const zone = 'Asia/Kolkata';
export const at = (hour: string, date = today) => date + 'T' + hour + ':00+05:30';
export const morning = at('09:20');

export const dayItems = [
  {key: 'step2', kind: 'block', title: 'Diagonalization', subject: 'Linear Algebra', minutes: 25,
    step: 2, steps: 3, study: true, at: at('09:15'), until: at('09:40')},
  {key: 'meeting', kind: 'block', title: 'Project meeting', at: at('15:00'), until: at('16:00'), minutes: 60},
  {key: 'step3', kind: 'block', title: 'Compactness', subject: 'Topology', step: 3,
    at: at('16:20'), until: at('17:05'), minutes: 45, study: true},
  {key: 'review', kind: 'cards', title: 'Review 14 cards', subject: 'Topology', topic: 'compactness', minutes: 6, sortAt: at('17:10')},
  {key: 'notebooks', kind: 'parcel', title: 'Notebooks', place: 'mailroom', until: at('18:00'), sortAt: at('18:00'), arrived: true},
  {key: 'seminar', kind: 'block', title: 'Topology seminar', subject: 'Topology', at: at('20:00'),
    until: at('21:00'), place: 'Room 327', minutes: 60},
  {key: 'electricity', kind: 'bill', title: 'Pay electricity', second: 'by Monday'},
  {key: 'project', kind: 'task', title: 'Answer the reading project', due: today, minutes: 10},
  {key: 'milk', kind: 'supply', title: 'Milk', left: 2, list: 'Friday'},
  {key: 'plan', kind: 'plan', title: 'Plan the day', minutes: 2, doneAt: at('08:05')},
  {key: 'notes', kind: 'task', title: 'Topology notes', subject: 'Topology', doneAt: at('08:20')},
  {key: 'library', kind: 'mail', title: 'Reply to the library', doneAt: at('08:52')},
  {key: 'reading', kind: 'block', title: 'Morning reading', doneAt: at('09:10')},
] as const;

export const nextDay = [
  {key: 'analysis', kind: 'block', title: 'Analysis problems', subject: 'Real Analysis',
    at: at('09:00', '2026-12-24'), until: at('09:50', '2026-12-24'), minutes: 50, study: true},
  {key: 'algebra', kind: 'block', title: 'Linear Algebra', subject: 'Linear Algebra',
    at: at('17:00', '2026-12-24'), until: at('19:00', '2026-12-24'), minutes: 120, study: true},
] as const;

export const openThoughts = [
  {key: 'assumption', kind: 'thought', title: 'Look at the lemma’s assumption again', second: 'Parked during focus'},
  {key: 'counterexample', kind: 'thought', title: 'A counterexample on the comb space', second: 'Parked in the seminar'},
] as const;

export const weekMinutes = [
  {day: '2026-12-17', secondary: 20, minutes: 20}, {day: '2026-12-18', minutes: 45}, {day: '2026-12-19', minutes: 0},
  {day: '2026-12-20', secondary: 5, minutes: 45}, {day: '2026-12-21', secondary: 45, minutes: 45}, {day: '2026-12-22', minutes: 35},
  {day: today, minutes: 15},
] as const;

export const dayStates = {
  morning: {now: morning, items: dayItems, current: 'step2', exam: {subject: 'Linear Algebra', date: '2026-12-26'}},
  afternoon: {now: at('17:15'), current: 'review', due: {title: 'Problem set 6', date: '2026-12-25', left: 2, total: 5}},
  evening: {now: at('21:10'), thoughts: openThoughts, tomorrow: nextDay},
  timer: {now: at('09:49'), endsAt: at('10:06'), seconds: 1002, minutes: 25},
  offline: {savedAt: at('09:02'), waiting: 3},
  question: {title: 'Seminar or dinner?', reason: 'Both are tonight.', count: 5},
  reading: {name: 'Claude', progress: 'Page 2 of 3, on covering spaces'},
  conflict: {key: 'seminar', device: 'iPad', here: at('20:00'), there: at('20:30')},
  cards: {name: 'Claude', day: '2026-12-22', count: 5, session: 'example-session'},
  targets: {focus: [35, 120], cards: [12, 20], practice: 1},
  list: {old: 6},
} as const;
