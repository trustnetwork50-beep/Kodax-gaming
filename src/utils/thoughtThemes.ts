export interface ThoughtTheme {
  id: string;
  label: string;
  cardClass: string;
  textClass: string;
  swatchHex: string;
}

export const THOUGHT_THEMES: ThoughtTheme[] = [
  {
    id: 'obsidian',
    label: 'Obsidian',
    cardClass: 'bg-gradient-to-br from-[#14151C] via-[#1C1E29] to-[#0E0F15]',
    textClass: 'text-white',
    swatchHex: '#181A24',
  },
  {
    id: 'navy',
    label: 'Royal Navy',
    cardClass: 'bg-gradient-to-br from-[#162B4D] via-[#1D3557] to-[#0F1F38]',
    textClass: 'text-white',
    swatchHex: '#1D3557',
  },
  {
    id: 'emerald',
    label: 'Emerald',
    cardClass: 'bg-gradient-to-br from-[#0D3B26] via-[#0F5132] to-[#08291A]',
    textClass: 'text-white',
    swatchHex: '#0F5132',
  },
  {
    id: 'crimson',
    label: 'Crimson',
    cardClass: 'bg-gradient-to-br from-[#541422] via-[#6B1D2F] to-[#3B0C17]',
    textClass: 'text-white',
    swatchHex: '#6B1D2F',
  },
  {
    id: 'plum',
    label: 'Deep Plum',
    cardClass: 'bg-gradient-to-br from-[#351E5E] via-[#432874] to-[#261447]',
    textClass: 'text-white',
    swatchHex: '#432874',
  },
  {
    id: 'amber',
    label: 'Amber Gold',
    cardClass: 'bg-gradient-to-br from-[#B45309] via-[#D97706] to-[#92400E]',
    textClass: 'text-white',
    swatchHex: '#D97706',
  },
];

export function getThoughtTheme(themeId?: string): ThoughtTheme {
  return THOUGHT_THEMES.find((t) => t.id === themeId) || THOUGHT_THEMES[0];
}
