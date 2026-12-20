/** V12 · VP21, VP22 (Q5, Q16): the sub-screens of Goals & habits and Mindful practice, as the frames v92-goals-* and
 *  v92-mindful-* draw them. Nothing is built behind them: each is data for ComingSoonScreens, every control off. */
export type Block =
  | {k: 'links'; left?: string; to?: string; right?: string; rightTo?: string}
  | {k: 'title'; eyebrow?: string; title: string; line?: string; right?: string; rightTo?: string}
  | {k: 'p'; text: string; muted?: boolean}
  | {k: 'art'; scene: 'L0975' | 'L0950' | 'L0124'}
  | {k: 'card'; title?: string; tone?: 'soft' | 'edge' | 'plain'; blocks: Block[]}
  | {k: 'field'; label: string; value?: string; kind?: 'input' | 'select' | 'area' | 'date'; hint?: string}
  | {k: 'pair'; fields: {label: string; value: string; kind?: 'input' | 'select'}[]}
  | {k: 'choices'; label?: string; options: string[]; selected: string[]; shape?: 'radio' | 'chip'}
  | {k: 'buttons'; items: {label: string; primary?: boolean}[]}
  | {k: 'actions'; items: string[]}
  | {k: 'kv'; rows: [string, string][]}
  | {k: 'entries'; rows: {value: string; line: string}[]}
  | {k: 'timeline'; rows: {time: string; head: string; text: string; quiet: string}[]}
  | {k: 'milestones'; rows: {state: string; title: string; line: string; earned?: boolean}[]}
  | {k: 'player'; time: string; of: string}
  | {k: 'rows'; rows: {title: string; line: string}[]}
  | {k: 'quote'; eyebrow: string; text: string}
  | {k: 'h'; text: string};

export interface PreviewScreen {
  bar: {title: string; sub: string; tier?: 'detail' | 'focus'; back: string};
  blocks: Block[];
}

const goal = (right = 'Goal detail', rightTo = '/goals/detail'): Block => ({k: 'links', left: 'Return to the proof', right, rightTo});

