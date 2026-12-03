/** @vitest-environment happy-dom */
/**
 * The club's Notion formulas and rollups, with the sample rows and the
 * results Notion's export shows for them (read from Notion on 2026-12-03),
 * and the two corrections the conversion applies (design doc section 6.5).
 */
import 'fake-indexeddb/auto';

import {
  DatabaseBlockDataSource,
  type PropertyMetaConfig,
} from '@blocksuite/affine/blocks/database';
import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

import {
  addRelation,
  createDatabase,
  createWorkspace,
  type Database,
  jsonValue,
  stringValue,
} from '../../__tests__/fixture';
import { relationData } from '../../relation/define';
import { showOnTarget } from '../../relation/settings-menu';
import {
  relationMirrorPropertyConfig,
  relationPropertyConfig,
} from '../../relation/view';
import type { RollupFn } from '../../rollup/aggregate';
import { setRollupData } from '../../rollup/settings-menu';
import { rollupPropertyConfig } from '../../rollup/view';
import { prepareExpression } from '../define';
import { formulaPropertyConfig } from '../view';

const presets: PropertyMetaConfig<string, any, any, any>[] = [
  relationPropertyConfig,
  relationMirrorPropertyConfig,
  rollupPropertyConfig,
  formulaPropertyConfig,
];

beforeAll(() => {
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => {
    callback();
    return 0;
  });
});

beforeEach(() => {
  DatabaseBlockDataSource.externalProperties.value = presets;
});

const day = (y: number, m: number, d: number) =>
  new Date(y, m - 1, d).getTime();

function add(db: Database, type: string, name: string) {
  return db.ds.propertyAdd('end', { type, name })!;
}

function formula(
  db: Database,
  name: string,
  source: string,
  format?: 'percent'
) {
  const id = add(db, 'x-formula', name);
  const result = prepareExpression(db.ds, id, source);
  if (!result.ok) throw new Error(`${name}: ${result.message}`);
  db.ds.propertyDataSet(id, { expression: result.expression, format });
  return id;
}

function rollup(
  db: Database,
  name: string,
  relationPropertyId: string,
  targetPropertyId: string,
  fn: RollupFn = 'show_original'
) {
  const id = add(db, 'x-rollup', name);
  setRollupData(db.ds, id, { relationPropertyId, targetPropertyId, fn });
  return id;
}

function relation(owner: Database, target: Database, name: string) {
  const id = addRelation(owner, target);
  owner.ds.propertyNameSet(id, name);
  return id;
}

/** Shows `relationId` on its target as a mirror column named `name`. */
function mirror(
  owner: Database,
  relationId: string,
  target: Database,
  name: string
) {
  showOnTarget(owner.ds, relationId);
  const id = relationData(
    owner.ds.propertyDataGet(relationId)
  ).mirrorPropertyId!;
  target.ds.propertyNameSet(id, name);
  return id;
}

const set = (db: Database, row: string, id: string, value: unknown) =>
  db.ds.cellValueChange(row, id, value);

const titleColumn = (db: Database) => db.ds.properties$.value[0];

