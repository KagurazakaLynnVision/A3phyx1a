export type Phase = 'Alive' | 'Knocked' | 'Ended';
export type Observation = Phase | 'Unavailable' | 'Exited';
export type DuckState = { phase: Phase; candidate?: Phase; count: number };
export const initialDuck: DuckState = { phase: 'Alive', count: 0 };

export function observeDuck(lines: readonly string[]): Observation {
  const text = lines.map(line => line.toUpperCase().replace(/\s+/g, '')).join('\n');
  if (!text.trim()) return 'Unavailable';
  if (/SQUADELIMINATED|MATCHSUMMARY|SQUADPLACED|CHAMPION|[战戰小]队已被淘汰|[戰小]隊已被淘汰|队伍已被淘汰|冠军|冠軍|比赛总结|对局总结|比賽總結|對局總結/.test(text)) return 'Ended';
  // BEING REVIVED still means down. Ignore the attacker's KNOCKED DOWN <player> banner.
  if (/被[击擊]倒|[击擊]倒[护護]盾|等待救援|正在被救援|KNOCKDOWNSHIELD|BEINGREVIVED|(?:^|YOUARE|YOUWERE)KNOCKED(?:DOWN)?[!.]?$/m.test(text)) return 'Knocked';
  return 'Alive';
}

export function nextDuck(state: DuckState, observation: Observation, enter = 3): DuckState {
  if (observation === 'Exited') return initialDuck;
  if (observation === 'Unavailable' || observation === state.phase) {
    return { phase: state.phase, count: 0 };
  }
  const count = state.candidate === observation ? state.count + 1 : 1;
  const required = observation === 'Knocked' ? Math.max(1, enter) : 2;
  return count >= required ? { phase: observation, count: 0 } : { phase: state.phase, candidate: observation, count };
}
