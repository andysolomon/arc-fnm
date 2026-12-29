/**
 * A play-by-play Friday written out as chart sources for arc-sport-chart.
 *
 * This module draws nothing. Each function returns one JSON object in the
 * format the chart tool reads (`"chart"` names the kind), and the tool turns
 * it into a page, a picture or a film. Every number is counted from the
 * engine's log of the game, so a recap cannot disagree with the final score
 * on Match Day.
 *
 * The Football Program is always the first side. The engine calls it the home
 * team whichever stadium the scenario names, so nothing here says home or away.
 *
 * Canonical Week 8 has no log: its Match Day is scripted in `matchDay.ts`.
 */

import {
  nonCanonicalFridayLog,
  usesPlayByPlayFriday,
  type FridayDrive,
  type FridayDriveEndReason,
  type FridayGameLog,
  type FridayPlay,
} from './playByPlayFriday.ts';
import type { WeekScenario, WeekState } from './types.ts';

/** One chart, or one story of charts, as arc-sport-chart reads it. */
export type ChartSource = { readonly chart: string } & Readonly<
  Record<string, unknown>
>;

export interface FridayRecapInput {
  readonly log: FridayGameLog;
  readonly scenario: WeekScenario;
}

interface Side {
  readonly id: string;
  readonly name: string;
}

interface Period {
  readonly name: string;
  /** Seconds the period lasts, and the second of the game it starts at. */
  readonly length: number;
  readonly start: number;
  /** One past the index of the period's last play. */
  endIndex: number;
}

interface Timing {
  readonly periods: readonly Period[];
  /** Seconds from the opening kickoff to each play's start. */
  readonly times: readonly number[];
  readonly total: number;
}

/** The engine's clock: twelve-minute quarters and five-minute overtimes. */
export const QUARTER_SECONDS = 720;
export const OVERTIME_SECONDS = 300;

const BRAND = 'Friday Night Manager';
/** The game never happened, and every chart of it says so. */
const SIMULATED = 'Simulated game';

function abbreviation(name: string): string {
  return (name.trim().slice(0, 3) || 'TM').toUpperCase();
}

/**
 * The two sides, the Football Program first.
 *
 * A short name is the first three letters. Two schools whose names start
 * alike would get the same one, and a chart has to tell them apart, so those
 * take two letters and the initial of their last word.
 */
export function fridaySides(scenario: WeekScenario): readonly [Side, Side] {
  const names = [scenario.program.school, scenario.opponent.name] as const;
  let ids = names.map(abbreviation);
  if (ids[0] === ids[1]) {
    ids = names.map((name) => {
      const words = name.trim().split(/\s+/);
      const last = words[words.length - 1] ?? '';
      return (name.trim().slice(0, 2) + last.slice(0, 1)).toUpperCase();
    });
  }
  const [programId, opponentId] =
    ids[0] === ids[1] ? ['US', 'THEM'] : [ids[0] ?? 'US', ids[1] ?? 'THEM'];
  return [
    { id: programId, name: names[0].trim() || programId },
    { id: opponentId, name: names[1].trim() || opponentId },
  ];
}

function allPlays(log: FridayGameLog): FridayPlay[] {
  return log.drives.flatMap((drive) => drive.plays);
}

/** A play a penalty wiped out stays in the log and counts for nothing. */
function stands(play: FridayPlay): boolean {
  return play.penalty?.negatesPlay !== true;
}

interface Score {
  readonly program: number;
  readonly opponent: number;
}

/**
 * The score after the first `count` plays.
 *
 * `pointsScored` belongs to the offense. A safety and a return for a
 * touchdown score for the defense, and the engine writes those as
 * `defensivePoints`.
 */
function scoreAfter(
  log: FridayGameLog,
  plays: readonly FridayPlay[],
  count: number,
): Score {
  let program = 0;
  let opponent = 0;
  for (const play of plays.slice(0, count)) {
    if (!stands(play)) continue;
    if (play.isScoring) {
      if (play.offenseTeamId === log.homeTeamId) program += play.pointsScored;
      else opponent += play.pointsScored;
    }
    if (play.defensivePoints) {
      if (play.defenseTeamId === log.homeTeamId)
        program += play.defensivePoints;
      else opponent += play.defensivePoints;
    }
  }
  return { program, opponent };
}

