/**
 * Type-only surface for `@arc-sim/core`.
 *
 * Vite resolves the package to the sibling `arc-sim` source. Typecheck uses
 * this shim so Friday Night Manager's strict flags do not type the engine.
 */
declare module '@arc-sim/core' {
  export interface PlayerSimProfile {
    playerId: string;
    position: string;
    overall: number;
    depthRank?: number;
  }

  export interface TeamSimProfile {
    teamId: string;
    strength: number;
    players: PlayerSimProfile[];
    coach?: { aggression?: number };
    scheme?: { offense?: string; defense?: string };
    gameplan?: string;
  }

  export interface PbpFeatureGates {
    scoringV2?: boolean;
    penalties?: boolean;
    injuries?: boolean;
    weather?: boolean;
    situational?: boolean;
    balance?: boolean;
    schemes?: boolean;
    timeline?: boolean;
    goalLineYards?: boolean;
    goalLineConversion?: boolean;
    returnStats?: boolean;
    puntReturns?: boolean;
    defensivePat?: boolean;
    rushDistribution?: boolean;
    playCalling?: boolean;
    passingGame?: boolean;
  }

  export interface PbpGameInput {
    home: TeamSimProfile;
    away: TeamSimProfile;
    seed: number;
    features?: PbpFeatureGates;
  }

  export type PbpDriveEndReason =
    | 'touchdown'
    | 'field_goal'
    | 'punt'
    | 'turnover'
    | 'end_of_half'
    | 'end_of_game'
    | 'downs'
    | 'missed_field_goal';

  /** The fields of a play that Friday Night Manager reads. The engine has more. */
  export interface PbpPlay {
    quarter: number;
    /** Seconds left in the quarter as the play began. */
    clockSeconds: number;
    offenseTeamId: string;
    defenseTeamId: string;
    playType: string;
    distance: number;
    /** Yards from the offense's own goal line, 0 to 100. */
    fieldPosition: number;
    yardsGained: number;
    isScoring: boolean;
    pointsScored: number;
    isTurnover: boolean;
    defensivePoints?: number;
    penalty?: {
      yards: number;
      onOffense: boolean;
      accepted: boolean;
      negatesPlay: boolean;
    };
  }

  export interface PbpDrive {
    teamId: string;
    startQuarter: number;
    startFieldPosition: number;
    endReason: PbpDriveEndReason;
    plays: readonly PbpPlay[];
  }

  export interface PbpGameLog {
    seed: number;
    homeTeamId: string;
    awayTeamId: string;
    homeScore: number;
    awayScore: number;
    drives: readonly PbpDrive[];
    features?: PbpFeatureGates;
    injuries?: readonly unknown[];
  }

  export function simulateGameLog(input: PbpGameInput): PbpGameLog;
}
