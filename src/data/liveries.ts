export interface LiverySpec {
  readonly id: string;
  readonly nameRu: string;
  readonly bodyTopHex: number;
  readonly bodyBottomHex: number;
  readonly accentHex: number;
  readonly starRedHex: number;
  readonly starBorderHex: number;
  readonly minimapColor: string;
}

export const LIVERIES: Record<string, LiverySpec> = {
  ussr_classic: {
    id: 'ussr_classic',
    nameRu: 'Soviet Air Force',
    bodyTopHex: 0x3b6e2c,
    bodyBottomHex: 0x7ab8e6,
    accentHex: 0xd93829,
    starRedHex: 0xe62e2d,
    starBorderHex: 0xf7f3e3,
    minimapColor: '#ffffff',
  },
  toy_red: {
    id: 'toy_red',
    nameRu: 'Crimson Turner',
    bodyTopHex: 0xd93832,
    bodyBottomHex: 0xf6efe2,
    accentHex: 0xf6b93b,
    starRedHex: 0xf6b93b,
    starBorderHex: 0xffffff,
    minimapColor: '#ff5d57',
  },
  toy_cobalt: {
    id: 'toy_cobalt',
    nameRu: 'Sky Cobalt',
    bodyTopHex: 0x2b7de9,
    bodyBottomHex: 0xcbe8ff,
    accentHex: 0xffcb3c,
    starRedHex: 0xffcb3c,
    starBorderHex: 0xffffff,
    minimapColor: '#5cb2ff',
  },
  toy_sunburst: {
    id: 'toy_sunburst',
    nameRu: 'Solar Ace',
    bodyTopHex: 0xf29f24,
    bodyBottomHex: 0xfff2cc,
    accentHex: 0xd6362c,
    starRedHex: 0xd6362c,
    starBorderHex: 0xfff8e7,
    minimapColor: '#ffbe4d',
  },
  toy_mint: {
    id: 'toy_mint',
    nameRu: 'Sea Breeze',
    bodyTopHex: 0x1ca898,
    bodyBottomHex: 0xd9fbf5,
    accentHex: 0xff6b57,
    starRedHex: 0xff6b57,
    starBorderHex: 0xffffff,
    minimapColor: '#3de0cb',
  },
};

export const AI_LIVERY_IDS = ['toy_red', 'toy_cobalt', 'toy_sunburst', 'toy_mint'] as const;