function periodName(index: number): string {
  if (index < 4) return `Q${index + 1}`;
  return index === 4 ? 'OT' : `${index - 3}OT`;
}

/**
 * When each play began, counted from the opening kickoff.
 *
 * The engine numbers every overtime period as quarter 5 and restarts its
 * clock, so a new period is a new quarter number or a clock that went back up.
 */
function timingOf(plays: readonly FridayPlay[]): Timing {
  const periods: Period[] = [];
  const times: number[] = [];

  const open = (quarter: number) => {
    const before = periods[periods.length - 1];
    periods.push({
      name: periodName(periods.length),
      length: quarter > 4 ? OVERTIME_SECONDS : QUARTER_SECONDS,
      start: before ? before.start + before.length : 0,
      endIndex: times.length,
    });
  };

  let previous: FridayPlay | undefined;
  for (const play of plays) {
    const newPeriod =
      !previous ||
      play.quarter !== previous.quarter ||
      (play.quarter > 4 && play.clockSeconds > previous.clockSeconds);
    if (newPeriod) {
      // A quarter nobody snapped the ball in still takes its time.
      for (let q = previous ? previous.quarter + 1 : 1; q < play.quarter; q++)
        open(q);
      open(play.quarter);
    }
    const period = periods[periods.length - 1];
    if (!period) continue;
    const into = Math.max(
      0,
      Math.min(period.length, period.length - play.clockSeconds),
    );
    // Time never runs backwards on a chart, whatever a clock in the log says.
    times.push(Math.max(times[times.length - 1] ?? 0, period.start + into));
    period.endIndex = times.length;
    previous = play;
  }
  // Regulation is four quarters even when the log stops short of them.
  for (let q = periods.length + 1; q <= 4; q++) open(q);

  const last = periods[periods.length - 1];
  return { periods, times, total: last ? last.start + last.length : 0 };
}

function weekLabel(scenario: WeekScenario): string {
  return `Week ${scenario.weekNumber}`;
}

function noteOf(scenario: WeekScenario, text = ''): string {
  const context = `${weekLabel(scenario)}. ${SIMULATED}.`;
  return text ? `${context} ${text}` : context;
}

/** The score by quarter, with every overtime period as its own column. */
export function scoreByQuarterSource(input: FridayRecapInput): ChartSource {
  const { log, scenario } = input;
  const plays = allPlays(log);
  const [program, opponent] = fridaySides(scenario);
  const { periods } = timingOf(plays);
  const final = scoreAfter(log, plays, plays.length);

  const programValues: number[] = [];
  const opponentValues: number[] = [];
  let before: Score = { program: 0, opponent: 0 };
  for (const period of periods) {
    const after = scoreAfter(log, plays, period.endIndex);
    programValues.push(after.program - before.program);
    opponentValues.push(after.opponent - before.opponent);
    before = after;
  }

  return {
    chart: 'periods',
    title: `${program.name} ${final.program}, ${opponent.name} ${final.opponent}`,
    note: noteOf(scenario),
    sides: [program, opponent],
    periods: periods.map((period) => period.name),
    scores: [
      { side: program.id, values: programValues, total: final.program },
      { side: opponent.id, values: opponentValues, total: final.opponent },
    ],
  };
}

const SCORE_SHAPES = {
  Touchdown: 'star',
  'Field goal': 'dot',
  Safety: 'diamond',
} as const;

type ScoreKind = keyof typeof SCORE_SHAPES;

function scoreKind(play: FridayPlay): ScoreKind {
  if (play.playType === 'field_goal') return 'Field goal';
  if (play.playType === 'safety' || play.defensivePoints === 2) return 'Safety';
  return 'Touchdown';
}

const TRY_PLAY_TYPES: ReadonlySet<string> = new Set([
  'extra_point',
  'two_point_convert',
]);

/** A lead chart's scale ends on a whole number of touchdowns. */
const TOUCHDOWN = 7;