export const GOAL_SCREENS: Record<string, PreviewScreen> = {
  new: {bar: {title: 'Create a goal', sub: 'Goals and habits', back: '/goals'}, blocks: [
    {k: 'links', left: 'Goals & habits', right: 'Back', rightTo: '/goals'},
    {k: 'links', left: '▸ Choose a starting point'},
    {k: 'h', text: 'What will you practice?'},
    {k: 'card', tone: 'soft', blocks: [{k: 'field', label: 'Goal name', value: 'Return to the proof', kind: 'input'}]},
    {k: 'field', label: 'Measure', value: 'Focus time', kind: 'select'},
    {k: 'field', label: 'Focus label', value: 'Focused study', kind: 'input'},
    {k: 'h', text: 'Set the target'},
    {k: 'pair', fields: [{label: 'Comparison', value: 'At least', kind: 'select'}, {label: 'Target (min)', value: '20'}]},
    {k: 'field', label: 'Target period', value: 'Each planned day', kind: 'select'},
    {k: 'buttons', items: [{label: 'Create goal', primary: true}]},
  ]},
  detail: {bar: {title: 'Goal detail', sub: 'Goals and habits', back: '/goals'}, blocks: [
    {k: 'title', eyebrow: 'Goal detail', title: 'Return to the proof', line: 'Focus time · Focused study', right: 'All goals', rightTo: '/goals'},
    {k: 'card', tone: 'soft', blocks: [{k: 'p', muted: true, text: 'Next practice'}, {k: 'h', text: 'Fri, Dec 11 · 20 min'},
      {k: 'links', left: 'Choose for today'}]},
    {k: 'card', tone: 'edge', title: 'Last seven days', blocks: [
      {k: 'h', text: '2 of 3 planned days met'},
      {k: 'p', muted: true, text: 'Fr  Sa  Su  Mo  Tu  We  Th · In progress · Unscheduled · Met'},
      {k: 'buttons', items: [{label: 'Log practice', primary: true}]},
      {k: 'links', left: 'Activity log', to: '/goals/history'}]},
    {k: 'card', title: 'Practice plan', blocks: [{k: 'kv', rows: [['Practice target', '20 min per planned day']]},
      {k: 'links', left: 'Edit goal', to: '/goals/edit', right: 'Practice plan', rightTo: '/goals/plan'},
      {k: 'links', left: 'Weekly reflection', to: '/goals/review', right: 'Milestones', rightTo: '/goals/milestones'},
      {k: 'links', left: 'Tracking source', to: '/goals/sources', right: 'Manage goal', rightTo: '/goals/manage'}]},
  ]},
  edit: {bar: {title: 'Edit a goal', sub: 'Goals and habits', back: '/goals/detail'}, blocks: [
    {k: 'title', eyebrow: 'Goals & habits', title: 'Edit goal', right: 'Back', rightTo: '/goals/detail'},
    {k: 'h', text: 'What will you practice?'},
    {k: 'card', tone: 'soft', blocks: [{k: 'field', label: 'Goal name', value: 'Return to the proof', kind: 'input'}]},
    {k: 'p', muted: true, text: 'Focus time · Focused study'},
    {k: 'h', text: 'Set the target'},
    {k: 'pair', fields: [{label: 'Comparison', value: 'At least', kind: 'select'}, {label: 'Target (min)', value: '20'}]},
    {k: 'p', muted: true, text: 'Target applies on each planned day.'},
    {k: 'h', text: 'Intended outcome'},
    {k: 'field', label: 'What would this help you do? (optional)', value: 'Write the compactness proof unaided.', kind: 'input'},
    {k: 'p', muted: true, text: 'You can assess this separately in your weekly reflection. Daily target changes apply from today.'},
    {k: 'buttons', items: [{label: 'Save goal', primary: true}]},
  ]},
  plan: {bar: {title: 'Practice plan', sub: 'Goals and habits', back: '/goals/detail'}, blocks: [
    goal(),
    {k: 'card', title: 'Weekly schedule', blocks: [
      {k: 'choices', label: 'Practice days', options: ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'], selected: ['Mo', 'We', 'Fr'], shape: 'chip'},
      {k: 'field', label: 'When I… (optional)', value: 'After my first cup of tea', kind: 'input'},
      {k: 'field', label: 'I will… (optional)', value: 'Open my proof notebook', kind: 'input'},
      {k: 'field', label: 'If that falls through… (optional)', value: 'Try one step after lunch', kind: 'input'},
      {k: 'buttons', items: [{label: 'Save plan', primary: true}]}]},
    {k: 'card', title: 'Move one opportunity', blocks: [{k: 'field', label: 'Move this opportunity', value: 'Fri, Dec 11', kind: 'select'}]},
  ]},
  log: {bar: {title: 'Log practice', sub: 'Goals and habits', back: '/goals/detail'}, blocks: [
    goal(),
    {k: 'card', title: 'Practice entry', blocks: [
      {k: 'field', label: 'Date', value: '12/10/2026', kind: 'date'},
      {k: 'card', tone: 'soft', blocks: [{k: 'field', label: 'Amount to add (min)', kind: 'input'}]},
      {k: 'choices', label: 'Practice plan used', options: ['Open my proof notebook', 'Try one step after lunch'], selected: ['Open my proof notebook'], shape: 'radio'},
      {k: 'field', label: 'Note (optional)', kind: 'area', value: 'What would you like to remember?'},
      {k: 'p', muted: true, text: 'Source: your check-in. You choose what to record.'},
      {k: 'buttons', items: [{label: 'Save entry', primary: true}, {label: 'Cancel'}]}]},
  ]},
  history: {bar: {title: 'Activity log', sub: 'Goals and habits', back: '/goals/detail'}, blocks: [
    goal(),
    {k: 'card', title: 'Entries', blocks: [{k: 'entries', rows: [
      {value: '25 min', line: 'Wed, Dec 9 · Sample focus record'}, {value: '20 min', line: 'Mon, Dec 7 · Sample focus record'},
      {value: '15 min', line: 'Fri, Dec 4 · Sample focus record'}, {value: '22 min', line: 'Wed, Dec 2 · Sample focus record'}]}]},
    {k: 'actions', items: ['Log practice', 'Tracking source']},
  ]},
  sources: {bar: {title: 'Tracking source', sub: 'Goals and habits', back: '/goals/detail'}, blocks: [
    goal(),
    {k: 'card', title: 'Source and scope', blocks: [{k: 'kv', rows: [['Source', 'Focus timer'], ['Scope', 'Focused study'], ['Status', 'Manual check-ins only']]},
      {k: 'p', text: 'Elapsed minutes from a finished local focus session.'},
      {k: 'buttons', items: [{label: 'Enable local records', primary: true}]},
      {k: 'p', muted: true, text: 'This setting covers this goal on this device. Changing it preserves your existing entries.'}]},
    {k: 'card', title: 'Coverage', blocks: [
      {k: 'p', text: 'A finished session can be entered from its local record. Opening a timer adds no minutes.'},
      {k: 'p', muted: true, text: 'Missing data stays unverified. You can add a dated check-in yourself.'}, {k: 'links', left: 'Manual check-in'}]},
  ]},
  review: {bar: {title: 'Weekly reflection', sub: 'Goals and habits', back: '/goals/detail'}, blocks: [
    goal(),
    {k: 'card', title: 'Last seven days', blocks: [{k: 'kv', rows: [['Planned days met', '2 of 3'], ['Recorded amount', '60 min'], ['Additional practice days', '0']]},
      {k: 'links', left: 'Review entries', to: '/goals/history', right: 'Change plan', rightTo: '/goals/plan'}]},
    {k: 'h', text: 'Check the outcome'},
    {k: 'p', text: 'Write the compactness proof unaided.'},
    {k: 'field', label: 'How is the intended outcome going?', value: 'I haven’t checked yet', kind: 'select'},
    {k: 'field', label: 'What helped or got in the way? (optional)', kind: 'area', value: 'A cue, an interruption, or something to change'},
    {k: 'buttons', items: [{label: 'Save reflection', primary: true}]},
  ]},
  milestones: {bar: {title: 'Milestones', sub: 'Goals and habits', back: '/goals/detail'}, blocks: [
    {k: 'art', scene: 'L0975'},
    goal(),
    {k: 'h', text: 'This cycle'},
    {k: 'milestones', rows: [
      {state: 'Earned · Dec 2', title: 'First practice', line: 'Record a positive amount on one date.', earned: true},
      {state: 'Open', title: 'A week as planned', line: 'Choose a weekly goal and meet it with planned days of practice.'},
      {state: 'Earned · Dec 4', title: 'A return', line: 'Record qualifying practice again after at least one day away.', earned: true}]},
  ]},
  manage: {bar: {title: 'Manage goal', sub: 'Goals and habits', back: '/goals/detail'}, blocks: [
    goal(),
    {k: 'card', title: 'Practice schedule', blocks: [{k: 'kv', rows: [['Current status', 'Active'], ['Cycle began', 'Sat, Nov 21']]},
      {k: 'p', text: 'Paused days add no new opportunities. Existing work remains available.'}, {k: 'buttons', items: [{label: 'Pause goal'}]}]},
    {k: 'card', title: 'Milestone feedback', blocks: [{k: 'p', text: 'Private milestones are visible for this goal.'}, {k: 'buttons', items: [{label: 'Hide milestones'}]}]},
    {k: 'card', title: 'New cycle', blocks: [{k: 'p', text: 'Start a new count while keeping all earlier entries and reflections.'}, {k: 'buttons', items: [{label: 'Start a new cycle'}]}]},
  ]},
};

export const MINDFUL_SCREENS: Record<string, PreviewScreen> = {
  setup: {bar: {title: 'Prepare a practice', sub: 'Mindful practice', back: '/mindful'}, blocks: [
    {k: 'links', left: 'All practices', to: '/mindful'},
    {k: 'title', eyebrow: '1 min · Touch or sight', title: 'At your desk', line: 'Arrive at the desk before opening the next thing.'},
    {k: 'card', blocks: [{k: 'p', text: 'Choose a place to rest your hand, or a patch of light you can see. You can keep your eyes open throughout.'}]},
    {k: 'card', title: 'How to follow', blocks: [{k: 'p', muted: true, text: 'AI narration · Willow'}, {k: 'links', left: 'Voice & display', to: '/mindful/narration'}]},
    {k: 'actions', items: ['Open player', 'Read transcript']},
  ]},
  narration: {bar: {title: 'Narration settings', sub: 'Mindful practice', back: '/mindful/setup'}, blocks: [
    {k: 'links', left: 'Practice setup', to: '/mindful/setup'},
    {k: 'title', title: 'Voice & display', line: 'Hear a short sample before you begin.'},
    {k: 'card', blocks: [
      {k: 'choices', label: 'Guidance', options: ['AI narration', 'Silent'], selected: ['AI narration'], shape: 'radio'},
      {k: 'choices', label: 'AI voice', options: ['Willow', 'Cedar'], selected: ['Willow'], shape: 'radio'},
      {k: 'choices', label: 'Playback speed', options: ['0.85×', '1×', '1.15×'], selected: ['1×'], shape: 'radio'},
      {k: 'kv', rows: [['Voice volume', '70%']]}]},
    {k: 'card', title: 'Voice sample', blocks: [{k: 'p', muted: true, text: '“Let your hand rest somewhere easy. Feel the surface beneath it, or look for a patch of light nearby.”'}, {k: 'buttons', items: [{label: 'Preview voice'}]}]},
  ]},
  player: {bar: {title: 'Mindful practice', sub: 'Breathing · 5 min', tier: 'focus', back: '/mindful/setup'}, blocks: [
    {k: 'links', left: 'All practices', to: '/mindful'},
    {k: 'title', eyebrow: 'Practice player', title: 'At your desk'},
    {k: 'card', tone: 'soft', blocks: [{k: 'player', time: '0:00', of: 'of 1:00'}, {k: 'actions', items: ['Play practice', 'Practice setup']}]},
    {k: 'quote', eyebrow: 'Arrive', text: 'Let your hand rest somewhere easy. Feel the surface beneath it, or look for a patch of light nearby.'},
    {k: 'p', muted: true, text: 'Willow · AI voice · 1×'},
    {k: 'links', left: 'Voice & display', to: '/mindful/narration', right: 'Transcript', rightTo: '/mindful/transcript'},
  ]},
  paused: {bar: {title: 'Mindful practice', sub: 'Breathing · 5 min · Paused', tier: 'focus', back: '/mindful'}, blocks: [
    {k: 'links', left: 'All practices', to: '/mindful'},
    {k: 'title', title: 'No paused practice', line: 'Your place appears here when you pause a session.'},
    {k: 'card', title: 'Take a short pause', blocks: [{k: 'p', muted: true, text: 'Choose a practice and follow with voice or captions.'}, {k: 'buttons', items: [{label: 'Choose a practice', primary: true}]}]},
  ]},
  transcript: {bar: {title: 'Session transcript', sub: 'Mindful practice', back: '/mindful/setup'}, blocks: [
    {k: 'links', left: 'Practice setup', to: '/mindful/setup'},
    {k: 'title', title: 'Transcript', line: 'At your desk · 1 min at 1×'},
    {k: 'timeline', rows: [
      {time: '0:00', head: 'Arrive', text: 'Let your hand rest somewhere easy. Feel the surface beneath it, or look for a patch of light nearby.', quiet: '8 sec of quiet'},
      {time: '0:15', head: 'Find one detail', text: 'Notice one small detail. Perhaps the desk feels cool. Perhaps the light has a soft edge. Stay with whichever you choose.', quiet: '9 sec of quiet'},
      {time: '0:33', head: 'Come back', text: 'If a thought about your work comes along, let it pass for a moment. Your hand, or the light, is still here.', quiet: '8 sec of quiet'}]},
  ]},
  reflection: {bar: {title: 'Session reflection', sub: 'Mindful practice', back: '/mindful'}, blocks: [
    {k: 'links', left: 'All practices', to: '/mindful'},
    {k: 'p', muted: true, text: 'A place to keep one detail from your practice.'},
    {k: 'art', scene: 'L0950'},
    {k: 'card', title: 'What did you notice?', blocks: [{k: 'p', muted: true, text: 'A sound nearby, the feel of the desk, or the first thing you saw when you looked up. After a practice, you can leave yourself a private note here.'}, {k: 'buttons', items: [{label: 'Choose a practice', primary: true}]}]},
  ]},
  history: {bar: {title: 'Practice history', sub: 'Mindful practice', back: '/mindful'}, blocks: [
    {k: 'links', left: 'All practices', to: '/mindful'},
    {k: 'p', muted: true, text: 'Saved in this browser · India Standard Time'},
    {k: 'card', title: 'Your first practice starts here', blocks: [{k: 'p', muted: true, text: 'A session appears here when it ends. You can add a private note afterward.'}, {k: 'buttons', items: [{label: 'Choose a practice'}]}]},
  ]},
};
