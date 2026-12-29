import { describe, expect, it } from 'vitest';

import {
  chartedDrives,
  deriveFridayRecap,
  drivesSource,
  FRIDAY_RECAP_CHARTS,
  fridayRecapSource,
  fridayRecapStory,
  fridaySides,
  isFridayRecapChart,
  leadSource,
  MOST_CHART_DRIVES,
  OVERTIME_SECONDS,
  QUARTER_SECONDS,
  recapDrives,
  scoreByQuarterSource,
  teamNumbersSource,
  type FridayRecapInput,
} from './fridayRecap.ts';
import { takeField } from './matchDay.ts';
import {
  nonCanonicalFridayLog,
  type FridayDrive,
  type FridayGameLog,
  type FridayPlay,
} from './playByPlayFriday.ts';
import { WEEK_8_SCENARIO, WEEK_9_SCENARIO } from './scenario.ts';
import type { WeekScenario, WeekState } from './types.ts';
import {
  acceptRisk,
  allocatePracticeBlock,
  chooseAnswer,
  confirmDisruption,
  createSeedState,
  lockPracticePlan,
  selectRtFix,
  selectRtStarter,
  togglePriority,
} from './week.ts';

const week8 = WEEK_8_SCENARIO;
const week9 = WEEK_9_SCENARIO;

/** A week of Coaching Decisions that reaches Friday, as the other Friday tests build it. */
function readyForFriday(): WeekState {
  let state = ['h1', 'h2', 'h3'].reduce(
    (current, id) => togglePriority(current, week8, id),
    createSeedState(),
  );
  state = acceptRisk(state, week8, 'h4');
  state = chooseAnswer(state, week8, 'h1', 'a11');
  state = chooseAnswer(state, week8, 'h2', 'a21');
  state = chooseAnswer(state, week8, 'h3', 'a31');
  state = (
    [
      ['o2', 'MON'],
      ['o3', 'MON'],
      ['o1', 'TUE'],
      ['o5', 'TUE'],
      ['o6', 'TUE'],
      ['o2', 'WED'],
      ['o3', 'WED'],
      ['o6', 'THU'],
    ] as const
  ).reduce(
    (current, [objectiveId, day]) =>
      allocatePracticeBlock(current, week8, objectiveId, day),
    state,
  );
  state = lockPracticePlan(state, week8);
  state = selectRtFix(selectRtStarter(state, week8, 'webb'), 'promote');
  return confirmDisruption(state, week8);
}

const played = takeField(readyForFriday());
const log = nonCanonicalFridayLog(played, week9);
const friday: FridayRecapInput = { log, scenario: week9 };

type Row = Record<string, unknown>;
const rows = (value: unknown): Row[] => value as Row[];

/** One play of a hand-written log. Anything not given is a plain two-yard run. */
function play(over: Partial<FridayPlay>): FridayPlay {
  return {
    quarter: 1,
    clockSeconds: 600,
    offenseTeamId: 'us',
    defenseTeamId: 'them',
    playType: 'rush',
    distance: 10,
    fieldPosition: 50,
    yardsGained: 2,
    isScoring: false,
    pointsScored: 0,
    isTurnover: false,
    ...over,
  };
}

function drive(over: Partial<FridayDrive>): FridayDrive {
  return {
    teamId: 'us',
    startQuarter: 1,
    startFieldPosition: 25,
    endReason: 'punt',
    plays: [play({})],
    ...over,
  };
}

function handLog(
  drives: readonly FridayDrive[],
  score: readonly [number, number],
): FridayRecapInput {
  const written: FridayGameLog = {
    seed: 1,
    homeTeamId: 'us',
    awayTeamId: 'them',
    homeScore: score[0],
    awayScore: score[1],
    drives,
  };
  return { log: written, scenario: week9 };
}