/** The club's five databases, as far as the formulas and rollups need them. */
function club() {
  const workspace = createWorkspace();
  const events = createDatabase(workspace, 'events', [
    '2026-11 November 19th',
    '2026-08 August 20th',
    '2026-07 July 16th',
    '2026-06 June 25th',
    '2026-05 May 21',
    '2025-04 April',
    '2024-04 April',
    '2026-09 September 17th',
    '2025-06 June',
  ]);
  const [nov, aug, jul, jun, may, apr25, apr24, sep, jun25] = events.rows;
  const attendees = add(events, 'number', 'Attendees');
  const rsvps = add(events, 'number', 'RSVPs');
  const meetup = add(events, 'number', 'Meetup.com RSVPs');
  const eventDate = add(events, 'date', 'Date');
  // Only Meetup.com RSVPs is ever empty on its own; September has no numbers.
  for (const [row, a, r, m] of [
    [nov, 19, 29, undefined],
    [aug, 26, 21, undefined],
    [jul, 37, 4, undefined],
    [jun25, 25, 31, 0],
    [jun, 38, 30, 23],
  ] as const) {
    set(events, row, attendees, a);
    set(events, row, rsvps, r);
    if (m != null) set(events, row, meetup, m);
  }
  for (const [row, date] of [
    [nov, day(2026, 11, 19)],
    [jun, day(2026, 6, 25)],
    [may, day(2026, 5, 21)],
    [apr24, day(2024, 4, 18)],
  ] as const) {
    set(events, row, eventDate, date);
  }
  // Notion's token still says "Registrations"; the property is RSVPs now.
  const showingUp = formula(
    events,
    'Showing Up',
    'divide(round(multiply(divide(prop("Attendees"), prop("RSVPs") + prop("Meetup.com RSVPs")), 100)), 100)',
    'percent'
  );
  const summary = formula(
    events,
    'Summary',
    'round(prop("Showing Up") * 100) + "% (" + prop("Attendees") + " out of " + (prop("RSVPs") + prop("Meetup.com RSVPs")) + ")"'
  );

  const speakers = createDatabase(workspace, 'speakers', [
    'Dan Zabrotski',
    'David Blass',
    'Kate Powell',
    'Clark Jacobsohn',
    'Josh Goldberg',
  ]);
  const [dan, david, kate, clark, josh] = speakers.rows;

  const talks = createDatabase(workspace, 'talks', [
    'How to Import the Wrong Dependency',
    "What's New in TypeScript 6.0",
    "What's New in TypeScript 6.0",
    '"Authorization Is the Missing Type System  Most backend authorization is ..."',
    '(Arktype 2 announcement)',
    "It's Dangerous to Go to Runtime! Take Your (Ark)Types",
    '(Linux Foundation?)',
  ]);
  const [importTalk, ts6a, ts6b, auth, arktype, runtime, linux] = talks.rows;
  const talkEvent = relation(talks, events, '🎫 Event');
  const talkSpeakers = relation(talks, speakers, '👪 Speaker(s)');
  const status = add(talks, 'select', 'Status');
  talks.ds.propertyDataSet(status, {
    options: ['Potential', 'Confirmed', 'Declined', 'Dropped'].map(value => ({
      id: value.toLowerCase(),
      value,
      color: 'grey',
    })),
  });
  for (const [row, event, speaker, state] of [
    [importTalk, jun, clark, 'confirmed'],
    [ts6a, jun, josh, 'confirmed'],
    [ts6b, may, josh, 'confirmed'],
    [auth, nov, dan, 'confirmed'],
    [arktype, apr25, david, 'potential'],
    [runtime, apr24, david, 'confirmed'],
    [linux, undefined, kate, 'declined'],
  ] as const) {
    set(talks, row, talkEvent, event ? [event] : []);
    set(talks, row, talkSpeakers, [speaker]);
    set(talks, row, status, state);
  }
  const talkDate = formula(
    talks,
    'Date',
    'prop("🎫 Event").map(current.prop("Date")).sort().first()'
  );
  const eventTalks = mirror(talks, talkEvent, events, 'Talks');
  const eventSpeakers = rollup(events, 'Speakers', eventTalks, talkSpeakers);

  const speakerTalks = mirror(talks, talkSpeakers, speakers, 'Talk(s)');
  const speakerEvents = rollup(speakers, 'Event(s)', speakerTalks, talkEvent);
  return {
    workspace,
    events,
    talks,
    speakers,
    rows: {
      nov,
      aug,
      jul,
      jun,
      sep,
      jun25,
      dan,
      david,
      kate,
      josh,
      importTalk,
      ts6a,
      ts6b,
    },
    ids: {
      showingUp,
      summary,
      talkDate,
      eventSpeakers,
      speakerTalks,
      speakerEvents,
      status,
    },
  };
}

