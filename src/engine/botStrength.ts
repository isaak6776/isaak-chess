const FALLBACK_SKILL_ANCHORS = [
  { elo: 400, skill: 3 },
  { elo: 800, skill: 6 },
  { elo: 1200, skill: 9 },
  { elo: 1600, skill: 11 },
  { elo: 2000, skill: 14 },
  { elo: 2300, skill: 16 },
] as const;

const STYLE_TOLERANCE_ANCHORS = [
  { elo: 400, centipawns: 300 },
  { elo: 800, centipawns: 180 },
  { elo: 1200, centipawns: 100 },
  { elo: 1600, centipawns: 55 },
  { elo: 2000, centipawns: 25 },
  { elo: 2300, centipawns: 10 },
] as const;

function interpolate(
  elo: number,
  anchors: readonly { elo: number; value: number }[],
): number {
  const first = anchors[0];
  const last = anchors[anchors.length - 1];
  if (!first || !last) throw new Error('Os marcos de força do bot não foram definidos.');
  if (elo <= first.elo) return first.value;
  if (elo >= last.elo) return last.value;

  for (let index = 1; index < anchors.length; index += 1) {
    const lower = anchors[index - 1];
    const upper = anchors[index];
    if (!lower || !upper || elo > upper.elo) continue;
    const ratio = (elo - lower.elo) / (upper.elo - lower.elo);
    return lower.value + ratio * (upper.value - lower.value);
  }
  return last.value;
}

export interface BotStrengthProfile {
  elo: number;
  fallbackSkillLevel: number;
  fallbackDepth: number;
  styleToleranceCp: number;
  moveTimeMs: number;
  usesUciElo: boolean;
}

export function botStrengthForElo(elo: number): BotStrengthProfile {
  if (!Number.isFinite(elo) || elo < 0) {
    throw new RangeError('O rating do bot precisa ser um número não negativo.');
  }

  const skill = Math.round(interpolate(
    elo,
    FALLBACK_SKILL_ANCHORS.map(({ elo: rating, skill: value }) => ({ elo: rating, value })),
  ));
  const styleToleranceCp = Math.round(interpolate(
    elo,
    STYLE_TOLERANCE_ANCHORS.map(({ elo: rating, centipawns }) => ({
      elo: rating,
      value: centipawns,
    })),
  ));

  return {
    elo,
    fallbackSkillLevel: skill,
    fallbackDepth: Math.min(20, 10 + Math.floor(skill / 2)),
    styleToleranceCp,
    moveTimeMs: elo >= 2000 ? 2000 : elo >= 1600 ? 1200 : 800,
    usesUciElo: elo >= 1320 && elo <= 3190,
  };
}
