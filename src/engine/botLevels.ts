export type BotLevel = {
  level: number;
  elo: string;
  title: string;
  description: string;
};

export const BOT_LEVELS: BotLevel[] = [
  { level: 0, elo: 'sem Elo', title: 'Aleatório', description: 'Escolhe entre lances legais sem estratégia.' },
  { level: 1, elo: '≈ 100', title: 'Muito fácil', description: 'Stockfish com habilidade mínima.' },
  { level: 2, elo: '≈ 250', title: 'Fácil', description: 'Já reconhece padrões simples e as regras do xadrez.' },
  { level: 3, elo: '≈ 400', title: 'Fácil', description: 'Começa a encontrar táticas básicas.' },
  { level: 4, elo: '≈ 550', title: 'Iniciante', description: 'Joga lances simples, mas ainda comete erros frequentes.' },
  { level: 5, elo: '≈ 700', title: 'Iniciante', description: 'Reconhece ameaças imediatas com mais frequência.' },
  { level: 6, elo: '≈ 850', title: 'Intermediário', description: 'Planeja alguns lances à frente.' },
  { level: 7, elo: '≈ 1.000', title: 'Intermediário', description: 'Combina táticas simples com desenvolvimento.' },
  { level: 8, elo: '≈ 1.150', title: 'Intermediário', description: 'Reduz erros e calcula variantes curtas.' },
  { level: 9, elo: '≈ 1.300', title: 'Intermediário', description: 'Encontra a maioria das táticas comuns.' },
  { level: 10, elo: '≈ 1.450', title: 'Avançado', description: 'Calcula variantes e considera a segurança do rei.' },
  { level: 11, elo: '≈ 1.600', title: 'Avançado', description: 'Joga com mais consistência tática e posicional.' },
  { level: 12, elo: '≈ 1.750', title: 'Avançado', description: 'Encontra combinações e planos de médio prazo.' },
  { level: 13, elo: '≈ 1.900', title: 'Forte', description: 'Comete menos imprecisões e calcula linhas mais longas.' },
  { level: 14, elo: '≈ 2.050', title: 'Forte', description: 'Joga com precisão em posições complexas.' },
  { level: 15, elo: '≈ 2.200', title: 'Muito forte', description: 'Stockfish com habilidade elevada.' },
  { level: 16, elo: '≈ 2.350', title: 'Muito forte', description: 'Calcula variantes profundas e explora erros.' },
  { level: 17, elo: '≈ 2.500', title: 'Especialista', description: 'Joga perto da força máxima do motor.' },
  { level: 18, elo: '≈ 2.650', title: 'Especialista', description: 'Stockfish quase sem restrições de habilidade.' },
  { level: 19, elo: '≈ 2.800', title: 'Mestre', description: 'Stockfish no nível máximo de habilidade.' },
  { level: 20, elo: '≈ 3.000+', title: 'Força total', description: 'Stockfish em força máxima; busca por até 5 segundos por lance.' },
];
