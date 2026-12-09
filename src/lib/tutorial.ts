export const TUTORIAL_SECTIONS = [
  {
    title: "Home",
    href: "/",
    tips: [
      "Your semester at a glance: see your travel plan, budget and upcoming weekends here.",
      "Use the Home and Plan pickers in the header to choose your base city and active plan. On a phone, open the menu for these and more pages.",
    ],
  },
  {
    title: "Trip Catalog",
    href: "/catalog",
    tips: [
      "Find destinations and things to do. Search for a city or activity, then narrow the results with filters.",
      "Open a trip to see activities and estimated costs. Choose Add to weekend when you’re ready to put it on your calendar.",
    ],
  },
  {
    title: "Calendar",
    href: "/calendar",
    tips: [
      "Your semester’s travel windows live here. Switch between the weekend list and month grid.",
      "Choose an empty slot to add a trip. Open a planned trip to adjust cities, nights, activities and travelers.",
    ],
  },
  {
    title: "Itinerary & Totals",
    href: "/itinerary",
    tips: [
      "See your route and estimated spending in one place. On a phone, you’ll find this page in the menu.",
      "Review travel and lodging links, record booked costs, and export your plan. Estimates help you plan; booking happens on the linked sites.",
    ],
  },
  {
    title: "Plans & Compare",
    href: "/plans",
    tips: [
      "Keep different versions of your semester and compare their costs side by side. Changes save automatically.",
      "Create or duplicate a plan, give it a name, then select plans to compare. Each plan keeps its own dates and trips.",
    ],
  },
  {
    title: "Friends",
    href: "/friends",
    tips: [
      "Find your friends and manage requests. Who’s free shows overlapping time off that friends choose to share.",
      "Pick a free weekend, then use Plan this weekend with them when friends are available. You can also message a friend from their card.",
    ],
  },
  {
    title: "Find people",
    href: "/people",
    tips: [
      "Search for people by name or username, or use the filters to find other travelers.",
      "Open a profile and send a friend request. What you can see depends on that person’s privacy choices.",
    ],
  },
  {
    title: "Messages",
    href: "/messages",
    tips: [
      "The message icon in the header opens your chats. Unread badges help you spot new messages.",
      "Open a conversation to read and reply. Your inbox also has a link to groups and shared weekends.",
    ],
  },
  {
    title: "Groups & weekends",
    href: "/groups",
    tips: [
      "Create a group for your travel crew, or open one you’ve joined. Each group has a General chat.",
      "Open a shared weekend to RSVP, discuss plans, shortlist lodging and vote on proposed changes. You don’t need to create anything during this tour.",
    ],
  },
  {
    title: "Your profile",
    href: "/profile/edit",
    tips: [
      "Choose the name, username, photo and interests people will see when they find you.",
      "Fill in the details you want to share and save. The Profile tab opens your profile once it’s set up; visibility is controlled separately in Privacy.",
    ],
  },
  {
    title: "Privacy & notifications",
    href: "/settings/privacy",
    tips: [
      "Choose who can find you and what they can see, including your plans and free weekends.",
      "Review the switches and audience choices. Changes save as you go, so only change a setting if you want it applied.",
    ],
  },
  {
    title: "Settings",
    href: "/settings",
    tips: [
      "Update your host city, semester dates and currency here. These are defaults for new plans; existing plans keep their own settings.",
      "Want another look around? Choose Replay tutorial here anytime. You’re ready to start planning!",
    ],
  },
] as const;

export type TutorialPosition = { section: number; tip: number };
export function nextTutorialPosition(
  position: TutorialPosition,
  skipSection = false,
): TutorialPosition | null {
  const section = TUTORIAL_SECTIONS[position.section];
  if (!skipSection && position.tip + 1 < section.tips.length)
    return { ...position, tip: position.tip + 1 };
  return position.section + 1 < TUTORIAL_SECTIONS.length
    ? { section: position.section + 1, tip: 0 }
    : null;
}
export function previousTutorialPosition(
  position: TutorialPosition,
): TutorialPosition | null {
  if (position.tip > 0) return { ...position, tip: position.tip - 1 };
  return position.section > 0
    ? {
        section: position.section - 1,
        tip: TUTORIAL_SECTIONS[position.section - 1].tips.length - 1,
      }
    : null;
}
export function isTutorialPage(pathname: string) {
  return TUTORIAL_SECTIONS.some((section) => section.href === pathname);
}
export const REPLAY_TUTORIAL_EVENT = "wherenext-replay-tutorial";

export interface TutorialReceipt {
  dismissedAt: string;
  synced: boolean;
}
export const tutorialStorageKey = (userId: string) =>
  `wherenext:tutorial:v1:${userId}`;
export function readTutorialReceipt(
  storage: Pick<Storage, "getItem">,
  userId: string,
): TutorialReceipt | null {
  try {
    const value = JSON.parse(
      storage.getItem(tutorialStorageKey(userId)) ?? "null",
    );
    return value &&
      typeof value.dismissedAt === "string" &&
      Number.isFinite(Date.parse(value.dismissedAt)) &&
      typeof value.synced === "boolean"
      ? value
      : null;
  } catch {
    return null;
  }
}
export function writeTutorialReceipt(
  storage: Pick<Storage, "setItem">,
  userId: string,
  receipt: TutorialReceipt,
) {
  try {
    storage.setItem(tutorialStorageKey(userId), JSON.stringify(receipt));
  } catch {
    /* Account persistence still works when browser storage is unavailable. */
  }
}
