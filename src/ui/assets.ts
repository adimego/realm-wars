export const asset = (p: string) => import.meta.env.BASE_URL + 'assets/' + p;

export const RES_ICON: Record<'food' | 'wood' | 'stone' | 'gold', string> = {
  food: 'icons/food.png', wood: 'icons/wood.png', stone: 'icons/stone.png', gold: 'icons/gold.png',
};

export const CREDITS: { title: string; author: string; license: string; url: string; used: string }[] = [
  { title: 'Village/Kingdom Complete (all Buildings)', author: 'J&T Story (Bankrot Studio)', license: 'CC0 1.0', url: 'https://opengameart.org/content/villagekingdom-complete-all-buildings', used: 'City buildings, rival castles, map decorations' },
  { title: 'Old Village/Buildings', author: 'J&T Story (Bankrot Studio)', license: 'CC0 1.0', url: 'https://opengameart.org/content/old-villagebuildings', used: 'City buildings, town ground, walls' },
  { title: 'Cartoon Enemies', author: 'VanillaBrocker', license: 'CC0 1.0', url: 'https://opengameart.org/content/cartoon-enemies', used: 'Monsters on the world map' },
  { title: 'Cute Heroes', author: 'Justin Nichol', license: 'CC-BY 4.0 / CC-BY 3.0', url: 'https://opengameart.org/content/cute-heroes', used: 'Hero portraits (cropped to circles, resized)' },
  { title: 'Cute dragon', author: 'lzubiaur', license: 'CC-BY 3.0', url: 'https://opengameart.org/content/cute-dragon-0', used: 'Boss monster (background removed, resized)' },
  { title: 'Cute Cartoony Resource Icons Demo', author: 'Coffee Beans', license: 'CC-BY 3.0', url: 'https://opengameart.org/content/cute-cartoony-resource-icons-demo', used: 'Food, wood and stone icons (cut from the demo sheet)' },
  { title: 'Pickaxe, shield, chest, hammer, bottle and knife cartoon', author: 'Anderson dos Santos', license: 'CC-BY 4.0', url: 'https://opengameart.org/content/pickaxe-shield-chest-hammer-bottle-and-knife-cartoon', used: 'Gold, gear, chest and material icons' },
  { title: 'Free Fantasy Game GUI', author: 'pzUH (GameArt2D)', license: 'CC0 1.0', url: 'https://opengameart.org/content/free-fantasy-game-gui', used: 'Interface inspiration (not bundled)' },
];
