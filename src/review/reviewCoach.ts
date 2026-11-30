import { gradeLabel, type ReviewedMove } from './reviewModel.ts';

export type CoachStyle = 'analytical' | 'supportive';

export function coachCommentary(review: ReviewedMove, style: CoachStyle): string {
  const label = gradeLabel(review.grade).toLocaleLowerCase('pt-BR');
  const loss = (review.centipawnLoss / 100).toFixed(2);
  const alternative = review.bestMove
    ? ` A alternativa indicada pelo motor era ${review.bestMove}.`
    : '';

  if (style === 'analytical') {
    return `O lance ${review.move.san} foi classificado como ${label}. A perda estimada foi de ${loss} peões segundo esta análise do Stockfish.${alternative}`;
  }

  if (review.grade === 'brilliant' || review.grade === 'excellent' || review.grade === 'good') {
    return `Boa leitura! ${review.move.san} recebeu a classificação ${label}, com perda estimada de ${loss} peões nesta análise.${alternative}`;
  }
  if (review.grade === 'great') {
    return `Vale conferir outra ideia para ${review.move.san}. A avaliação estimada mudou ${loss} peões; use a linha do motor como pista de estudo.${alternative}`;
  }
  return `Este é um ponto útil para estudar: ${review.move.san} foi classificado como ${label}, com perda estimada de ${loss} peões.${alternative}`;
}
