export type PatchNoteGroup = 'New' | 'Changes' | 'Fixes' | 'Alliance Wars' | 'Alliances' | 'Fixes and improvements';

export interface PatchNotes {
  /** Unique, stable id for this release. */
  id: string;
  name: string;
  version?: string;
  /** Release date, YYYY-MM-DD. */
  date: string;
  summary?: string;
  notes: Partial<Record<PatchNoteGroup, readonly string[]>>;
}

export const PATCH_NOTE_GROUPS: readonly PatchNoteGroup[] = ['New', 'Changes', 'Fixes', 'Alliance Wars', 'Alliances', 'Fixes and improvements'];

/** With every update, add its release to the top of this list. Newest first.
 * Keep these notes about gameplay, without behind-the-scenes details. */
export const PATCH_NOTES: readonly PatchNotes[] = [
  {
    "id": "2027-01-02-alliance-wars",
    "name": "Alliance Wars",
    "date": "2027-01-02",
    "notes": {
      "Alliance Wars": [
        "Alliances now have relations: Friendly, Neutral, Tense, or War. Attacking another alliance's members or structures is recorded as an incident. Relations recover slowly during peace, and the new Alliance → Relations tab shows where you stand. Fights during Sunday Siege don't count as incidents.",
        "When another alliance attacks yours, your leader and Generals receive an alert and can choose Declare War or Let It Go.",
        "Alliance leaders and Generals can declare war on any alliance. War begins immediately, and the other alliance is alerted.",
        "During war, enemy territory is tinted red on the map, battle reports are tagged War, and the Relations tab tracks structures taken, troops defeated, and days at war. War gives no combat bonus, and you can still attack without declaring war.",
        "Either side can offer peace. A leader or General from both alliances must agree. Peace can be broken at any time, and war can be declared again right away."
      ],
      "Alliances": [
        "Your alliance may now receive join requests from lords without an alliance. The leader and Generals can approve or decline them in the new Alliance → Requests tab, and the Alliance button shows a badge while requests are pending. Requests expire after 24 hours."
      ],
      "Fixes and improvements": [
        "You no longer receive a report every time a lord joins an alliance.",
        "Reinforcements sent to allied gates, towers, and docks now join the structure correctly instead of turning back on arrival.",
        "Save prompts now clearly distinguish between a Solo save on this device and a Solo cloud save.",
        "The Alliance Trade tab has been removed. Holding income and Dock tariffs are shown in the Territory tab, and leaders set Dock tariffs from each Dock's panel.",
        "Multiplayer now reconnects automatically and reloads the latest world after your phone sleeps or you return to the game. If the connection is stuck, you can use Retry without signing in again.",
        "The game now works in more mobile browsers, including private and in-app browsers that block storage, and shows a helpful message if it cannot load."
      ]
    }
  },
  {
    "id": "2027-01-01-smooth-marches",
    "name": "Smoother Marches",
    "date": "2027-01-01",
    "notes": {
      "New": [
        "Every lord now starts with one free alliance move that teleports your castle into your alliance's territory, no matter who holds the gates. It waits until you're in an alliance.",
        "Joining an alliance now gives you one free castle move into its territory, usable for 24 hours. You can receive this move once every 3 days."
      ],
      "Changes": [
        "Alliance Treasury income has been rebalanced so it keeps up with building and research at every stage. Each type of holding now favors different resources, and connected Docks pay hourly income.",
        "Battle losses now fall on your lowest troop tiers first, protecting your higher-tier troops. Battle strength and the split between wounded and killed troops are unchanged.",
        "After an Emergency Repair, that structure must wait 30 minutes before it can be repaired again. Rebuilding a burned-down Fortress is not affected.",
        "The map now opens and scrolls faster, and screens switch more quickly."
      ],
      "Fixes": [
        "Help, reports and other game text have been clarified and now match how the game works."
      ]
    }
  },
  {
    id: '2027-01-01-alliances-rising',
    name: 'Alliances Rising',
    date: '2027-01-01',
    notes: {
      New: [
        "Every member's Embassy now helps the whole alliance march faster in its connected territory, up to an extra 5%.",
        "Heroes can now lead attacks against gates, Watch-Towers, Watchposts, Shrines, Docks, Sanctums, Fortresses and the Palace, with their bonuses shown in battle reports.",
        "You can now recall some of the troops from a garrison or from an ally's city while leaving the rest stationed.",
        "You can now recall your troops directly from the Army screen.",
        "Alliance leaders can appoint up to two Generals, who can start alliance research and build alliance structures.",
      ],
      Changes: [
        "Captured Docks and Shrines now extend your alliance's territory, joining it under one smooth border like captured gates.",
        "Your Alliance Holdings card now reflects any extra connections these Docks and Shrines create.",
        "Embassy upgrades now give larger reinforcement garrisons and let more allied troops join the rallies you lead, up to 5,000 at level 25.",
        "Kingdom Aid has been removed from the Embassy.",
        "Battles against gates, Watch-Towers, Watchposts, Shrines, Docks, Sanctums, Fortresses and the Palace now give attackers, defenders and rally members a full battle report, with troops, wounded and lost soldiers, heroes, wall durability and loot.",
        "March launch screens now show the travel time for the route your army will take.",
        "Each lord can lead only one active rally at a time.",
        "Higher research levels now cost more gold while keeping the same overall value, and gates and Shrines pay more gold to the Alliance Treasury.",
        "Alliance Treasuries now receive more wood, and alliance research, buildings and repairs use more stone, so alliances run short of wood less often.",
        "Every gate held by an alliance now pays hourly income to the Alliance Treasury.",
        "The Rallies screen, alerts and notifications now show only your alliance's rallies and rallies against your alliance.",
      ],
      Fixes: [
        "New battle reports now always appear at the top of your report list.",
        "Alliances can now invite new members after researching additional member slots.",
        "The Army screen now shows the proper names of places where your troops are stationed or heading.",
        "Alliance member power is now the same on every screen and includes troops away from their cities.",
        "Burning alliance structures now keep burning while you're away and show the correct flames when you return.",
        "Alliance notification badges now clear when you view them and stay cleared until something new appears.",
      ],
    },
  },
  {
    id: '2026-12-31-alliance-holdings',
    name: 'Alliance Holdings & Faster Starts',
    date: '2026-12-31',
    notes: {
      New: [
        "The Alliance Territory tab now lists your alliance's Shrines, Docks and gates, with each one's buff, hourly Alliance Treasury income and the stacked buffs every member receives.",
      ],
      Changes: [
        "Shrines, Docks and gates captured by any alliance member now belong to the whole alliance and stay with it if the capturer leaves.",
        "The start menu now appears much faster, especially when returning to an older Solo Kingdom.",
        "Multiplayer uses far less data by sending only what changed, and pauses updates while the game is in a background tab.",
      ],
      Fixes: [
        "Captures made by alliance members are now always credited to their current alliance.",
      ],
    },
  },
  {
    id: '2026-12-31-rally-reinforcements',
    name: 'Rally Reinforcements',
    date: '2026-12-31',
    notes: {
      New: [
        'Choose a hero when joining an allied rally, and see the exact march time before you send.',
      ],
      Fixes: [
        'Every alliance member can now join any allied rally, whoever leads it, from the alert or the Rallies tab.',
        "When you can't join a rally, the join screen now tells you why.",
      ],
    },
  },
  {
    id: '2026-12-31-clearer-borders-smarter-marches',
    name: 'Clearer Borders & Smarter Marches',
    date: '2026-12-31',
    summary: 'Enjoy smoother territory borders, more room to relocate and more reliable marches and alerts!',
    notes: {
      Changes: [
        'Relocate your castle much closer to resource nodes and monsters, as long as nothing overlaps.',
        "Alliance territory now merges with captured gates into one smooth border.",
      ],
      Fixes: [
        "Armies, scouts, rallies and returning troops can no longer pass through gates their alliance doesn't hold.",
        'Attacks on a gate now take the direct route to your side of the pass instead of a long detour.',
        'Marches already on a route through a closed gate are now given a new route or sent home safely.',
        "Alliance alerts you've read or dismissed no longer keep popping up or counting as new. They stay in the list as read until the march ends.",
      ],
    },
  },
  {
    id: '2026-12-31-great-expansion',
    name: 'The Great Expansion',
    date: '2026-12-31',
    summary: 'Expand your alliance, open new trade routes, train your heroes and race to the top of the realm!',
    notes: {
      New: [
        'The Alliance screen now brings everything together in tabs, including the new Research and Trade tabs. Spend treasury resources on Alliance Research to expand faster, build and repair more quickly, earn more treasury income and strengthen your garrisons.',
        'Eight new Docks, one in each outer zone, now stand along the shores with all-new painted art. Capture a Dock to charge tariffs on sea trade.',
        'Trade with other lords at the Marketplace! Post resources or buy from other listings once your Castle reaches level 5. Goods take the fastest route by land or sea, and sea travel is 50% faster than land travel.',
        'Before you buy, see the delivery route, the expected arrival time and every tariff charged for your trade.',
        'Shrines, Sanctums and the Citadel now pay hourly resources into the holding alliance\'s treasury when they are connected to its territory.',
        'Train scouts at the Watchtower to spy on enemy castles and alliance structures, or station them to defend your own. Scouts fight defending scouts, and only survivors bring intel home. Research Scout Tactics, Counter-Scouting and Covert Scouts to gain the upper hand.',
        'The new Army screen shows every troop you own: at home, marching, stationed, reinforcing, wounded or away on an expedition.',
        "When an alliance structure is attacked or scouted, its garrisoned lords, its owner and the alliance leader now receive a battle report or a scouting notice. Reinforcements and rally contributors receive personal reports too.",
        'Train idle heroes in the Hero Hall\'s Training Arena. Up to three heroes can train at once, higher Hall levels earn XP faster, and you can recall a hero instantly while keeping the XP earned.',
        'Compete on the new Rankings boards for lord power, alliance power and kills. Kills count the troops of other lords that you wound or defeat in battle. Find Rankings in the main menu; the boards refresh every hour.',
        'Settings → Help now has a full level-by-level upgrade chart for every building, and Settings → Updates keeps the notes for each new release.',
        'Alliance alerts now tell every member about allied rallies they can join and attacks on allies, your castle and alliance structures. In Multiplayer, turn on notifications in Settings → General to receive these alerts when the game is closed, and choose which ones you want.',
        'Siege engines now damage castle Walls and alliance structures. Each engine deals its own wall damage, and damaged walls and fortifications give a smaller defense bonus until they repair.',
        'Wall and structure panels show a durability bar, and battle reports show the wall damage dealt and the durability left.',
      ],
      Changes: [
        'Alliances start with room for 5 lords and can grow to 10 through Alliance Roster research.',
        'Territory has been redrawn around your structures, and existing connected territory stays connected. New structures can\'t overlap resource nodes or monsters.',
        'Alliance leaders can move the Fortress to another spot within their territory. Dismantling a Watchpost returns 50% of its cost to the Alliance Treasury.',
        'Captured gates now project their own territory through the mountain pass and onto open land on both sides, giving your Watchposts room to connect from outside. No one can build or move alliance structures inside gate territory. Watchposts previously created by capturing gates have been replaced, with half their cost refunded.',
        'Armies and scouts can only cross a gate controlled by their own alliance. This applies to every lord, including those without an alliance. Trade caravans always pass through, so every trade delivery arrives.',
        'Anyone in the same zone can attack a Shrine or Dock without connecting territory first. Shrines and other landmarks share their buffs with the whole holding alliance, even when disconnected, but treasury income and Dock tariffs require a connection.',
        'Alliance leaders can set a tariff of 0–10% on their Docks and 0–5% on their gates. Tariffs from held routes fund the Alliance Treasury, and total tariffs on one delivery are capped at 15%.',
        'The system exchange now converts resources at a flat 2-for-1 rate at every Marketplace level. For example, 600 wood becomes 300 food.',
        'Upgrading the Marketplace lowers the tax on purchases from 15% at level 1 to 3% at level 25. Each level also raises your maximum trade size, from 500 up to 25,000, and your daily trade volume. Higher levels let you post more listings.',
        'Relocate your castle closer to other castles, as long as they don\'t overlap and you stay out of rival alliance territory.',
        'The Tavern is now the only place to send heroes on expeditions. Run up to three expeditions at once, finish them in up to 24% less time and unlock Veteran, Elite and Legendary expeditions.',
        'The Hero Hall now provides the passive hero XP bonus, and your existing bonus won\'t decrease. The Hero Monument strengthens your heroes and hosts Hero Trials, with new stages 6–10 unlocking as you upgrade it.',
        'Your power now counts troop strength, buildings, research, heroes and equipped gear, and it appears in the top bar. Troops away from home still count. Wounded and lost troops no longer add power, and wounded troops restore their power once healed.',
        'Building descriptions are now short summaries. Look in Settings → Help whenever you want the details.',
        'Damaged walls and fortifications repair themselves fully in 5 hours.',
        'The Siege Workshop, Siege Engineering, siege hero skills and shield gear now also increase wall damage.',
        'Catapults now require Siege Engineering Lv 5.',
      ],
      Fixes: [
        'Tooltips now match the actual values for research and buildings, including Hospital healing, march slots, production and sieges.',
        'The Tavern\'s expedition reward bonus now works in Solo and Multiplayer, adding 4% per Tavern level.',
        'Direct attacks on enemy Fortresses and Watchposts now start correctly.',
        'Lords and their structures now show the correct alliance, whether those lords are online or offline.',
        'Research descriptions now show the correct bonuses at each level.',
        'The Watchtower panel now correctly describes how it helps defend your city.',
        'Tier 3–5 troops now always need their research finished before you can start or queue training them. Troops you already have are kept.',
        'When a building or research upgrade is already in progress or queued, the next upgrade now shows the correct level, cost, time and requirements.',
        'Locked troops now show their requirements and a disabled training button.',
      ],
    },
  },
];
