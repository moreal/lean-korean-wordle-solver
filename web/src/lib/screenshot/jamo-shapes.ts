export type Point = readonly [x: number, y: number];
export type Stroke = readonly Point[];

const line = (...points: Point[]): Stroke => points;

const ellipse = (centerX: number, centerY: number, radiusX: number, radiusY: number): Stroke =>
  Array.from({ length: 17 }, (_, i) => {
    const angle = (i / 16) * 2 * Math.PI;
    return [centerX + radiusX * Math.cos(angle), centerY + radiusY * Math.sin(angle)] as const;
  });

const TOP = line([0, 0], [1, 0]);
const BOTTOM = line([0, 1], [1, 1]);
const LEFT = line([0, 0], [0, 1]);
const RIGHT = line([1, 0], [1, 1]);
const MIDDLE = line([0, 0.5], [1, 0.5]);

type AspectRange = readonly [min: number, max: number];

const CONSONANT_ASPECTS: AspectRange = [0.55, 1.8];
const UPRIGHT_VOWEL_ASPECTS: AspectRange = [0.15, 0.75];
const FLAT_VOWEL_ASPECTS: AspectRange = [1.1, 5];

export interface JamoShape {
  jamo: string;
  aspects: AspectRange;
  strokes: readonly Stroke[];
}

const shapesOf = (aspects: AspectRange, variantsByJamo: Record<string, readonly (readonly Stroke[])[]>): JamoShape[] =>
  Object.entries(variantsByJamo).flatMap(([jamo, variants]) =>
    variants.map((strokes) => ({ jamo, aspects, strokes })),
  );

export const JAMO_SHAPES: readonly JamoShape[] = [
  ...shapesOf(CONSONANT_ASPECTS, {
    ㄱ: [[TOP, RIGHT], [TOP, line([1, 0], [0.85, 1])], [TOP, line([1, 0], [0.5, 1])]],
    ㄴ: [[LEFT, BOTTOM]],
    ㄷ: [[TOP, LEFT, BOTTOM]],
    ㄹ: [[TOP, line([1, 0], [1, 0.5]), MIDDLE, line([0, 0.5], [0, 1]), BOTTOM]],
    ㅁ: [[TOP, LEFT, RIGHT, BOTTOM]],
    ㅂ: [[LEFT, RIGHT, BOTTOM, line([0, 0.45], [1, 0.45])]],
    ㅅ: [
      [line([0.5, 0], [0.4, 0.5], [0, 1]), line([0.45, 0.35], [0.65, 0.75], [1, 1])],
      [line([0.5, 0], [0, 1]), line([0.5, 0], [1, 1])],
    ],
    ㅇ: [[ellipse(0.5, 0.5, 0.5, 0.5)]],
    ㅈ: [
      [TOP, line([0.5, 0], [0.4, 0.5], [0, 1]), line([0.45, 0.4], [0.65, 0.75], [1, 1])],
      [TOP, line([0.9, 0], [0.55, 0.6], [0, 1]), line([0.5, 0.55], [1, 1])],
    ],
    ㅊ: [
      [
        line([0.25, 0], [0.75, 0]),
        line([0, 0.3], [1, 0.3]),
        line([0.5, 0.3], [0.4, 0.65], [0, 1]),
        line([0.45, 0.6], [0.65, 0.85], [1, 1]),
      ],
      [
        line([0.5, 0], [0.5, 0.3]),
        line([0, 0.3], [1, 0.3]),
        line([0.5, 0.3], [0.4, 0.65], [0, 1]),
        line([0.45, 0.6], [0.65, 0.85], [1, 1]),
      ],
    ],
    ㅋ: [[TOP, RIGHT, MIDDLE], [TOP, line([1, 0], [0.85, 1]), MIDDLE]],
    ㅌ: [[TOP, LEFT, MIDDLE, BOTTOM]],
    ㅍ: [[TOP, line([0.27, 0], [0.27, 1]), line([0.73, 0], [0.73, 1]), BOTTOM]],
    ㅎ: [
      [line([0.25, 0], [0.75, 0]), line([0, 0.28], [1, 0.28]), ellipse(0.5, 0.75, 0.37, 0.25)],
      [line([0.5, 0], [0.5, 0.28]), line([0, 0.28], [1, 0.28]), ellipse(0.5, 0.75, 0.37, 0.25)],
    ],
  }),
  ...shapesOf(UPRIGHT_VOWEL_ASPECTS, {
    ㅏ: [[LEFT, MIDDLE], [LEFT, line([0, 0.4], [1, 0.4])]],
    ㅑ: [[LEFT, line([0, 0.33], [1, 0.33]), line([0, 0.63], [1, 0.63])]],
    ㅓ: [[RIGHT, MIDDLE], [RIGHT, line([0, 0.4], [1, 0.4])]],
    ㅕ: [[RIGHT, line([0, 0.33], [1, 0.33]), line([0, 0.63], [1, 0.63])]],
  }),
  ...shapesOf(FLAT_VOWEL_ASPECTS, {
    ㅗ: [[BOTTOM, line([0.5, 0], [0.5, 1])]],
    ㅛ: [[BOTTOM, line([0.31, 0], [0.31, 1]), line([0.69, 0], [0.69, 1])]],
    ㅜ: [[TOP, line([0.5, 0], [0.5, 1])]],
    ㅠ: [[TOP, line([0.31, 0], [0.31, 1]), line([0.69, 0], [0.69, 1])]],
  }),
];
