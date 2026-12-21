// The white ball ("witte bol"): the logo drawing, shared by the header logo and
// the photography globe so the two can't drift apart. Coordinates are in a 128 box.
export const WHITE_BALL = {
  viewBox: 128,
  sphere: { cx: 64, cy: 64, r: 52 },
  highlight: { cx: 52, cy: 48, r: 20 },
  sphereGradient: {
    cx: '40%',
    cy: '35%',
    r: '55%',
    stops: [
      { offset: '0%', color: '#ffffff' },
      { offset: '50%', color: '#f4f4f5' },
      { offset: '85%', color: '#d4d4d8' },
      { offset: '100%', color: '#a1a1aa' },
    ],
  },
  highlightGradient: {
    cx: '35%',
    cy: '30%',
    r: '25%',
    stops: [
      { offset: '0%', color: '#ffffff', opacity: 0.9 },
      { offset: '100%', color: '#ffffff', opacity: 0 },
    ],
  },
} as const;