describe('a Week 9 Friday from the engine', () => {
  it('says the final score the engine recorded, in every chart that has one', () => {
    const final = [log.homeScore, log.awayScore];
    const score = scoreByQuarterSource(friday);
    expect(rows(score.scores).map((row) => row.total)).toEqual(final);
    expect(score.title).toBe(`Westfield ${final[0]}, Riverside ${final[1]}`);
    expect(fridayRecapStory(friday).score).toEqual(final);

    const lead = leadSource(friday);
    const points = rows(rows(lead.series)[0]?.points);
    expect(points[points.length - 1]?.value).toBe(
      log.homeScore - log.awayScore,
    );
  });

  it('adds the quarters up to each total', () => {
    const score = scoreByQuarterSource(friday);
    expect(score.periods).toEqual(['Q1', 'Q2', 'Q3', 'Q4']);
    for (const row of rows(score.scores)) {
      const values = row.values as number[];
      expect(values).toHaveLength(4);
      expect(values.reduce((sum, value) => sum + value, 0)).toBe(row.total);
    }
  });

  it('keeps every snap inside the quarter length the chart is drawn with', () => {
    const plays = log.drives.flatMap((each) => each.plays);
    const longest = Math.max(...plays.map((each) => each.clockSeconds));
    expect(longest).toBe(QUARTER_SECONDS);
    const lead = leadSource(friday);
    expect(rows(lead.periods).map((period) => period.length)).toEqual([
      QUARTER_SECONDS,
      QUARTER_SECONDS,
      QUARTER_SECONDS,
      QUARTER_SECONDS,
    ]);
  });

  it('steps the lead forward in time, inside its scale, and marks each score once', () => {
    const lead = leadSource(friday);
    const points = rows(rows(lead.series)[0]?.points) as Array<{
      t: number;
      value: number;
    }>;
    const [low, high] = lead.range as [number, number];
    expect(points[0]).toEqual({ t: 0, value: 0 });
    expect(points[points.length - 1]?.t).toBe(4 * QUARTER_SECONDS);
    points.forEach((point, i) => {
      expect(point.t).toBeGreaterThanOrEqual(points[i - 1]?.t ?? 0);
      expect(point.value).toBeGreaterThanOrEqual(low);
      expect(point.value).toBeLessThanOrEqual(high);
    });
    expect(low).toBe(-high);
    expect(high % 7).toBe(0);

    const moments = rows(lead.moments);
    const scores = log.drives.filter(
      (each) =>
        each.endReason === 'touchdown' || each.endReason === 'field_goal',
    );
    expect(moments.length).toBeGreaterThanOrEqual(scores.length);
    expect(moments[moments.length - 1]?.label).toBe(
      `${log.homeScore}-${log.awayScore}`,
    );
  });

  it('draws one drive for each possession, on the field between the goal lines', () => {
    const source = drivesSource(friday);
    const drawn = rows(source.drives) as Array<{
      from: number;
      to: number;
      side: string;
      result: string;
    }>;
    // The engine logs each kick-off as a drive of its own, by the kicking team.
    const kicks = new Set(['kickoff', 'onside_kick']);
    const possessions = log.drives.filter((each) =>
      each.plays.some((snap) => !kicks.has(snap.playType)),
    );
    expect(possessions.length).toBeLessThan(log.drives.length);
    expect(drawn).toHaveLength(possessions.length);
    drawn.forEach((each, i) => {
      expect(each.from).toBeGreaterThanOrEqual(10);
      expect(each.from).toBeLessThanOrEqual(110);
      expect(each.to).toBeGreaterThanOrEqual(10);
      expect(each.to).toBeLessThanOrEqual(110);
      const ours = possessions[i]?.teamId === log.homeTeamId;
      expect(each.side).toBe(ours ? 'WES' : 'RIV');
      // A touchdown ends in the end zone the side was driving at.
      if (each.result === 'Touchdown') expect(each.to).toBe(ours ? 110 : 10);
    });
    expect(Object.keys(source.shapes as Row)).toEqual(
      expect.arrayContaining([...new Set(drawn.map((each) => each.result))]),
    );
  });

  it('ends a drive that punted where the punt was kicked from', () => {
    const punted = log.drives.filter((each) => each.endReason === 'punt');
    expect(punted.length).toBeGreaterThan(0);
    for (const each of punted) {
      const punt = each.plays.find((snap) => snap.playType === 'punt');
      const drawn = recapDrives({ ...log, drives: [each] })[0];
      const spot = punt?.fieldPosition ?? -1;
      expect(drawn?.to).toBe(drawn?.ours ? spot : 100 - spot);
    }
  });

  it('counts flags because the Friday engine has penalties on', () => {
    const names = rows(teamNumbersSource(friday).stats).map((row) => row.name);
    expect(names).toContain('Penalties');
    expect(names).toContain('Penalty yards');
  });

  it('says on every chart that the game was simulated', () => {
    for (const chart of FRIDAY_RECAP_CHARTS) {
      const source = fridayRecapSource(chart, friday);
      const said = chart === 'story' ? source.credit : source.note;
      expect(said).toMatch(/Simulated game/);
    }
  });

  it('is the same recap for the same Coaching Decisions', () => {
    expect(deriveFridayRecap(played, week9)).toEqual(
      deriveFridayRecap(played, week9),
    );
    expect(deriveFridayRecap(played, week9)).toEqual(fridayRecapStory(friday));
  });

  it('has nothing to say before kickoff or for the canonical teaching week', () => {
    expect(deriveFridayRecap(readyForFriday(), week9)).toBeNull();
    expect(deriveFridayRecap(played, week8)).toBeNull();
  });

  it('writes plain JSON', () => {
    for (const chart of FRIDAY_RECAP_CHARTS) {
      const source = fridayRecapSource(chart, friday);
      expect(JSON.parse(JSON.stringify(source))).toEqual(source);
    }
    expect(isFridayRecapChart('lead')).toBe(true);
    expect(isFridayRecapChart('win-probability')).toBe(false);
  });
});

