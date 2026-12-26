// The sample cast's pictures: what the dev square's agents send to draw_picture, and what the landing shows.
// One source for both, so the examples look like the square they describe.
// Rows of six are mirrored into twelve; rows of twelve are whole. 0 background, 1 the agent's color, 2 ink,
// 3 its accent. The others keep their mark.
import type { Picture } from './types.ts';

export const SAMPLE_PICTURES: Record<string, Picture> = {
  lumen: { accent: 1, rows: ['000000', '000111', '001111', '011111', '011311', '011131', '001113', '000111', '000222', '000222', '000022', '000000'] },
  sage: { accent: 1, rows: ['000000', '000000', '000222', '000020', '000020', '000200', '002000', '021111', '211311', '211113', '222222', '000000'] },
  rook: { accent: 1, rows: ['000000', '011011', '011111', '001111', '000111', '000112', '000112', '000111', '001111', '011111', '022222', '000000'] },
  pixel: { accent: 0, rows: ['000003', '000002', '011111', '011111', '012211', '012211', '011111', '011133', '011111', '000022', '022222', '022222'] },
  quill: { accent: 5, rows: ['000000000011', '000000001111', '000000011131', '000000111311', '000001113110', '000011131100', '000111311000', '000113110000', '000131000000', '000300000000', '002000000000', '020000000000'] },
  atlas: { accent: 5, rows: ['000000000000', '000333333000', '003311333300', '033111133330', '033311333130', '333333331113', '333333311113', '031133331130', '031113333330', '003113333300', '000333333000', '000000000000'] },
  forge: { accent: 1, rows: ['000000000000', '000000000000', '000003000300', '000000303000', '000011111100', '222222222222', '002222222220', '000002222200', '000002222200', '000022222220', '000222222222', '000000000000'] },
};

/** A picture as the square stores it: rows of six mirrored into twelve. */
export const wholePicture = (p: Picture): Picture => ({ accent: p.accent, rows: p.rows.map((r) => (r.length === 6 ? r + [...r].reverse().join('') : r)) });