/**
 * The Football Program's lead through the game, with each score marked.
 *
 * The engine has no chance-to-win model, so this is the plain margin: above
 * the middle line the Football Program leads, below it the opponent does. The
 * line steps at each score and holds until the next.
 */
export function leadSource(input: FridayRecapInput): ChartSource {
  const { log, scenario } = input;
  const plays = allPlays(log);
  const [program, opponent] = fridaySides(scenario);
  const { periods, times, total } = timingOf(plays);

  const points: Array<{ t: number; value: number }> = [{ t: 0, value: 0 }];
  // A score is marked where it happened and labelled with the score it made.
  // The try after a touchdown is part of that touchdown, so it only updates
  // the label.
  const moments: Array<{
    t: number;
    side: string;
    result: ScoreKind;
    label: string;
  }> = [];
  let before: Score = { program: 0, opponent: 0 };
  plays.forEach((play, i) => {
    const after = scoreAfter(log, plays, i + 1);
    const programScored = after.program !== before.program;
    if (programScored || after.opponent !== before.opponent) {
      const t = times[i] ?? total;
      const label = `${after.program}-${after.opponent}`;
      points.push({ t, value: after.program - after.opponent });
      const previous = moments[moments.length - 1];
      if (TRY_PLAY_TYPES.has(play.playType) && previous) {
        previous.label = label;
      } else {
        moments.push({
          t,
          side: programScored ? program.id : opponent.id,
          result: scoreKind(play),
          label,
        });
      }
    }
    before = after;
  });
  points.push({ t: total, value: before.program - before.opponent });

  const widest = Math.max(...points.map((point) => Math.abs(point.value)));
  const reach = Math.max(1, Math.ceil(widest / TOUCHDOWN)) * TOUCHDOWN;

  return {
    chart: 'timeline',
    title: `${program.name}'s lead`,
    note: noteOf(
      scenario,
      `Points ahead, or behind under the line. Each mark is a score, with ${program.id}-${opponent.id} after it.`,
    ),
    sides: [program, opponent],
    baseline: 0,
    range: [-reach, reach],
    step: true,
    periods: periods.map(({ name, length }) => ({ name, length })),
    shapes: SCORE_SHAPES,
    series: [{ side: program.id, name: `${program.name}'s lead`, points }],
    moments,
  };
}

interface TeamNumbers {
  pass: number;
  rush: number;
  first: number;
  turnovers: number;
  plays: number;
  /** `null` when the engine did not count flags, which is not a clean game. */
  penalties: number | null;
  penaltyYards: number | null;
}

/** A snap that used a down. A timeout is not a play and a kick is not from scrimmage. */
const SCRIMMAGE_PLAY_TYPES: ReadonlySet<string> = new Set([
  'rush',
  'pass_complete',
  'pass_incomplete',
  'sack',
  'interception',
  'kneel',
  'spike',
]);

/**
 * Did the engine count flags in this game? The gate it recorded is the
 * answer: a game played with penalties on that drew none is a clean game.
 */
function countsPenalties(log: FridayGameLog): boolean {
  if (log.features !== undefined) return log.features.penalties === true;
  return allPlays(log).some((play) => play.penalty !== undefined);
}

function teamNumbers(log: FridayGameLog): readonly [TeamNumbers, TeamNumbers] {
  const counted = countsPenalties(log);
  const empty = (): TeamNumbers => ({
    pass: 0,
    rush: 0,
    first: 0,
    turnovers: 0,
    plays: 0,
    penalties: counted ? 0 : null,
    penaltyYards: counted ? 0 : null,
  });
  const program = empty();
  const opponent = empty();

  for (const play of allPlays(log)) {
    // A flag is charged to whoever committed it, which may be the defense.
    const flag = play.penalty;
    if (flag?.accepted) {
      const offender = flag.onOffense ? play.offenseTeamId : play.defenseTeamId;
      const line = offender === log.homeTeamId ? program : opponent;
      if (line.penalties !== null) line.penalties += 1;
      if (line.penaltyYards !== null) line.penaltyYards += flag.yards;
    }
    if (!stands(play)) continue;

    const line = play.offenseTeamId === log.homeTeamId ? program : opponent;
    const type = play.playType;
    if (type === 'pass_complete' || type === 'sack')
      line.pass += play.yardsGained;
    else if (type === 'rush' && !play.isTurnover) line.rush += play.yardsGained;
    if (play.isTurnover) line.turnovers += 1;
    if (
      (type === 'rush' || type === 'pass_complete') &&
      play.yardsGained >= play.distance
    )
      line.first += 1;
    if (SCRIMMAGE_PLAY_TYPES.has(type)) line.plays += 1;
  }
  return [program, opponent];
}