describe("the club's Notion formulas", () => {
  test('Events / Meetups: Showing Up, with an empty Meetup.com RSVPs counting as 0', () => {
    const { events, rows, ids } = club();
    const cases = [
      [rows.nov, 0.66, '66%'],
      [rows.aug, 1.24, '124%'],
      [rows.jul, 9.25, '925%'],
      [rows.jun25, 0.81, '81%'],
      [rows.sep, null, ''],
    ] as const;
    for (const [row, json, text] of cases) {
      expect(jsonValue(events, row, ids.showingUp)).toBe(json);
      expect(stringValue(events, row, ids.showingUp)).toBe(text);
    }
    expect(events.ds.propertyDataTypeGet(ids.showingUp)?.name).toBe('Number');
  });

  test('Events / Meetups: Summary reads the Showing Up formula', () => {
    const { events, rows, ids } = club();
    expect(stringValue(events, rows.nov, ids.summary)).toBe(
      '66% (19 out of 29)'
    );
    expect(stringValue(events, rows.aug, ids.summary)).toBe(
      '124% (26 out of 21)'
    );
    expect(stringValue(events, rows.jul, ids.summary)).toBe(
      '925% (37 out of 4)'
    );
    expect(stringValue(events, rows.jun25, ids.summary)).toBe(
      '81% (25 out of 31)'
    );
    expect(stringValue(events, rows.jun, ids.summary)).toBe(
      '72% (38 out of 53)'
    );
    // Every input empty: Notion shows the whole Summary empty.
    expect(stringValue(events, rows.sep, ids.summary)).toBe('');
  });

  test('Summary written with format() is empty for an event with no numbers', () => {
    const { events, rows } = club();
    const formatted = formula(
      events,
      'Summary (format)',
      'format(round(prop("Showing Up") * 100)) + "% (" + format(prop("Attendees")) + " out of " + format(prop("RSVPs") + prop("Meetup.com RSVPs")) + ")"'
    );
    expect(stringValue(events, rows.nov, formatted)).toBe('66% (19 out of 29)');
    expect(stringValue(events, rows.sep, formatted)).toBe('');
  });

  test('Talks: Date maps the related events to their dates', () => {
    const { talks, rows, ids } = club();
    expect(stringValue(talks, rows.importTalk, ids.talkDate)).toBe(
      'June 25, 2026'
    );
    expect(stringValue(talks, rows.ts6a, ids.talkDate)).toBe('June 25, 2026');
    expect(stringValue(talks, rows.ts6b, ids.talkDate)).toBe('May 21, 2026');
    expect(talks.ds.propertyDataTypeGet(ids.talkDate)?.name).toBe('Date');
  });

  test('Speakers: Last Spoke maps over the Event(s) rollup (earliest, as in Notion)', () => {
    const { speakers, rows, ids } = club();
    const lastSpoke = formula(
      speakers,
      'Last Spoke',
      'prop("Event(s)").map(current.prop("Date")).sort().first()'
    );
    expect(stringValue(speakers, rows.dan, ids.speakerEvents)).toBe(
      '2026-11 November 19th'
    );
    expect(stringValue(speakers, rows.david, ids.speakerEvents)).toBe(
      '2025-04 April, 2024-04 April'
    );
    expect(stringValue(speakers, rows.kate, ids.speakerEvents)).toBe('');
    expect(stringValue(speakers, rows.dan, lastSpoke)).toBe(
      'November 19, 2026'
    );
    expect(stringValue(speakers, rows.david, lastSpoke)).toBe('April 18, 2024');
    expect(stringValue(speakers, rows.kate, lastSpoke)).toBe('');
    expect(stringValue(speakers, rows.josh, lastSpoke)).toBe('May 21, 2026');
    expect(speakers.ds.propertyDataTypeGet(lastSpoke)?.name).toBe('Date');
  });

  test('Speakers: Status Formula over the Status rollup of talk titles', () => {
    const { speakers, talks, rows, ids } = club();
    const status = rollup(
      speakers,
      'Status',
      ids.speakerTalks,
      titleColumn(talks)
    );
    const statusFormula = formula(
      speakers,
      'Status Formula',
      'if(equal(first(prop("Status")), "Potential"), "a1-" + first(prop("Status")), if(includes(["Declined", "Dropped"], first(prop("Status"))), "z2" + first(prop("Status")), first(prop("Status"))))'
    );
    expect(stringValue(speakers, rows.david, status)).toBe(
      "(Arktype 2 announcement), It's Dangerous to Go to Runtime! Take Your (Ark)Types"
    );
    expect(stringValue(speakers, rows.kate, status)).toBe(
      '(Linux Foundation?)'
    );
    expect(stringValue(speakers, rows.dan, statusFormula)).toBe(
      '"Authorization Is the Missing Type System  Most backend authorization is ..."'
    );
    expect(stringValue(speakers, rows.david, statusFormula)).toBe(
      '(Arktype 2 announcement)'
    );
    expect(stringValue(speakers, rows.kate, statusFormula)).toBe(
      '(Linux Foundation?)'
    );
  });

  test("Events / Meetups: the Speakers rollup shows the talks' speakers", () => {
    const { events, rows, ids } = club();
    expect(stringValue(events, rows.jun, ids.eventSpeakers)).toBe(
      'Clark Jacobsohn, Josh Goldberg'
    );
    expect(stringValue(events, rows.nov, ids.eventSpeakers)).toBe(
      'Dan Zabrotski'
    );
  });

  test('Meeting Notes: Event RSVP Rate rolls up the Summary formula', () => {
    const { workspace, events, rows, ids } = club();
    const notes = createDatabase(workspace, 'notes', [
      'Regular Meeting: Oct 30th',
      'Regular Meeting: September 4th, 2026',
    ]);
    const noteEvent = relation(notes, events, '🎫 Event');
    set(notes, notes.rows[0], noteEvent, [rows.nov]);
    set(notes, notes.rows[1], noteEvent, [rows.sep]);
    const rate = rollup(notes, 'Event RSVP Rate', noteEvent, ids.summary);
    expect(stringValue(notes, notes.rows[0], rate)).toBe('66% (19 out of 29)');
    expect(stringValue(notes, notes.rows[1], rate)).toBe('');
  });

  test('Sponsorships: Received rolls up the tracked income amounts', () => {
    const workspace = createWorkspace();
    const expenses = createDatabase(workspace, 'expenses', [
      'Deno sponsorship for April 2024 event',
      'Warp sponsorship for February 2025 event',
    ]);
    const amount = add(expenses, 'number', 'Amount');
    set(expenses, expenses.rows[0], amount, 500);
    set(expenses, expenses.rows[1], amount, 515);
    const sponsorships = createDatabase(workspace, 'sponsorships', [
      'Deno 2024',
      'Warp 2025',
    ]);
    const income = relation(sponsorships, expenses, 'Tracked Income');
    set(sponsorships, sponsorships.rows[0], income, [expenses.rows[0]]);
    set(sponsorships, sponsorships.rows[1], income, [expenses.rows[1]]);
    const received = rollup(sponsorships, 'Received', income, amount);
    expect(stringValue(sponsorships, sponsorships.rows[0], received)).toBe(
      '500'
    );
    expect(stringValue(sponsorships, sponsorships.rows[1], received)).toBe(
      '515'
    );
  });
});

