// Row specs for the lobby hamburger menu. Pure (no DOM, no ui.ts), so the row
// list, order, labels and dots are testable in node. ui.ts maps each spec id to
// its action (`lobbyMenuRows`). Lobby v3 reads the same rows, so a new
// destination is added once, here.

export type MenuRowId =
  | "training"
  | "calendar"
  | "wingmates"
  | "howto"
  | "powers"
  | "updates"
  | "feedback"
  | "settings"
  | "iphone"
  | "privacy";

export interface MenuRowSpec {
  id: MenuRowId;
  label: string;
  /** Red dot on the row. */
  notif: boolean;
  visible: boolean;
}

export interface MenuRowEnv {
  /** A field update the pilot has not opened yet. */
  unreadUpdate: boolean;
  /** The "Get on iPhone" row is on (App Store listing live). */
  appStoreLive: boolean;
  /** ui.lobby creatorContact: the feedback row is "Talk to the creator". */
  creatorContact?: boolean;
  /** ui.lobby updatesDot: the updates row is "What's new". */
  updatesDot?: boolean;
}

/** Today's menu rows in today's order. */
export function menuRowSpecs(info: { pendingFriends?: number }, env: MenuRowEnv): MenuRowSpec[] {
  const rows: MenuRowSpec[] = [
    { id: "training", label: "Training Ground", notif: false, visible: true },
    { id: "calendar", label: "Patrol Calendar", notif: false, visible: true },
    { id: "wingmates", label: "Wingmates", notif: (info.pendingFriends ?? 0) > 0, visible: true },
    { id: "howto", label: "How to play", notif: false, visible: true },
    { id: "powers", label: "Powers", notif: false, visible: true },
    { id: "updates", label: "Field updates", notif: env.unreadUpdate, visible: true },
    { id: "feedback", label: "Feedback", notif: false, visible: true },
    { id: "settings", label: "Settings", notif: false, visible: true },
    { id: "iphone", label: "Get on iPhone", notif: false, visible: env.appStoreLive },
    { id: "privacy", label: "Privacy", notif: false, visible: true },
  ];
  // ui.lobby: the same rows and actions, in plainer words
  const words: Partial<Record<MenuRowId, string>> = {
    ...(env.updatesDot === true ? { updates: "What's new" } : {}),
    ...(env.creatorContact === true ? { feedback: "Talk to the creator" } : {}),
  };
  return rows.map((r) => (words[r.id] ? { ...r, label: words[r.id]! } : r));
}