/** The two teams' numbers as bars, one side against the other. */
export function teamNumbersSource(input: FridayRecapInput): ChartSource {
  const { log, scenario } = input;
  const [program, opponent] = fridaySides(scenario);
  const [ours, theirs] = teamNumbers(log);

  const rows: ReadonlyArray<{
    name: string;
    values: readonly [number | null, number | null];
  }> = [
    {
      name: 'Total yards',
      values: [ours.pass + ours.rush, theirs.pass + theirs.rush],
    },
    { name: 'Passing yards', values: [ours.pass, theirs.pass] },
    { name: 'Rushing yards', values: [ours.rush, theirs.rush] },
    { name: 'First downs', values: [ours.first, theirs.first] },
    { name: 'Plays', values: [ours.plays, theirs.plays] },
    { name: 'Turnovers', values: [ours.turnovers, theirs.turnovers] },
    { name: 'Penalties', values: [ours.penalties, theirs.penalties] },
    { name: 'Penalty yards', values: [ours.penaltyYards, theirs.penaltyYards] },
  ];

  const stats: Array<{ name: string; values: [number, number] }> = [];
  const belowZero: string[] = [];
  for (const { name, values } of rows) {
    const [a, b] = values;
    // Flags the engine did not count are left out rather than drawn as zero.
    if (a === null || b === null) continue;
    // A bar has no length below zero, so a team that lost yards is said in
    // the note instead of being drawn as if it gained them.
    if (a < 0 || b < 0)
      belowZero.push(`${name}: ${program.id} ${a}, ${opponent.id} ${b}.`);
    else stats.push({ name, values: [a, b] });
  }

  return {
    chart: 'compare',
    title: `${program.name} against ${opponent.name}`,
    note: noteOf(scenario, belowZero.join(' ')),
    sides: [program, opponent],
    stats,
  };
}

/*
 * What a drive came to. The chart tool has six shapes, so the eight ways a
 * drive can end are read as six: giving the ball up on downs goes with the
 * other turnovers, and the clock running out is one result whichever half it
 * ended.
 */
const DRIVE_RESULTS: Readonly<Record<FridayDriveEndReason, string>> = {
  touchdown: 'Touchdown',
  field_goal: 'Field goal',
  missed_field_goal: 'Missed field goal',
  punt: 'Punt',
  turnover: 'Turnover or downs',
  downs: 'Turnover or downs',
  end_of_half: 'Clock ran out',
  end_of_game: 'Clock ran out',
};

const DRIVE_SHAPES: Readonly<Record<string, string>> = {
  Touchdown: 'star',
  'Field goal': 'dot',
  'Missed field goal': 'ring',
  Punt: 'square',
  'Turnover or downs': 'cross',
  'Clock ran out': 'diamond',
};

export interface RecapDrive {
  /** The Football Program had the ball. */
  readonly ours: boolean;
  /** Yards from the Football Program's own goal line, 0 to 100. */
  readonly from: number;
  readonly to: number;
  /** Yards the offense moved the ball, which is below zero when it lost ground. */
  readonly yards: number;
  readonly result: string;
  /** The drive began after the fourth quarter. */
  readonly overtime: boolean;
}

function yardLine(value: number): number {
  return Math.max(0, Math.min(100, value));
}

