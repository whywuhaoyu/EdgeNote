const shapes = {
  note: 'M5 3h14v14l-4 4H5zM15 21v-4h4M8 8h8M8 12h6',
  list: 'M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01',
  board: 'M3 4h18v16H3zM7 8h4v4H7zM13 12h4v4h-4z',
  picture: 'M3 4h18v16H3zM3 16l5-5 4 4 3-3 6 5M16 8h.01',
  calendar: 'M4 5h16v16H4zM8 3v4m8-4v4M4 10h16M8 14h2m4 0h2',
  check: 'm5 12 4 4 10-10',
  plus: 'M12 5v14M5 12h14',
  close: 'm6 6 12 12m0-12L6 18',
  collapse: 'M5 12h14',
  pin: 'M8 3h8l-1 5 3 3v2H6v-2l3-3-1-5M12 13v8',
  arrow: 'M5 12h14m-6-6 6 6-6 6',
  down: 'm6 9 6 6 6-6',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm0 4v5l4 2',
  hourglass: 'M6 3h12M6 21h12M8 3v4l4 5 4-5V3m-8 18v-4l4-5 4 5v4M8 6h8',
  alarm: 'M12 5a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 9v4l3 2M6 3 3 6m15-3 3 3',
  folderOpen: 'M3 7h7l2 2h8v3M3 7v13h16l3-8H6l-3 8',
  bell: 'M18 8a6 6 0 0 0-12 0c0 6-3 7-3 9h18c0-2-3-3-3-9m-8 12a2 2 0 0 0 4 0',
  bellOff: 'M18 8a6 6 0 0 0-9.33-5M6.26 6.26A6 6 0 0 0 6 8c0 6-3 7-3 9h14m-7 4a2 2 0 0 0 4 0M3 3l18 18',
  edit: 'M4 5h12M4 10h10M4 15h5m3 5 4-1 6-7-3-3-6 7z',
  pencil: 'm4 16-1 5 5-1L21 7a2.12 2.12 0 0 0-3-3L4 16Zm12-10 3 3M11 21h10',
  tag: 'M3 4h9l8 8a2 2 0 0 1 0 3l-5 5a2 2 0 0 1-3 0l-9-9V4zm4 4h.01',
  link: 'M10 13a4 4 0 0 0 6 .5l4-4a4 4 0 0 0-6-5.5l-2 2m2 5a4 4 0 0 0-6-.5l-4 4a4 4 0 0 0 6 5.5l2-2',
  paperclip: 'm9 14 7-7a2.1 2.1 0 0 1 3 3l-9 9a4 4 0 0 1-5.7-5.7l9.5-9.5m-2 13 7-7',
  folder: 'M3 7h7l2 2h9v11H3zM3 7V5h7l2 2h7v2',
  search: 'M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14zm5 12 6 6',
  settings: 'M10.4 3.7h3.2l.2 2.1a6.4 6.4 0 0 1 2.6 1.6l2-1 1.6 2.8-1.8 1.3a6.4 6.4 0 0 1 0 3l1.8 1.3-1.6 2.8-2-1a6.4 6.4 0 0 1-2.6 1.6l-.2 2.1h-3.2l-.2-2.1a6.4 6.4 0 0 1-2.6-1.6l-2 1-1.6-2.8 1.8-1.3a6.4 6.4 0 0 1 0-3L4 9.2l1.6-2.8 2 1a6.4 6.4 0 0 1 2.6-1.6ZM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z',
  archive: 'M3 4h18v4H3zM5 8v12h14V8M10 12h4',
  repeat: 'm16 3 4 4-4 4m4-4H8a4 4 0 0 0-4 4m4 10-4-4 4-4m-4 4h12a4 4 0 0 0 4-4',
  spark: 'M12 3c0 5-2 7-7 7 5 0 7 2 7 7 0-5 2-7 7-7-5 0-7-2-7-7ZM5 15v6m-3-3h6m12-4v6m-3-3h6',
  briefcase: 'M4 7h16a1 1 0 0 1 1 1v11H3V8a1 1 0 0 1 1-1Zm4 0V5a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M3 11a27 27 0 0 0 18 0M11 12h2v3h-2z',
  book: 'M12 6c-2-2-5-3-9-2v15c4-1 7 0 9 2 2-2 5-3 9-2V4c-4-1-7 0-9 2v15',
  wallet: 'M18 8V5L5 3v5m-2 0h18v12H3zM21 12h-6a2 2 0 0 0 0 4h6m-6-2h.01',
  home: 'm3 11 9-8 9 8m-2-2v12H5V9m5 12v-6h4v6',
  basket: 'm8 11 4-7 4 7M3 11h18l-2 9H5zM9 14l1 3m5-3-1 3',
  flag: 'M5 21V4h15l-3 4 3 4H5',
  bookmark: 'M6 3h12v18l-6-4-6 4z',
  layers: 'm12 3 9 5-9 5-9-5 9-5Zm9 9-9 5-9-5m18 4-9 5-9-5',
  copy: 'M8 7h12v14H8zM16 7V3H4v14h4',
  shield: 'M12 3 4 6v5c0 5 3 8 8 10 5-2 8-5 8-10V6z',
  swap: 'M3 8h16l-4-4m4 4-4 4m6 4H5l4-4m-4 4 4 4',
  drive: 'M3 12 5 6h14l2 6v6H3zm0 0h18M7 15h.01M10 15h.01',
  rescue: 'M5 5l14 14m0-14L5 19M6 2l16 16-4 4L2 6zM18 2l4 4-7 7m-3 3-6 6-4-4 7-7',
  trash: 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7',
  restore: 'M3 10a9 9 0 1 1 1 7M3 5v5h5M12 7v5l3 2',
  filter: 'M3 5h18l-7 8v6l-4 2v-8z',
  drag: 'M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01',
  sort: 'M4 6h9M4 12h7M4 18h5m8-12v12m-3-3 3 3 3-3',
  launch: 'M13 4h7v7m0-7-9 9m-2-8H4v15h15v-5',
  play: 'm8 5 12 7-12 7z',
  pause: 'M9 5v14m6-14v14',
  stop: 'M6 6h12v12H6z',
  focus: 'M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4M12 10v4m-2-2h4',
  back: 'm14 5-7 7 7 7',
  alert: 'M12 4 3 20h18zM12 9v5m0 3h.01',
  gear: 'M10.4 3.7h3.2l.2 2.1a6.4 6.4 0 0 1 2.6 1.6l2-1 1.6 2.8-1.8 1.3a6.4 6.4 0 0 1 0 3l1.8 1.3-1.6 2.8-2-1a6.4 6.4 0 0 1-2.6 1.6l-.2 2.1h-3.2l-.2-2.1a6.4 6.4 0 0 1-2.6-1.6l-2 1-1.6-2.8 1.8-1.3a6.4 6.4 0 0 1 0-3L4 9.2l1.6-2.8 2 1a6.4 6.4 0 0 1 2.6-1.6ZM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z',
  grid: 'M4 9h16M4 15h16M9 4v16M15 4v16',
  pan: 'M12 3v18M3 12h18m-12-6 3-3 3 3m-6 12 3 3 3-3M6 9l-3 3 3 3m12-6 3 3-3 3',
  fit: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5M9 9h6v6H9z',
  pinTop: 'M5 4h14M12 8v12m-4-8 4-4 4 4',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  code: 'm8 8-4 4 4 4m8-8 4 4-4 4M14 5l-4 14',
  info: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm0 8v5m0-8h.01',
} as const;

export function Icon({ name, size = 18, splitEdge = false }: { name: keyof typeof shapes; size?: number; splitEdge?: boolean }) {
  return <svg className="glyph" width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {splitEdge && <path d={shapes[name]} className="ball-split-icon-edge" />}
    <path d={shapes[name]} />
  </svg>;
}

/** 统一收敛至 SVG 图标引擎，确保全站顶栏、侧栏、卡片线条粗细与光学基线完全一致。 */
export function StitchIcon({ name, size = 18 }: { name: keyof typeof shapes; size?: number }) {
  return <Icon name={name} size={size} />;
}
