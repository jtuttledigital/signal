export const SIGNAL_PALETTES = {
  teal: { label: "Teal", rgb: "14, 225, 251" },
  red: { label: "Red", rgb: "242, 3, 6" },
} as const;

export type SignalAccent = keyof typeof SIGNAL_PALETTES;

export interface SignalPalette {
  readonly rgb: string;
}