/** A kick-off is logged as a drive of its own. It is not a possession. */
const KICKOFF_PLAY_TYPES: ReadonlySet<string> = new Set([
  'kickoff',
  'onside_kick',
]);
/** Plays that are not run from the spot the drive has reached. */
const OFF_THE_DRIVE_PLAY_TYPES: ReadonlySet<string> = new Set([
  ...KICKOFF_PLAY_TYPES,
  'extra_point',
  'extra_point_miss',
  'two_point_convert',
  'two_point_fail',
  'timeout',
]);
/** Snaps on which the offense itself moves the ball. */
const ADVANCING_PLAY_TYPES: ReadonlySet<string> = new Set([
  'rush',
  'pass_complete',
  'pass_incomplete',
  'sack',
  'kneel',
  'spike',
]);

function isPossession(drive: FridayDrive): boolean {
  return drive.plays.some(
    (play) => !OFF_THE_DRIVE_PLAY_TYPES.has(play.playType),
  );
}

/**
 * Where the offense had the ball when the drive ended, in yards from its own
 * goal line.
 *
 * Each play records the spot it began at, so only the last play has to be
 * worked out. On a punt, a field goal try or an interception, `yardsGained`
 * is the kick or the return and the drive ended at the line of scrimmage. An
 * accepted flag replaces the play: the ball moves by the penalty from where
 * it was snapped.
 */
function driveEnd(drive: FridayDrive): number {
  // A touchdown ends at the goal line whatever the last snap gained.
  if (drive.endReason === 'touchdown') return 100;
  let end = drive.startFieldPosition;
  for (const play of drive.plays) {
    if (OFF_THE_DRIVE_PLAY_TYPES.has(play.playType)) continue;
    end = play.fieldPosition;
    if (!ADVANCING_PLAY_TYPES.has(play.playType)) continue;
    const flag = play.penalty;
    if (flag?.accepted) end += flag.onOffense ? -flag.yards : flag.yards;
    else end += play.yardsGained;
  }
  return yardLine(end);
}

function recapDrive(drive: FridayDrive, ours: boolean): RecapDrive {
  const start = yardLine(drive.startFieldPosition);
  const end = driveEnd(drive);
  // The opponent drives the other way along the same field.
  const along = (yards: number) => (ours ? yards : 100 - yards);
  return {
    ours,
    from: along(start),
    to: along(end),
    yards: end - start,
    result: DRIVE_RESULTS[drive.endReason],
    overtime: drive.startQuarter > 4,
  };
}

/** Every possession, in order. A kick-off is not one. */
export function recapDrives(log: FridayGameLog): RecapDrive[] {
  return log.drives
    .filter(isPossession)
    .map((drive) => recapDrive(drive, drive.teamId === log.homeTeamId));
}

/** The chart tool gives each drive a lane of its own, and draws this many at most. */
export const MOST_CHART_DRIVES = 40;
/** The chart tool's football field has both end zones, so its goal lines are at 10 and 110. */
const END_ZONE = 10;

/**
 * The drives a chart has room for. A game that went long has more than fit:
 * its overtime drives are then left out, and failing that the latest ones.
 */
export function chartedDrives(log: FridayGameLog): {
  readonly drives: readonly RecapDrive[];
  /** What was left out, as the chart's note says it, or nothing. */
  readonly left: string;
} {
  const all = recapDrives(log);
  if (all.length <= MOST_CHART_DRIVES) return { drives: all, left: '' };
  const regulation = all.filter((drive) => !drive.overtime);
  if (regulation.length <= MOST_CHART_DRIVES) {
    const more = all.length - regulation.length;
    return {
      drives: regulation,
      left:
        more === 1
          ? 'The overtime drive is not drawn.'
          : `The ${more} overtime drives are not drawn.`,
    };
  }
  return {
    drives: all.slice(0, MOST_CHART_DRIVES),
    left: `The first ${MOST_CHART_DRIVES} of ${all.length} drives are drawn.`,
  };
}

/**
 * Every drive as a bar along the field, from where it started to where it
 * ended, with what it came to at its end. The Football Program drives to the
 * right and the opponent to the left. Each drive has a lane of its own, the
 * first at the top.
 */