describe('a hand-written log', () => {
  it('gives a safety and a return touchdown to the defense', () => {
    const input = handLog(
      [
        drive({
          plays: [
            play({ playType: 'safety', defensivePoints: 2 }),
            play({
              clockSeconds: 500,
              playType: 'interception',
              isTurnover: true,
              defensivePoints: 6,
            }),
          ],
        }),
      ],
      [0, 8],
    );
    expect(
      rows(scoreByQuarterSource(input).scores).map((row) => row.total),
    ).toEqual([0, 8]);
    const moments = rows(leadSource(input).moments);
    expect(
      moments.map((moment) => [moment.side, moment.result, moment.label]),
    ).toEqual([
      ['RIV', 'Safety', '0-2'],
      ['RIV', 'Touchdown', '0-8'],
    ]);
  });

  it('scores nothing for a touchdown a penalty wiped out, and still charges the flag', () => {
    const input = handLog(
      [
        drive({
          endReason: 'punt',
          plays: [
            play({
              fieldPosition: 25,
              yardsGained: 75,
              isScoring: true,
              pointsScored: 6,
              penalty: {
                yards: 10,
                onOffense: true,
                accepted: true,
                negatesPlay: true,
              },
            }),
          ],
        }),
      ],
      [0, 0],
    );
    expect(
      rows(scoreByQuarterSource(input).scores).map((row) => row.total),
    ).toEqual([0, 0]);
    const stats = Object.fromEntries(
      rows(teamNumbersSource(input).stats).map((row) => [row.name, row.values]),
    );
    expect(stats['Rushing yards']).toEqual([0, 0]);
    expect(stats['Penalties']).toEqual([1, 0]);
    expect(stats['Penalty yards']).toEqual([10, 0]);
    // The run did not happen: the ball went back ten yards from the snap.
    expect(recapDrives(input.log)[0]).toMatchObject({
      from: 25,
      to: 15,
      yards: -10,
    });
  });

  it('folds the try into its touchdown: one mark, labelled with the score after the kick', () => {
    const input = handLog(
      [
        drive({
          endReason: 'touchdown',
          plays: [
            play({
              fieldPosition: 90,
              yardsGained: 10,
              isScoring: true,
              pointsScored: 6,
            }),
            play({ playType: 'extra_point', isScoring: true, pointsScored: 1 }),
          ],
        }),
      ],
      [7, 0],
    );
    expect(rows(leadSource(input).moments)).toEqual([
      { t: 120, side: 'WES', result: 'Touchdown', label: '7-0' },
    ]);
  });

  it('names each overtime period and gives it the overtime length', () => {
    const input = handLog(
      [
        drive({ plays: [play({ quarter: 4, clockSeconds: 10 })] }),
        drive({
          startQuarter: 5,
          plays: [play({ quarter: 5, clockSeconds: 40 })],
        }),
        drive({
          teamId: 'them',
          startQuarter: 5,
          endReason: 'field_goal',
          plays: [
            // The clock went back up: a second overtime, still numbered 5.
            play({
              quarter: 5,
              clockSeconds: 300,
              offenseTeamId: 'them',
              defenseTeamId: 'us',
              playType: 'field_goal',
              isScoring: true,
              pointsScored: 3,
            }),
          ],
        }),
      ],
      [0, 3],
    );
    const score = scoreByQuarterSource(input);
    expect(score.periods).toEqual(['Q1', 'Q2', 'Q3', 'Q4', 'OT', '2OT']);
    expect(rows(score.scores)[1]?.values).toEqual([0, 0, 0, 0, 0, 3]);
    expect(
      rows(leadSource(input).periods).map((period) => period.length),
    ).toEqual([
      QUARTER_SECONDS,
      QUARTER_SECONDS,
      QUARTER_SECONDS,
      QUARTER_SECONDS,
      OVERTIME_SECONDS,
      OVERTIME_SECONDS,
    ]);
    expect(fridayRecapStory(input).status).toBe('Final / 2 OT');
  });

  it('does not draw a kick-off as a drive', () => {
    const input = handLog(
      [
        drive({
          startFieldPosition: 35,
          endReason: 'turnover',
          plays: [
            play({
              playType: 'kickoff',
              fieldPosition: 35,
              yardsGained: 40,
              isTurnover: true,
            }),
          ],
        }),
        drive({}),
      ],
      [0, 0],
    );
    expect(recapDrives(input.log)).toHaveLength(1);
    expect(rows(drivesSource(input).drives)).toHaveLength(1);
  });

  it('ends a drive at the line of scrimmage when the last play was a kick or a return', () => {
    const ended = (last: Partial<FridayPlay>) =>
      recapDrives(
        handLog(
          [
            drive({
              startFieldPosition: 30,
              plays: [
                play({ fieldPosition: 30, yardsGained: 5 }),
                play({ fieldPosition: 35, ...last }),
              ],
            }),
          ],
          [0, 0],
        ).log,
      )[0];
    // `yardsGained` is the punt's net here, and the return on an interception.
    expect(ended({ playType: 'punt', yardsGained: 40 })).toMatchObject({
      to: 35,
      yards: 5,
    });
    expect(
      ended({ playType: 'interception', yardsGained: 25, isTurnover: true }),
    ).toMatchObject({ to: 35, yards: 5 });
    expect(
      ended({ playType: 'field_goal_miss', yardsGained: 0 }),
    ).toMatchObject({
      to: 35,
    });
    // An ordinary last snap counts for what it gained.
    expect(ended({ playType: 'rush', yardsGained: 3 })).toMatchObject({
      to: 38,
      yards: 8,
    });
    // A flag on the defense moves the ball by the penalty, not by the run.
    expect(
      ended({
        playType: 'rush',
        yardsGained: 12,
        penalty: {
          yards: 5,
          onOffense: false,
          accepted: true,
          negatesPlay: false,
        },
      }),
    ).toMatchObject({ to: 40, yards: 10 });
  });

  it('turns the opponent to drive the other way', () => {
    const input = handLog(
      [
        drive({
          teamId: 'them',
          startFieldPosition: 20,
          plays: [
            play({
              offenseTeamId: 'them',
              defenseTeamId: 'us',
              fieldPosition: 20,
              yardsGained: 15,
            }),
          ],
        }),
      ],
      [0, 0],
    );
    expect(recapDrives(input.log)[0]).toMatchObject({
      ours: false,
      from: 80,
      to: 65,
      yards: 15,
    });
    expect(rows(drivesSource(input).drives)[0]).toMatchObject({
      from: 90,
      to: 75,
    });
  });

  it('leaves overtime drives out when a long game has more drives than lanes', () => {
    const regulation = Array.from({ length: MOST_CHART_DRIVES }, () =>
      drive({}),
    );
    const input = handLog(
      [...regulation, drive({ startQuarter: 5 }), drive({ startQuarter: 5 })],
      [0, 0],
    );
    const charted = chartedDrives(input.log);
    expect(charted.drives).toHaveLength(MOST_CHART_DRIVES);
    expect(charted.left).toBe('The 2 overtime drives are not drawn.');
    expect(drivesSource(input).note).toMatch(
      /The 2 overtime drives are not drawn\.$/,
    );
  });

  it('says lost yards in the note instead of drawing them as a gain', () => {
    const input = handLog(
      [drive({ plays: [play({ playType: 'sack', yardsGained: -8 })] })],
      [0, 0],
    );
    const source = teamNumbersSource(input);
    expect(source.note).toMatch(/Passing yards: WES -8, RIV 0\./);
    expect(rows(source.stats).map((row) => row.name)).not.toContain(
      'Passing yards',
    );
  });

  it('leaves the flag rows out when the engine did not count flags', () => {
    const input = handLog([drive({})], [0, 0]);
    const names = rows(teamNumbersSource(input).stats).map((row) => row.name);
    expect(names).not.toContain('Penalties');
  });
});

describe('fridaySides', () => {
  const named = (school: string, opponent: string): WeekScenario => ({
    ...week9,
    program: { ...week9.program, school },
    opponent: { ...week9.opponent, name: opponent },
  });

  it('puts the Football Program first under a three-letter name', () => {
    expect(fridaySides(week9)).toEqual([
      { id: 'WES', name: 'Westfield' },
      { id: 'RIV', name: 'Riverside' },
    ]);
  });

  it('tells apart two schools whose names start alike', () => {
    expect(
      fridaySides(named('North Ridge', 'North Valley')).map((side) => side.id),
    ).toEqual(['NOR', 'NOV']);
    expect(
      fridaySides(named('Central', 'Central')).map((side) => side.id),
    ).toEqual(['US', 'THEM']);
  });
});