describe('the corrected conversions (design doc section 6.5)', () => {
  test('Last Spoke takes the latest dated event', () => {
    const { speakers, rows } = club();
    const lastSpoke = formula(
      speakers,
      'Last Spoke',
      'prop("Event(s)").map(current.prop("Date")).filter(!empty(current)).sort().last()'
    );
    expect(stringValue(speakers, rows.josh, lastSpoke)).toBe('June 25, 2026');
    expect(stringValue(speakers, rows.dan, lastSpoke)).toBe(
      'November 19, 2026'
    );
    expect(stringValue(speakers, rows.david, lastSpoke)).toBe('April 18, 2024');
    expect(stringValue(speakers, rows.kate, lastSpoke)).toBe('');
  });

  test('Status rolls up the talk Status, so Status Formula reaches every branch', () => {
    const { speakers, rows, ids } = club();
    const status = rollup(speakers, 'Status', ids.speakerTalks, ids.status);
    const statusFormula = formula(
      speakers,
      'Status Formula',
      'if(equal(first(prop("Status")), "Potential"), "a1-" + first(prop("Status")), if(includes(["Declined", "Dropped"], first(prop("Status"))), "z2" + first(prop("Status")), first(prop("Status"))))'
    );
    expect(stringValue(speakers, rows.david, status)).toBe(
      'Potential, Confirmed'
    );
    expect(stringValue(speakers, rows.david, statusFormula)).toBe(
      'a1-Potential'
    );
    expect(stringValue(speakers, rows.kate, statusFormula)).toBe('z2Declined');
    expect(stringValue(speakers, rows.dan, statusFormula)).toBe('Confirmed');
  });
});