export function drivesSource(input: FridayRecapInput): ChartSource {
  const { log, scenario } = input;
  const [program, opponent] = fridaySides(scenario);
  const { drives, left } = chartedDrives(log);

  return {
    chart: 'drives',
    title: left ? 'The drives' : 'Every drive',
    note: noteOf(
      scenario,
      `${program.id} drives to the right, ${opponent.id} to the left.${
        left ? ` ${left}` : ''
      }`,
    ),
    sides: [program, opponent],
    surface: 'football',
    shapes: DRIVE_SHAPES,
    drives: drives.map((drive) => ({
      from: drive.from + END_ZONE,
      to: drive.to + END_ZONE,
      side: drive.ours ? program.id : opponent.id,
      result: drive.result,
    })),
  };
}

/** The scene's own source without the line the story already says once. */
function asScene(source: ChartSource): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(source).filter(([key]) => key !== 'note'),
  );
}

/**
 * The whole Friday as one story: the score, the lead, the drives and the two
 * teams' numbers, in a frame to post or film.
 */
export function fridayRecapStory(input: FridayRecapInput): ChartSource {
  const { log, scenario } = input;
  const plays = allPlays(log);
  const [program, opponent] = fridaySides(scenario);
  const final = scoreAfter(log, plays, plays.length);
  const overtime = timingOf(plays).periods.length - 4;

  const drives = recapDrives(log);
  const touchdowns = drives.filter(
    (drive) => drive.result === 'Touchdown',
  ).length;
  const longest = drives.reduce<RecapDrive | undefined>(
    (best, drive) => (!best || drive.yards > best.yards ? drive : best),
    undefined,
  );
  const driveFacts = [
    { value: `${drives.length}`, label: 'Drives' },
    { value: `${touchdowns}`, label: 'Ended in a touchdown' },
    ...(longest && longest.yards > 0
      ? [
          {
            value: `${longest.yards} yd`,
            label: `Longest drive, ${longest.ours ? program.id : opponent.id}`,
          },
        ]
      : []),
  ];

  const drivesScene = drivesSource(input);
  return {
    chart: 'story',
    brand: BRAND,
    context: weekLabel(scenario),
    sides: [program, opponent],
    score: [final.program, final.opponent],
    status:
      overtime > 0
        ? overtime === 1
          ? 'Final / OT'
          : `Final / ${overtime} OT`
        : 'Final',
    credit: `${SIMULATED}. ${BRAND}.`,
    // The story says which game this is once, at the top. A scene keeps its
    // note only where the note says how to read the chart.
    scenes: [
      asScene(scoreByQuarterSource(input)),
      asScene(leadSource(input)),
      {
        ...asScene(drivesScene),
        note: `${program.id} drives to the right, ${opponent.id} to the left.`,
        facts: driveFacts,
      },
      asScene(teamNumbersSource(input)),
    ],
  };
}

/** The charts a Friday can be written out as. `story` is all of them in turn. */
export const FRIDAY_RECAP_CHARTS = [
  'story',
  'score',
  'lead',
  'drives',
  'team-numbers',
] as const;

export type FridayRecapChart = (typeof FRIDAY_RECAP_CHARTS)[number];

export function isFridayRecapChart(value: string): value is FridayRecapChart {
  return (FRIDAY_RECAP_CHARTS as readonly string[]).includes(value);
}

export function fridayRecapSource(
  chart: FridayRecapChart,
  input: FridayRecapInput,
): ChartSource {
  switch (chart) {
    case 'story':
      return fridayRecapStory(input);
    case 'score':
      return scoreByQuarterSource(input);
    case 'lead':
      return leadSource(input);
    case 'drives':
      return drivesSource(input);
    case 'team-numbers':
      return teamNumbersSource(input);
  }
}

/**
 * The recap of the Friday these Coaching Decisions lead to, or `null` when
 * there is no log to read: the canonical teaching week, or a Friday that has
 * not kicked off.
 */
export function deriveFridayRecap(
  state: WeekState,
  scenario: WeekScenario,
  chart: FridayRecapChart = 'story',
): ChartSource | null {
  if (!usesPlayByPlayFriday(scenario) || !state.matchStarted) return null;
  return fridayRecapSource(chart, {
    log: nonCanonicalFridayLog(state, scenario),
    scenario,
  });
}
